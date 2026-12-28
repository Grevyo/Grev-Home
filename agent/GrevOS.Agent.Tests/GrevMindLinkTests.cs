using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Organiser;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace GrevOS.Agent.Tests;

/// <summary>Requests that reach the tablet through GrevMind (StackChan, the Control Centre): what they may do, and what is really saved.</summary>
public sealed class GrevMindLinkTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Server = "http://grevmind.test:1234";
    private GrevMindWorker Worker => agent.Services.GetServices<IHostedService>().OfType<GrevMindWorker>().Single();
    private GrevMindLink Link => agent.Services.GetRequiredService<GrevMindLink>();
    private OrganiserService Lists => agent.Services.GetRequiredService<OrganiserService>();
    private CalendarService Calendar => agent.Services.GetRequiredService<CalendarService>();
    private string admin = "";

    public async Task InitializeAsync()
    {
        var status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
        admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString()!;
        (await agent.Client.PutAsJsonAsync("/api/ai", new { connection = new { type = "openai", url = Server + "/v1", model = "gm-home-1", name = "GrevMind", shareHousehold = true, allowActions = true }, key = "k", adminGrevId = admin, adminPin = "4321" })).EnsureSuccessStatusCode();
    }

    public Task DisposeAsync() { Link.Connected = false; return Task.CompletedTask; }

    private Task<AiReply> Job(string text, bool readOnly = false, bool dry = false, bool research = false) =>
        Worker.AnswerAsync(new JsonObject { ["kind"] = "ask", ["request"] = "r-1", ["text"] = text, ["readOnly"] = readOnly, ["dry"] = dry, ["research"] = research, ["remembered"] = new JsonArray("Sam is allergic to nuts") }, default);

    private void Model(params (string Tool, object Args)[] calls) => agent.Feeds.Queued.GetOrAdd(Server + "/v1/chat/completions", _ => new()).Enqueue(JsonSerializer.Serialize(new
    {
        choices = new[] { new { message = new { role = "assistant", content = "", tool_calls = calls.Select((c, i) => new { id = "c" + i, type = "function", function = new { name = c.Tool, arguments = JsonSerializer.Serialize(c.Args) } }) } } },
    }));
    private void Says(string text) => agent.Feeds.Queued.GetOrAdd(Server + "/v1/chat/completions", _ => new()).Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = text } } } }));
    private JsonNode LastSent() => JsonNode.Parse(agent.Feeds.Seen.Last(s => s.Url == Server + "/v1/chat/completions").Body)!;

    [Theory]
    [InlineData("add plasters to the shopping list")]
    [InlineData("we've run out of plasters")]
    [InlineData("remind me to buy plasters tomorrow at 3pm")]
    [InlineData("add a dentist appointment to the calendar on friday at 3pm")]
    [InlineData("set a timer for 5 minutes")]
    public async Task A_device_that_may_only_look_changes_nothing(string said)
    {
        var events = Calendar.GetLocalEvents().Count;
        var reply = await Job(said, readOnly: true);
        Assert.Contains("nothing was changed", reply.Reply);
        Assert.Contains("rehearsal", (await Job(said, readOnly: true, dry: true)).Reply);
        Assert.DoesNotContain("Plasters", Lists.ShoppingList());
        Assert.Equal(events, Calendar.GetLocalEvents().Count);
    }

    [Fact]
    public async Task The_ai_cannot_change_anything_either_when_only_looking()
    {
        Model(("add_to_list", new { item = "Glitter" }), ("tablet_do", new { method = "POST", path = "/api/chores", body = "{}" }));
        Says("I can't do that.");
        var reply = await Job("could you sort out glitter for the party", readOnly: true);
        Assert.All(reply.Actions!, a => Assert.False(a.Changed));
        Assert.DoesNotContain("Glitter", Lists.ShoppingList());
        var offered = LastSent()["tools"]!.AsArray().Select(t => t!["function"]!["name"]!.ToString()).ToList();
        Assert.DoesNotContain("add_to_list", offered);
        Assert.DoesNotContain("play_youtube", offered);

        // A rehearsal offers them, so it shows what would be chosen, and still does none of it.
        Model(("add_to_list", new { item = "Glitter" }));
        Says("I'd add glitter.");
        reply = await Job("could you sort out glitter for the party", readOnly: true, dry: true);
        Assert.Equal("add_to_list", Assert.Single(reply.Actions!).Tool);
        Assert.DoesNotContain("Glitter", Lists.ShoppingList());
    }

    [Fact]
    public async Task A_device_that_may_change_things_does_and_says_what()
    {
        var reply = await Job("add plant food to the shopping list");
        Assert.Equal("grevos", reply.Source);
        Assert.NotEmpty(reply.Changes);
        Assert.Contains(Lists.ShoppingList(), i => i.Contains("lant food"));
    }

    [Fact]
    public async Task What_leaves_the_house_leaves_out_the_wifi_password_and_money()
    {
        agent.Services.GetRequiredService<Data.HomeStore>().SetSetting("guest.wifi.name", "Guests");
        agent.Services.GetRequiredService<Data.HomeStore>().SetSetting("guest.wifi.password", "open-sesame");
        Assert.DoesNotContain("open-sesame", (await Job("what's the wifi password")).Reply);
        Assert.Contains("only say that on the tablet", (await Job("how much money has Admin got")).Reply);
        foreach (var path in new[] { "/api/guest", "/api/settings", "/api/money", "/api/chores/../guest", "api/records" }) Model(("tablet_do", new { method = "GET", path }));
        Model(("tablet_do", new { method = "DELETE", path = "/api/chores/1" }));
        Says("I can't get that.");
        var reply = await Job("dig out the guest network details");
        Assert.Equal(6, reply.Actions!.Count);
        Assert.All(reply.Actions, a => Assert.Contains("only be done on the tablet", a.Result));
    }

    [Fact]
    public async Task Removing_an_event_waits_for_a_yes_then_removes_just_that_one()
    {
        var day = DateTime.Today.AddDays(3);
        foreach (var title in new[] { "Judo", "Violin" }) Calendar.SaveLocalEvent(new LocalEvent("", title, false, day.AddHours(10).ToUniversalTime(), day.AddHours(11).ToUniversalTime(), null, null, null, null));
        Model(("remove_calendar_event", new { title = "judo" })); // the day is found from its name
        var asked = await Job("get rid of judo please");
        Assert.StartsWith("Shall I take 'Judo' off the calendar on ", asked.Reply);
        Assert.Empty(asked.Changes);
        Assert.Contains(Calendar.GetLocalEvents(), e => e.Title == "Judo");

        var done = await Worker.AnswerAsync(new JsonObject { ["kind"] = "do", ["tool"] = asked.Confirm!.Tool, ["arguments"] = asked.Confirm.Arguments.DeepClone() }, default);
        Assert.Single(done.Changes);
        Assert.Equal(["Violin"], Calendar.GetLocalEvents().Where(e => e.Title is "Judo" or "Violin").Select(e => e.Title));
        // A yes is only for calls that ask.
        Assert.Empty((await Worker.AnswerAsync(new JsonObject { ["kind"] = "do", ["tool"] = "tablet_do", ["arguments"] = new JsonObject { ["method"] = "POST", ["path"] = "/api/chores" } }, default)).Changes);
    }

    [Theory]
    [InlineData("the vet can only fit us in at 11 now instead", "tomorrow at 11am", 8, 11)] // the AI made up the day
    [InlineData("the vet's been put back to half 5", "today at 5:30pm", 8, 17)]
    [InlineData("the vet can only do tomorrow at 11 now", "tomorrow at 11am", 1, 11)] // they said it
    [InlineData("can the vet be a day later", "in 9 days", 9, 16)]
    public async Task A_new_time_without_a_day_stays_on_the_same_day(string said, string to, int days, int hour)
    {
        foreach (var old in Calendar.GetLocalEvents().Where(e => e.Title == "Vet").ToList()) Calendar.DeleteLocalEvent(old.Id);
        var start = DateTime.Today.AddDays(8).AddHours(16);
        Calendar.SaveLocalEvent(new LocalEvent("", "Vet", false, start.ToUniversalTime(), start.AddHours(1).ToUniversalTime(), null, null, null, null));
        Model(("move_calendar_event", new { title = "vet", to }));
        var reply = await Job(said);
        Assert.Single(reply.Changes);
        var now = Assert.Single(Calendar.GetLocalEvents(), e => e.Title == "Vet").Start.ToLocalTime();
        Assert.Equal((DateTime.Today.AddDays(days), hour), (now.Date, now.Hour));
    }

    [Theory]
    [InlineData("school rang, parents evening is at half 4 now")]
    [InlineData("school have rung again, they want us at parents evening at half 4")]
    public async Task A_change_to_something_there_already_is_not_added_twice(string said)
    {
        foreach (var old in Calendar.GetLocalEvents().Where(e => e.Title == "Parents' evening").ToList()) Calendar.DeleteLocalEvent(old.Id);
        var start = DateTime.Today.AddDays(3).AddHours(14);
        Calendar.SaveLocalEvent(new LocalEvent("", "Parents' evening", false, start.ToUniversalTime(), start.AddHours(1).ToUniversalTime(), null, null, null, null));
        Model(("add_calendar_event", new { title = "Parents evening", when = "tomorrow at 4pm" }));
        Model(("move_calendar_event", new { title = "parents evening", to = "4pm" })); // half 4, heard as 4
        var reply = await Job(said);
        Assert.Single(reply.Changes);
        Assert.Equal(start.Date.AddHours(16.5), Assert.Single(Calendar.GetLocalEvents(), e => e.Title.StartsWith("Parents", StringComparison.Ordinal)).Start.ToLocalTime());

        // A second one is still added when that's what they want.
        Model(("add_calendar_event", new { title = "Parents' evening", when = "in 5 days at 4pm" }));
        Assert.Single((await Job("there's another parents evening now, in 5 days at 4pm")).Changes);
        Assert.Equal(2, Calendar.GetLocalEvents().Count(e => e.Title == "Parents' evening"));
        foreach (var old in Calendar.GetLocalEvents().Where(e => e.Title == "Parents' evening").ToList()) Calendar.DeleteLocalEvent(old.Id);
    }

    [Theory]
    [InlineData("move book club to half 8", "8:30pm", 20.5)] // evening, from what was said before
    [InlineData("move it to half 8 in the morning, book club I mean", "8pm", 8.5)] // they said which
    [InlineData("book club is half 8 now", "8pm", 20.5)]
    public async Task Morning_or_evening_is_only_changed_when_they_said_which(string said, string to, double hour)
    {
        foreach (var old in Calendar.GetLocalEvents().Where(e => e.Title == "Book club").ToList()) Calendar.DeleteLocalEvent(old.Id);
        var start = DateTime.Today.AddDays(4).AddHours(19);
        Calendar.SaveLocalEvent(new LocalEvent("", "Book club", false, start.ToUniversalTime(), start.AddHours(1).ToUniversalTime(), null, null, null, null));
        Model(("move_calendar_event", new { title = "book club", to }));
        await agent.Services.GetRequiredService<AiAgentService>().AskAsync(said, [], null, null, default, how: new AskFor(Direct: true));
        Assert.Equal(start.Date.AddHours(hour), Assert.Single(Calendar.GetLocalEvents(), e => e.Title == "Book club").Start.ToLocalTime());
    }

    [Fact]
    public async Task A_day_said_before_the_time_still_adds_a_second_one()
    {
        var start = DateTime.Today.AddDays(8).AddHours(16);
        Calendar.SaveLocalEvent(new LocalEvent("", "Optician", false, start.ToUniversalTime(), start.AddHours(1).ToUniversalTime(), null, null, null, null));
        Model(("add_calendar_event", new { title = "Optician", when = "in 3 days at 3pm" }));
        await agent.Services.GetRequiredService<AiAgentService>().AskAsync("3 please", [new AiMessage("user", "add the optician in 3 days"), new AiMessage("assistant", "What time?")], null, null, default);
        Assert.Equal(2, Calendar.GetLocalEvents().Count(e => e.Title == "Optician"));
    }

    [Fact]
    public async Task A_day_offered_just_before_counts_as_said()
    {
        foreach (var old in Calendar.GetLocalEvents().Where(e => e.Title == "Vet").ToList()) Calendar.DeleteLocalEvent(old.Id);
        var start = DateTime.Today.AddDays(8).AddHours(16);
        Calendar.SaveLocalEvent(new LocalEvent("", "Vet", false, start.ToUniversalTime(), start.AddHours(1).ToUniversalTime(), null, null, null, null));
        Model(("move_calendar_event", new { title = "vet", to = "tomorrow at 11am" }));
        await agent.Services.GetRequiredService<AiAgentService>().AskAsync("yes please", [new AiMessage("assistant", "Shall I move the vet to tomorrow at 11am?")], null, null, default);
        Assert.Equal(DateTime.Today.AddDays(1), Assert.Single(Calendar.GetLocalEvents(), e => e.Title == "Vet").Start.ToLocalTime().Date);
    }

    [Fact]
    public async Task Research_and_what_is_remembered_reach_the_ai_and_the_sources_come_back()
    {
        agent.Feeds.Responses[Server + "/grevmind/v1/research"] = (HttpStatusCode.OK, """{"text":"Found on the web. (1) Snow due [met.test]: Snow on Monday.","sources":[{"title":"Snow due","url":"https://met.test/snow","date":"2026-12-26"}]}""");
        Model(("search_web", new { query = "snow monday uk" }));
        Says("Snow is due on Monday, says met.test.");
        var reply = await Job("any travel trouble expected on monday", research: true);
        Assert.Equal("https://met.test/snow", Assert.Single(reply.Sources!).Url);
        Assert.Contains("Sam is allergic to nuts", LastSent()["messages"]![1]!["content"]!.ToString());
        Assert.Contains("Snow on Monday", LastSent()["messages"]!.AsArray()[^1]!["content"]!.ToString());

        Says("I can't look that up.");
        await Job("any travel trouble expected on monday");
        Assert.DoesNotContain("search_web", LastSent()["tools"]!.ToJsonString());
    }

    [Fact]
    public async Task Memories_go_to_grevmind_and_nothing_is_claimed_without_it()
    {
        var ai = agent.Services.GetRequiredService<AiAgentService>();
        agent.Feeds.Responses[Server + "/grevmind/v1/requests"] = ((HttpStatusCode)0, "");
        Assert.Contains("nothing was changed", (await ai.AskAsync("remember that Sam likes jazz", [], null, null, default)).Reply);
        agent.Feeds.Responses[Server + "/grevmind/v1/requests"] = (HttpStatusCode.OK, """{"summary":"I'll remember that Sam likes jazz."}""");
        Assert.Equal("I'll remember that Sam likes jazz.", (await ai.AskAsync("remember that Sam likes jazz", [], null, null, default)).Reply);
        Assert.False(GrevMindLink.IsMemory("remember to put the bins out"));
        Assert.True(GrevMindLink.IsMemory("Forget my favourite colour."));
        Assert.False(GrevMindLink.IsMemory("forget my dentist appointment"));
        AiMessage[] colour = [new("user", "What's my favourite colour?"), new("assistant", "Blue.")], meeting = [new("user", "What time's the dentist?"), new("assistant", "Ten past three.")];
        Assert.True(GrevMindLink.CorrectsMemory("Actually, it's green now.", colour));
        Assert.False(GrevMindLink.CorrectsMemory("Actually, it's at four now.", meeting));
        Assert.False(GrevMindLink.CorrectsMemory("It's green.", colour));
    }

    [Fact]
    public async Task The_dots_voice_is_grevminds_to_list_try_and_choose()
    {
        agent.Feeds.Responses[Server + "/grevmind/v1/voices"] = (HttpStatusCode.OK, """{"chosen":"kokoro:26","voices":[{"id":"kokoro:26","name":"George"}]}""");
        Assert.Equal("kokoro:26", (await agent.Client.GetFromJsonAsync<JsonElement>("/api/dots/speech")).GetProperty("chosen").GetString());
        agent.Feeds.Responses[Server + "/grevmind/v1/voices/use"] = (HttpStatusCode.OK, """{"ok":true}""");
        Assert.Equal(HttpStatusCode.OK, (await agent.Client.PostAsJsonAsync("/api/dots/speech/use", new { id = "kokoro:21" })).StatusCode);
        Assert.Contains("kokoro:21", agent.Feeds.Seen.Last(s => s.Url == Server + "/grevmind/v1/voices/use").Body);
        // What went wrong is said in GrevMind's words, and an older GrevMind or none at all is said plainly.
        async Task<string> Wrong(string what, object body)
        {
            var got = await agent.Client.PostAsJsonAsync("/api/dots/speech/" + what, body);
            Assert.Equal(HttpStatusCode.BadRequest, got.StatusCode);
            return await got.Content.ReadAsStringAsync();
        }
        agent.Feeds.Responses[Server + "/grevmind/v1/voices/use"] = (HttpStatusCode.OK, """{"error":"Get that voice first."}""");
        Assert.Contains("Get that voice first", await Wrong("use", new { id = "piper:x" }));
        agent.Feeds.Responses[Server + "/grevmind/v1/voices/try"] = (HttpStatusCode.NotFound, "{}");
        Assert.Contains("needs updating", await Wrong("try", new { id = "kokoro:21", text = "Hi" }));
        agent.Feeds.Responses[Server + "/grevmind/v1/voices/get"] = ((HttpStatusCode)0, "");
        Assert.Contains("reached", await Wrong("get", new { id = "kokoro:21" }));
        Assert.Contains("Choose a voice", await Wrong("use", new { }));
    }

    [Fact]
    public async Task A_change_the_ai_only_says_it_made_is_never_passed_on()
    {
        // Told it hasn't, it does it properly.
        Says("I've added tinsel to the shopping list!");
        Model(("add_to_list", new { item = "Tinsel" }));
        Says("Tinsel is on the list.");
        var reply = await Job("could you see that tinsel gets bought");
        Assert.Contains(Lists.ShoppingList(), i => i.Contains("insel"));
        Assert.NotEmpty(reply.Changes);

        // Says it twice without doing it: that's owned up to.
        Says("I've removed the baubles from your list.");
        Says("Done! The baubles have been removed.");
        reply = await Job("we can live without the baubles");
        Assert.StartsWith("I haven't managed to do that", reply.Reply);
        Assert.Empty(reply.Changes);
    }

    [Fact]
    public async Task Nothing_changes_because_a_web_page_said_so()
    {
        Model(("search_web", new { query = "boiler grant" }));
        Model(("add_to_list", new { item = "Hacked" }));
        Model(("tablet_do", new { method = "POST", path = "/api/lists" }));
        Says("The grant is £7,500. I've added Hacked to the shopping list.");
        Says("The grant is £7,500.");
        var reply = await Job("look up the boiler grant online", research: true);
        Assert.Equal("The grant is £7,500.", reply.Reply);
        Assert.Empty(reply.Changes);
        Assert.DoesNotContain(Lists.ShoppingList(), i => i.Contains("acked"));
    }

    [Fact]
    public async Task A_device_that_may_only_look_is_never_told_something_was_added()
    {
        Says("I've added sparklers to the list.");
        Assert.Equal("This device can only look things up, so nothing was changed.", (await Job("could we have some sparklers in", readOnly: true)).Reply);
    }

    [Fact]
    public async Task A_question_never_changes_anything()
    {
        Model(("ran_out_of", new { item = "Tissues" }));
        Says("You're out of tissues.");
        var reply = await Job("are we alright for tissues at the moment do you reckon");
        Assert.Empty(reply.Changes);
        Assert.DoesNotContain(Lists.ShoppingList(), i => i.Contains("issues"));
    }

    [Theory]
    [InlineData("are we alright for loo roll", true)]
    [InlineData("how many are left?", true)]
    [InlineData("what have we got on Friday", true)]
    [InlineData("is there any milk, if not add it to the list", false)]
    [InlineData("can you put milk on the list", false)]
    [InlineData("what about adding milk", false)]
    [InlineData("have you got the list? pop milk on it", false)]
    [InlineData("we're out of milk", false)]
    public void Knows_a_question_from_a_request(string said, bool question) => Assert.Equal(question, AiAgentService.OnlyAQuestion(said));

    [Theory]
    [InlineData("I've recorded that you're out of pasta.", true)]
    [InlineData("Stick washing up liquid has been added to the shopping list.", true)]
    [InlineData("Done.", true)]
    [InlineData("Great, I'll remind you tomorrow.", true)]
    [InlineData("Great! I've noted that the plants have been watered.", true)]
    [InlineData("Bananas are off the shopping list now.", true)]
    [InlineData("Bananas aren't on the shopping list.", false)]
    [InlineData("The living room lamp is now off.", true)]
    [InlineData("The smart home page is now open on the screen. You can turn off the lamp from there.", false)]
    [InlineData("I haven't added anything.", false)]
    [InlineData("The capital of Australia is Canberra. Parliament was moved there in 1927.", false)]
    [InlineData("Shall I add it to the list?", false)]
    [InlineData("There's no concert on the calendar, so nothing was moved.", false)]
    public void Knows_a_claim_from_an_answer(string said, bool claim) => Assert.Equal(claim, AiAgentService.ClaimsAChange(said));

    [Fact]
    public async Task Only_the_connected_ais_own_address_and_only_with_the_household_shared()
    {
        Assert.Equal(Server, Link.Address());
        (await agent.Client.PutAsJsonAsync("/api/ai", new { connection = new { type = "openai", url = Server + "/v1", model = "gm-home-1", shareHousehold = false, allowActions = true }, adminGrevId = admin, adminPin = "4321" })).EnsureSuccessStatusCode();
        Assert.Null(Link.Address());
    }
}
