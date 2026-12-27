using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Kitchen;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class KitchenStockTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    private async Task<List<string>> Shopping()
    {
        var lists = await Client.GetFromJsonAsync<JsonElement>("/api/lists");
        var id = lists.EnumerateArray().First(l => l.GetProperty("name").GetString() == "Shopping").GetProperty("id").GetString();
        var items = await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{id}/items");
        return items.EnumerateArray().Where(i => !i.GetProperty("done").GetBoolean()).Select(i => i.GetProperty("text").GetString()!).ToList();
    }

    private async Task<JsonElement> Add(string name, string location, double quantity, double? min = null, string? expires = null)
    {
        var response = await Client.PostAsJsonAsync("/api/inventory", new { name, location, quantity, unit = "", min, expires });
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private async Task<JsonElement> Command(string text)
    {
        var response = await Client.PostAsJsonAsync("/api/command", new { text });
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Running_out_of_milk_updates_stock_and_the_shopping_list()
    {
        var milk = await Add("Milk", "fridge", 2, min: 1);
        var result = await Command("We've run out of milk");
        Assert.True(result.GetProperty("handled").GetBoolean());
        Assert.Contains("Milk", await Shopping());
        var stock = await Client.GetFromJsonAsync<JsonElement>("/api/inventory?location=fridge");
        var item = stock.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("item")).First(i => i.GetProperty("id").GetString() == milk.GetProperty("id").GetString());
        Assert.Equal(0, item.GetProperty("quantity").GetDouble());

        // Said twice: still on the list once.
        await Command("hey grev, we're out of milk");
        Assert.Single(await Shopping(), t => t == "Milk");
    }

    [Fact]
    public async Task Using_stock_down_to_its_minimum_adds_it_to_the_shopping_list_once()
    {
        var eggs = await Add("Eggs", "fridge", 6, min: 2);
        var adjust = await Client.PostAsJsonAsync($"/api/inventory/{eggs.GetProperty("id").GetString()}/adjust", new { change = -3, reason = "used" });
        Assert.False((await adjust.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("addedToShopping").GetBoolean());
        var result = await Command("I used one egg");
        Assert.Contains("Eggs: 2 left, on the shopping list", result.GetProperty("reply").GetString());
        Assert.Contains("Eggs", await Shopping());
        var history = await Client.GetFromJsonAsync<JsonElement>($"/api/inventory/history?itemId={eggs.GetProperty("id").GetString()}");
        Assert.Equal(3, history.GetArrayLength()); // added, used 3, used 1
    }

    [Fact]
    public async Task Taking_one_out_of_a_pack_leaves_the_rest_of_that_pack()
    {
        // 3 packs of 8 cans.
        var response = await Client.PostAsJsonAsync("/api/inventory", new { name = "Pepsi Max", location = "fridge", quantity = 24, unit = "cans", packSize = 8, pack = "packs" });
        response.EnsureSuccessStatusCode();
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        async Task<double> Left() => (await Client.GetFromJsonAsync<JsonElement>("/api/inventory")).GetProperty("items").EnumerateArray()
            .Select(i => i.GetProperty("item")).Single(i => i.GetProperty("id").GetString() == id).GetProperty("quantity").GetDouble();

        var taken = await Command("Hey Jarvis, I've taken a Pepsi out the fridge.");
        Assert.True(taken.GetProperty("handled").GetBoolean());
        Assert.Contains("Pepsi Max: 2 packs + 7 cans left", taken.GetProperty("reply").GetString());
        Assert.Equal(23, await Left());

        Assert.Contains("2 packs + 6 cans left", (await Command("I took a pepsi from the fridge")).GetProperty("reply").GetString());
        Assert.Contains("2 packs + 5 cans left", (await Command("we've had a pepsi")).GetProperty("reply").GetString());
        Assert.Contains("2 packs + 3 cans left", (await Command("I've taken two pepsis out of the fridge")).GetProperty("reply").GetString());
        Assert.Contains("2 packs + 2 cans left", (await Command("Oi Grev Mind, I've taken a pepsi out the fridge")).GetProperty("reply").GetString());
        Assert.Equal(18, await Left());
    }

    [Fact]
    public async Task Plain_words_add_to_lists_and_record_shopping()
    {
        Assert.True((await Command("We need bread, butter and bin bags")).GetProperty("handled").GetBoolean());
        var shopping = await Shopping();
        Assert.Contains("Bread", shopping);
        Assert.Contains("Bin bags", shopping);
        Assert.True((await Command("Add fix the gate to the to do list")).GetProperty("handled").GetBoolean());
        var bought = await Command("We bought 6 yoghurts for the fridge");
        Assert.Contains("6 in the fridge", bought.GetProperty("reply").GetString());
        Assert.False((await Command("What's the weather like?")).GetProperty("handled").GetBoolean());
        Assert.False((await Command("We need to talk about the holiday")).GetProperty("handled").GetBoolean());
        Assert.False((await Command("I had a shower")).GetProperty("handled").GetBoolean());
    }

    [Fact]
    public async Task Expiring_food_is_counted_and_bad_input_refused()
    {
        var today = DateTime.Now.ToString("yyyy-MM-dd");
        await Add("Chicken", "fridge", 1, expires: today);
        var stock = await Client.GetFromJsonAsync<JsonElement>("/api/inventory");
        Assert.True(stock.GetProperty("summary").GetProperty("expiringSoon").GetInt32() >= 1);
        Assert.Contains("freezer", stock.GetProperty("locations").EnumerateArray().Select(l => l.GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/inventory", new { name = "", location = "fridge", quantity = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/inventory", new { name = "X", location = "fridge", quantity = 1, expires = "tomorrow" })).StatusCode);
    }

    [Theory]
    [InlineData("Eggs", "egg")]
    [InlineData("the tomatoes", "tomato")]
    [InlineData("some Berries", "berry")]
    [InlineData("glass", "glass")]
    public void Names_match_how_people_say_them(string said, string expected) => Assert.Equal(expected, InventoryService.Normalise(said));

    [Fact]
    public void Lists_split_into_items() =>
        Assert.Equal(["milk", "bread", "eggs"], HouseholdCommands.Items("the milk, bread and some eggs"));
}

public sealed class AiAgentTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private const string Base = "http://zimaos.test:11434/v1";
    private string adminId = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private Task<HttpResponseMessage> Connect(string type, string url, string? model, string? key = null, bool actions = true) =>
        Client.PutAsJsonAsync("/api/ai", new
        {
            connection = new { type, url, model, name = "ZimaOS agent", shareHousehold = true, allowActions = actions },
            key, adminGrevId = adminId, adminPin = "4321",
        });

    private async Task<JsonElement> Ask(string message)
    {
        var response = await Client.PostAsJsonAsync("/api/ai/ask", new { message, history = Array.Empty<object>() });
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task Connecting_needs_an_admin_and_the_key_is_never_shown()
    {
        var refused = await Client.PutAsJsonAsync("/api/ai", new { connection = new { type = "openai", url = Base, model = "llama3" }, adminGrevId = adminId, adminPin = "0000" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Connect("openai", "ftp://x", "m")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Connect("openai", Base, null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Connect("openai", Base + "/", "llama3", key: "secret-key")).StatusCode);
        var text = await Client.GetStringAsync("/api/ai");
        Assert.DoesNotContain("secret-key", text);
        var info = JsonDocument.Parse(text).RootElement;
        Assert.True(info.GetProperty("hasKey").GetBoolean());
        Assert.Equal(Base, info.GetProperty("connection").GetProperty("url").GetString());
    }

    [Fact]
    public async Task Household_commands_work_without_any_agent()
    {
        await Client.PostAsJsonAsync("/api/ai/remove", new { adminGrevId = adminId, adminPin = "4321" });
        var reply = await Ask("we've run out of coffee");
        Assert.Equal("grevos", reply.GetProperty("source").GetString());
        Assert.Contains("Coffee", reply.GetProperty("reply").GetString());
        var other = await Ask("Tell me a joke");
        Assert.Contains("Settings", other.GetProperty("reply").GetString());
    }

    [Fact]
    public async Task An_openai_compatible_agent_answers_and_can_use_household_tools()
    {
        await Connect("openai", Base, "llama3", key: "k1");
        var url = Base + "/chat/completions";
        var queue = agent.Feeds.Queued.GetOrAdd(url, _ => new());
        queue.Enqueue(JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "add_to_list", arguments = "{\"item\":\"Birthday candles\"}" } } } } } },
        }));
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Done - candles are on the list." } } } }));

        var reply = await Ask("Can you sort out candles for Saturday's cake?");
        Assert.Equal("agent", reply.GetProperty("source").GetString());
        // What the tool did is the answer: the AI isn't asked to say it again its own way.
        Assert.Equal("Added Birthday candles to the shopping list.", reply.GetProperty("reply").GetString());
        Assert.Contains(reply.GetProperty("changes").EnumerateArray(), c => c.GetString()!.Contains("Birthday candles"));
        queue.Clear();

        var sent = agent.Feeds.Seen.Where(s => s.Url == url).ToList();
        Assert.Equal("Bearer k1", sent[^1].Auth);
        var first = JsonNode.Parse(Assert.Single(sent).Body)!;
        Assert.Equal("llama3", first["model"]!.GetValue<string>());
        // With tools the instructions never change (so the server keeps them worked out); the time goes with the question.
        Assert.DoesNotContain("shoppingList", first["messages"]![0]!["content"]!.GetValue<string>());
        Assert.StartsWith("[", first["messages"]!.AsArray()[^1]!["content"]!.GetValue<string>());
        Assert.False(first["chat_template_kwargs"]!["enable_thinking"]!.GetValue<bool>());
        Assert.Equal(28, first["tools"]!.AsArray().Count);
    }

    [Fact]
    public async Task The_ai_hears_what_the_house_has_apart_from_the_shopping_list()
    {
        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Baked beans", location = "cupboard", quantity = 4, unit = "" })).EnsureSuccessStatusCode();
        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Bin bags", location = "cupboard", quantity = 0, unit = "" })).EnsureSuccessStatusCode();
        await Connect("openai", "http://supplies.test/v1", "gm-home-1");
        var url = "http://supplies.test/v1/chat/completions";
        var queue = agent.Feeds.Queued.GetOrAdd(url, _ => new());
        queue.Enqueue(JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "s1", type = "function", function = new { name = "get_home_supplies", arguments = "{}" } } } } } },
        }));
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "You've got baked beans." } } } }));

        await Ask("What have we got in the home supplies?");
        var sent = JsonNode.Parse(agent.Feeds.Seen.Last(s => s.Url == url).Body)!;
        var result = sent["messages"]!.AsArray()[^1]!["content"]!.GetValue<string>();
        Assert.StartsWith("Home supplies (what's in the house, not the shopping list):", result);
        Assert.Contains("Baked beans (4)", result);
        Assert.Contains("Run out of", result);
        Assert.DoesNotContain("Bin bags (", result);
        Assert.Contains("never mix them up", sent["messages"]![0]!["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_ai_is_found_again_after_it_moves_on_its_server()
    {
        agent.Services.GetRequiredService<GrevOS.Agent.Assistant.AiAgentService>().ReconnectWait = TimeSpan.Zero;
        await Connect("openai", "http://moved.test:8080/v1", "gm-home-1", key: "k9");
        // The server was changed: the AI now answers on another port, and the old address is gone.
        agent.Feeds.Responses["http://moved.test:1234/v1/models"] = (HttpStatusCode.OK, "{\"data\":[{\"id\":\"gm-home-1\"}]}");
        agent.Feeds.Queued.GetOrAdd("http://moved.test:1234/v1/chat/completions", _ => new())
            .Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Still here." } } } }));

        var reply = await Ask("Are you there?");
        Assert.Equal("Still here.", reply.GetProperty("reply").GetString());
        Assert.Equal("Bearer k9", agent.Feeds.Seen.Last(s => s.Url == "http://moved.test:1234/v1/chat/completions").Auth);
        Assert.Contains("moved.test:1234/v1", await Client.GetStringAsync("/api/ai"));
    }

    [Fact]
    public async Task A_secure_ai_is_never_followed_to_plain_http()
    {
        var ai = agent.Services.GetRequiredService<GrevOS.Agent.Assistant.AiAgentService>();
        ai.ReconnectWait = TimeSpan.Zero;
        await Connect("openai", "https://secure.test:8443/v1", "gm-home-1", key: "k7");
        agent.Feeds.Responses["http://secure.test:1234/v1/models"] = (HttpStatusCode.OK, "{\"data\":[{\"id\":\"gm-home-1\"}]}");
        Assert.Null(await ai.ReconnectAsync(ai.Connection!, CancellationToken.None));
        Assert.DoesNotContain(agent.Feeds.Seen, s => s.Url.StartsWith("http://secure.test", StringComparison.Ordinal) && s.Auth is not null);
    }

    [Fact]
    public async Task Ollama_used_the_openai_way_is_followed_to_its_new_port()
    {
        var ai = agent.Services.GetRequiredService<GrevOS.Agent.Assistant.AiAgentService>();
        ai.ReconnectWait = TimeSpan.Zero;
        await Connect("openai", "http://ollama-moved.test:8080/v1", "qwen3:4b");
        agent.Feeds.Responses["http://ollama-moved.test:11434/api/tags"] = (HttpStatusCode.OK, "{\"models\":[{\"name\":\"qwen3:4b\"}]}");
        var found = await ai.ReconnectAsync(ai.Connection!, CancellationToken.None);
        Assert.Equal("http://ollama-moved.test:11434/v1", found?.Url);
        Assert.Equal("openai", found?.Type);
    }

    [Fact]
    public async Task The_shopping_list_what_is_low_and_the_week_are_answered_straight_away()
    {
        await Client.PostAsJsonAsync("/api/ai/remove", new { adminGrevId = adminId, adminPin = "4321" });
        await Client.PostAsJsonAsync("/api/command", new { text = "we need pineapple" });
        var list = await Ask("What's the shopping list?");
        Assert.Equal("grevos", list.GetProperty("source").GetString());
        Assert.Contains("Pineapple", list.GetProperty("reply").GetString());

        (await Client.PostAsJsonAsync("/api/inventory", new { name = "Rice", location = "cupboard", quantity = 0, unit = "" })).EnsureSuccessStatusCode();
        Assert.Contains("rice", (await Ask("what are we low on")).GetProperty("reply").GetString());

        var week = await Ask("Hey Grev, what have we got on this week?");
        Assert.Equal("grevos", week.GetProperty("source").GetString());
        Assert.DoesNotContain("Settings", week.GetProperty("reply").GetString());
    }

    [Fact]
    public async Task The_ai_can_use_anything_the_tablet_can_but_not_the_dangerous_calls()
    {
        var tablet = agent.Services.GetRequiredService<GrevOS.Agent.Assistant.TabletControl>();
        Assert.Contains("chores", tablet.Actions(null));
        var calendarCalls = tablet.Actions("calendar");
        Assert.Contains("POST /api/calendar/events", calendarCalls);
        Assert.Contains("title: text", calendarCalls);
        Assert.DoesNotContain("POST /api/power/off", tablet.Actions("power"));
        Assert.DoesNotContain("POST /api/members", tablet.Actions("members"));

        var (status, text) = await tablet.CallAsync("POST", "/api/calendar/events", "{\"title\":\"Swimming\",\"start\":\"2027-04-03T09:00:00Z\",\"end\":\"2027-04-03T10:00:00Z\"}", adminId, CancellationToken.None);
        Assert.True(status is >= 200 and < 300, text);
        Assert.Contains(agent.Services.GetRequiredService<GrevOS.Agent.Calendar.CalendarService>().GetLocalEvents(), e => e.Title == "Swimming");
        var id = JsonNode.Parse(text)!["id"]!.GetValue<string>();
        Assert.Equal(200, (await tablet.CallAsync("GET", $"api/calendar/events/{id}", null, adminId, CancellationToken.None)).Status);
        Assert.Equal(403, (await tablet.CallAsync("POST", "/api/power/off", null, adminId, CancellationToken.None)).Status);
        Assert.Equal(403, (await tablet.CallAsync("PUT", "/api/ai", "{}", adminId, CancellationToken.None)).Status);
        Assert.Equal(403, (await tablet.CallAsync("POST", "/api/wifi/connect", "{}", adminId, CancellationToken.None)).Status);
        Assert.Equal(403, (await tablet.CallAsync("GET", "/api/stream?url=http://radio.test/live", null, adminId, CancellationToken.None)).Status);
        Assert.DoesNotContain("/api/stream", tablet.Actions("stream"));
        Assert.Equal(404, (await tablet.CallAsync("GET", "/api/nothing-here", null, null, CancellationToken.None)).Status);

        // Through the AI: it finds the call and makes it, and the change is reported.
        const string gm = "http://gm-home-tablet.test:8090/v1";
        await Connect("openai", gm, "gm-home-1");
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        queue.Enqueue(JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "tablet_do", arguments = JsonSerializer.Serialize(new { method = "DELETE", path = $"/api/calendar/events/{id}" }) } } } } } },
        }));
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Removed swimming." } } } }));
        var reply = await Ask("remove swimming");
        Assert.DoesNotContain(agent.Services.GetRequiredService<GrevOS.Agent.Calendar.CalendarService>().GetLocalEvents(), e => e.Title == "Swimming");
        Assert.Equal($"DELETE /api/calendar/events/{id}", reply.GetProperty("changes")[0].GetString());
    }

    [Fact]
    public async Task Removing_an_event_really_removes_it_and_says_when_it_cannot()
    {
        const string gm = "http://gm-home-remove.test:8090/v1";
        await Connect("openai", gm, "gm-home-1");
        var calendar = agent.Services.GetRequiredService<GrevOS.Agent.Calendar.CalendarService>();
        calendar.SaveLocalEvent(new GrevOS.Agent.Calendar.LocalEvent("", "Dentist", false, new DateTime(2027, 3, 2, 10, 0, 0, DateTimeKind.Utc), new DateTime(2027, 3, 2, 11, 0, 0, DateTimeKind.Utc), null, null, null, null));
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        void Remove(string title)
        {
            queue.Enqueue(JsonSerializer.Serialize(new
            {
                choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "remove_calendar_event", arguments = JsonSerializer.Serialize(new { title, date = "2027-03-02" }) } } } } } },
            }));
            queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Done." } } } }));
        }

        Remove("dentist");
        var reply = await Ask("remove the dentist on 2 March");
        Assert.DoesNotContain(calendar.GetLocalEvents(), e => e.Title == "Dentist");
        Assert.Contains("Calendar: removed Dentist", reply.GetProperty("changes")[0].GetString());
        Assert.Contains("Removed 'Dentist'", reply.GetProperty("reply").GetString());
        queue.Clear();

        // Gone already: the AI is told plainly that nothing was removed.
        Remove("dentist");
        await Ask("remove the dentist on 2 March");
        var told = JsonNode.Parse(agent.Feeds.Seen.Last(x => x.Url == gm + "/chat/completions").Body)!["messages"]!.AsArray()[^1]!;
        Assert.Contains("Nothing was removed", told["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_shift_uses_that_persons_usual_hours_unless_times_are_said()
    {
        const string gm = "http://gm-home-shift.test:8090/v1";
        await Connect("openai", gm, "gm-home-1");
        var store = agent.Services.GetRequiredService<GrevOS.Agent.Data.HomeStore>();
        var calendar = agent.Services.GetRequiredService<GrevOS.Agent.Calendar.CalendarService>();
        // Monday to Thursday 09:00 to 17:00, and Fridays 08:00 to 13:00.
        store.SetWork(adminId, new GrevOS.Agent.Data.WorkPattern("09:00", "17:00", "weekly", [1, 2, 3, 4],
            More: [new GrevOS.Agent.Data.WorkPattern("08:00", "13:00", "weekly", [5])]));
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        async Task<string> Shift(object args)
        {
            queue.Enqueue(JsonSerializer.Serialize(new
            {
                choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "add_work_shift", arguments = JsonSerializer.Serialize(args) } } } } } },
            }));
            queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Done." } } } }));
            var reply = await Ask("add a shift");
            queue.Clear();
            // Added: that's the answer. Not added: the AI is told why.
            if (reply.GetProperty("changes").GetArrayLength() > 0) return reply.GetProperty("reply").GetString()!;
            return JsonNode.Parse(agent.Feeds.Seen.Last(x => x.Url == gm + "/chat/completions").Body)!["messages"]!.AsArray()[^1]!["content"]!.GetValue<string>();
        }
        DateTime Local(int day, int hour) => new DateTime(2027, 3, day, hour, 0, 0, DateTimeKind.Local).ToUniversalTime();
        GrevOS.Agent.Calendar.LocalEvent[] Shifts() => [.. calendar.GetLocalEvents().Where(e => e.Shift && e.MemberId == adminId)];

        // No times said, on a Saturday: their main hours.
        Assert.Equal("Added Admin's shift on Saturday 6 March, 09:00 to 17:00.", await Shift(new { person = "Admin's", date = "2027-03-06" }));
        var added = Assert.Single(Shifts());
        Assert.Equal((Local(6, 9), Local(6, 17), "Work"), (added.Start, added.End, added.Title));

        // A Friday is already a shift (Friday's own hours): nothing is added.
        Assert.Equal("Admin already has that shift (Friday 5 March, 08:00 to 13:00). Nothing was added.", await Shift(new { person = "admin", date = "2027-03-05" }));
        Assert.Single(Shifts());

        // Times said: those are used.
        Assert.Equal("Added Admin's shift on Saturday 13 March, 18:00 to 23:00.", await Shift(new { person = "Admin", date = "2027-03-13", start = "18:00", end = "23:00" }));
        Assert.Contains(Shifts(), e => e.Start == Local(13, 18) && e.End == Local(13, 23));

        Assert.Equal("No one called 'Zed' is in the family. Nothing was added.", await Shift(new { person = "Zed", date = "2027-03-20" }));
        Assert.Equal(2, Shifts().Length);

        // Only an end said: their usual start, finishing then.
        Assert.Equal("Added Admin's shift on Saturday 27 March, 09:00 to 13:00.", await Shift(new { person = "Admin", date = "2027-03-27", end = "13:00" }));

        // A night shift (22:00 to 08:00) with only a start said keeps its ten hours, across midnight.
        store.SetWork(adminId, new GrevOS.Agent.Data.WorkPattern("22:00", "08:00", "weekly", [1]));
        Assert.Equal("Added Admin's shift on Saturday 20 March, 21:00 to 07:00.", await Shift(new { person = "Admin", date = "2027-03-20", start = "21:00" }));
        Assert.Contains(Shifts(), e => e.Start == Local(20, 21) && e.End == Local(21, 7));
        store.SetWork(adminId, null);
    }

    [Fact]
    public async Task A_song_comes_from_YouTube_Music_when_it_is_asked_for_by_name()
    {
        const string gm = "http://gm-home-music.test:8090/v1";
        await Connect("openai", gm, "gm-home-1");
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        queue.Enqueue(JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "play_youtube", arguments = "{\"search\":\"starry eyed\",\"what\":\"song\"}" } } } } } },
        }));
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Playing Starry Eyed." } } } }));
        static object Song(string id, string title, string by) => new
        {
            musicResponsiveListItemRenderer = new
            {
                playlistItemData = new { videoId = id },
                flexColumns = new object[]
                {
                    new { musicResponsiveListItemFlexColumnRenderer = new { text = new { runs = new[] { new { text = title } } } } },
                    new { musicResponsiveListItemFlexColumnRenderer = new { text = new { runs = new[] { new { text = by }, new { text = " • " }, new { text = "Bright Lights" } } } } },
                },
            },
        };
        agent.Feeds.Queued.GetOrAdd(GrevOS.Agent.Kitchen.VideoService.MusicSearchUrl, _ => new()).Enqueue(JsonSerializer.Serialize(new
        {
            contents = new { tabbedSearchResultsRenderer = new { tabs = new[] { new { content = new { sections = new[] { new { musicShelfRenderer = new { contents = new[] { Song("U7bcxUC18Jg", "Starry Eyed", "Ellie Goulding"), Song("t18ob5Gp_28", "Starry-Eyed", "Roller Derby") } } } } } } } } },
        }));

        var reply = await Ask("play starry eyed on YouTube Music");
        var show = reply.GetProperty("show");
        Assert.Equal("music", show.GetProperty("screen").GetString());
        Assert.StartsWith("ytm:U7bcxUC18Jg,t18ob5Gp_28", show.GetProperty("part").GetString());
        Assert.Equal("Starry Eyed · Ellie Goulding", show.GetProperty("title").GetString());
    }

    [Fact]
    public async Task The_agent_can_play_a_song_from_YouTube_on_the_screen()
    {
        const string gm = "http://gm-home.test:8090/v1";
        await Connect("openai", gm, "gm-home-1");
        var queue = agent.Feeds.Queued.GetOrAdd(gm + "/chat/completions", _ => new());
        queue.Enqueue(JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new { role = "assistant", content = (string?)null, tool_calls = new[] { new { id = "c1", type = "function", function = new { name = "play_youtube", arguments = "{\"search\":\"mr brightside\",\"what\":\"song\"}" } } } } } },
        }));
        queue.Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message = new { role = "assistant", content = "Playing Mr Brightside." } } } }));
        var search = new Uri($"https://www.youtube.com/results?search_query={Uri.EscapeDataString("mr brightside")}&sp=EgIQAQ%253D%253D").ToString();
        agent.Feeds.Responses[search] = (HttpStatusCode.OK, ResultsPage);

        var reply = await Ask("play mr brightside on youtube");
        Assert.Equal("Playing Mr Brightside.", reply.GetProperty("reply").GetString());
        var show = reply.GetProperty("show");
        Assert.Equal("youtube", show.GetProperty("screen").GetString());
        Assert.StartsWith("yt:gGdGFtwCNBE", show.GetProperty("part").GetString());
        Assert.True(show.GetProperty("song").GetBoolean()); // so a Dot that plays songs itself still can
        Assert.Matches("^yt:[A-Za-z0-9_-]{11}(,[A-Za-z0-9_-]{11})*$", show.GetProperty("part").GetString());
        Assert.Equal("The Killers - Mr. Brightside (Official Music Video)", show.GetProperty("title").GetString());
        var told = JsonNode.Parse(agent.Feeds.Seen.Last(s => s.Url == gm + "/chat/completions").Body)!["messages"]!.AsArray()[^1]!;
        Assert.Contains("from TheKillersMusic", told["content"]!.GetValue<string>());
    }

    private const string ResultsPage = """
        <script>var ytInitialData = {"contents":[{"videoRenderer":{"videoId":"gGdGFtwCNBE","thumbnail":{"thumbnails":[{"url":"x"}]},"title":{"runs":[{"text":"The Killers - Mr. Brightside (Official Music Video)"}]},"ownerText":{"runs":[{"text":"TheKillersMusic"}]}}},
        {"videoRenderer":{"videoId":"ySj7wWx9lbk","thumbnail":{"thumbnails":[]},"title":{"runs":[{"text":"Mr. Brightside \u0026 more \"live\""}]}}}]};</script>
        """;

    [Theory]
    [InlineData("play Yellow", false)]
    [InlineData("Play some music on YouTube", false)]
    [InlineData("play Yellow on YouTube", false)]
    [InlineData("play a YouTube music video", false)]
    [InlineData("Play Yellow on YouTube Music.", true)]
    [InlineData("put you tube music on and play Yellow", true)]
    public void Only_YouTube_Music_by_name_plays_there(string said, bool music) =>
        Assert.Equal(music, GrevOS.Agent.Assistant.AiAgentService.WantsYouTubeMusic(said, []));

    [Fact]
    public void An_answer_keeps_the_app_asked_for()
    {
        string[] before = ["Play something on YouTube Music", "What would you like?"];
        Assert.True(GrevOS.Agent.Assistant.AiAgentService.WantsYouTubeMusic("Coldplay", before));
        Assert.False(GrevOS.Agent.Assistant.AiAgentService.WantsYouTubeMusic("play Coldplay on YouTube", before));
        // Nothing was closed or played, so saying so isn't passed on.
        foreach (var claim in new[] { "Closed YouTube Music.", "OK, I've closed YouTube.", "Playing Yellow by Coldplay." }) Assert.True(GrevOS.Agent.Assistant.AiAgentService.ClaimsAChange(claim), claim);
        foreach (var fact in new[] { "Closed on Sundays.", "The pool is closed today.", "Coldplay are playing in June." }) Assert.False(GrevOS.Agent.Assistant.AiAgentService.ClaimsAChange(fact), fact);
    }

    [Fact]
    public void YouTube_results_are_read_in_order()
    {
        var found = VideoService.ParseResults(ResultsPage);
        Assert.Equal(["gGdGFtwCNBE", "ySj7wWx9lbk"], found.Select(f => f.YoutubeId));
        Assert.Equal("Mr. Brightside & more \"live\"", found[1].Title);
        Assert.Equal("TheKillersMusic", found[0].Channel);
        Assert.Empty(VideoService.ParseResults("<html>consent</html>"));
    }

    [Fact]
    public async Task Ollama_webhook_and_home_assistant_agents_answer()
    {
        await Connect("ollama", "http://nas.test:11434", "qwen3");
        agent.Feeds.Responses["http://nas.test:11434/api/chat"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new { message = new { role = "assistant", content = "Hello from Ollama" } }));
        Assert.Equal("Hello from Ollama", (await Ask("hello")).GetProperty("reply").GetString());

        await Connect("webhook", "http://zimaos.test:8080/agent", null);
        agent.Feeds.Responses["http://zimaos.test:8080/agent"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new
        {
            reply = "Added it.",
            actions = new[] { new { name = "ran_out_of", arguments = new { item = "teabags" } } },
        }));
        var webhook = await Ask("we have no tea left, sort it");
        Assert.Equal("Added it.", webhook.GetProperty("reply").GetString());
        var posted = JsonNode.Parse(agent.Feeds.Seen.Last(s => s.Url == "http://zimaos.test:8080/agent").Body)!;
        Assert.Equal("we have no tea left, sort it", posted["message"]!.GetValue<string>());
        Assert.NotNull(posted["household"]);

        await Connect("homeassistant", "http://ha.test:8123", null, key: "ha-token");
        agent.Feeds.Responses["http://ha.test:8123/api/conversation/process"] = (HttpStatusCode.OK,
            JsonSerializer.Serialize(new { response = new { speech = new { plain = new { speech = "Turned on the kitchen lights." } } } }));
        Assert.Equal("Turned on the kitchen lights.", (await Ask("turn on the kitchen lights")).GetProperty("reply").GetString());
    }

    [Fact]
    public async Task AI_apps_on_a_home_server_are_found_from_its_address()
    {
        agent.Feeds.Responses["http://zima.test:11434/api/tags"] = (HttpStatusCode.OK, """{"models":[{"name":"qwen3:8b"},{"name":"llama3.2"}]}""");
        agent.Feeds.Responses["http://zima.test:3000/api/config"] = (HttpStatusCode.OK, """{"status":true,"name":"Open WebUI","version":"0.6.5","features":{}}""");
        agent.Feeds.Responses["http://zima.test:3000/api/models"] = (HttpStatusCode.Unauthorized, """{"detail":"Not authenticated"}""");
        var response = await Client.PostAsJsonAsync("/api/ai/find", new { address = "zima.test" });
        var found = (await response.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToList();
        Assert.Equal(["ollama http://zima.test:11434 False", "openai http://zima.test:3000/api True"],
            found.Select(f => $"{f.GetProperty("type")} {f.GetProperty("url")} {f.GetProperty("needsKey").GetBoolean()}"));
        Assert.Equal(["llama3.2", "qwen3:8b"], found[0].GetProperty("models").EnumerateArray().Select(m => m.GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/ai/find", new { address = "ftp://zima.test" })).StatusCode);

        // A secure address is tried as it is, and its key never goes over plain http.
        agent.Feeds.Responses["https://secure.test/v1/models"] = (HttpStatusCode.OK, """{"data":[{"id":"m"}]}""");
        response = await Client.PostAsJsonAsync("/api/ai/find", new { address = "https://secure.test", key = "k" });
        Assert.Equal("https://secure.test/v1", (await response.Content.ReadFromJsonAsync<JsonElement>())[0].GetProperty("url").GetString());
        Assert.DoesNotContain(agent.Feeds.Seen, s => s.Url.StartsWith("http://secure.test", StringComparison.Ordinal) && s.Auth is not null);
    }

    [Fact]
    public async Task The_assistant_button_can_be_renamed()
    {
        async Task<string?> Button() => (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("aiButton").GetString();
        Assert.Equal("Ask Local AI", await Button());
        await Client.PutAsJsonAsync("/api/ai/button", new { text = " Ask Jarvis " });
        Assert.Equal("Ask Jarvis", await Button());
        await Client.PutAsJsonAsync("/api/ai/button", new { text = "" });
        Assert.Equal("Ask Local AI", await Button());
    }

    [Fact]
    public async Task Test_lists_models_and_explains_failures()
    {
        agent.Feeds.Responses["http://models.test/v1/models"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new { data = new[] { new { id = "mistral" }, new { id = "llama3" } } }));
        var test = await (await Client.PostAsJsonAsync("/api/ai/test", new { connection = new { type = "openai", url = "http://models.test/v1", model = (string?)null, shareHousehold = true, allowActions = true } }))
            .Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(test.GetProperty("ok").GetBoolean());
        Assert.Equal(["llama3", "mistral"], test.GetProperty("models").EnumerateArray().Select(m => m.GetString()));

        agent.Feeds.Responses["http://down.test/v1/models"] = (0, "");
        var down = await (await Client.PostAsJsonAsync("/api/ai/test", new { connection = new { type = "openai", url = "http://down.test/v1", shareHousehold = true, allowActions = true } }))
            .Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(down.GetProperty("ok").GetBoolean());
        Assert.Contains("can't be reached", down.GetProperty("error").GetString());
    }
}

public sealed class WrittenToolCallTests
{
    [Fact]
    public void A_tool_call_written_as_text_is_still_done()
    {
        const string text = "<tool_call>\n<function=set_volume>\n<parameter=level>\n40\n</parameter>\n</function>\n</tool_call>"
            + "<tool_call><function=add_chore><parameter=title>Bins</parameter><parameter=memberId>GH-ABC</parameter></function></tool_call>";
        Assert.True(GrevOS.Agent.Assistant.AiAgentService.WrittenCalls(text, out var calls));
        Assert.Equal(2, calls.Count);
        Assert.Equal("set_volume", calls[0]!["function"]!["name"]!.GetValue<string>());
        var volume = JsonNode.Parse(calls[0]!["function"]!["arguments"]!.GetValue<string>())!;
        Assert.Equal(40, volume["level"]!.GetValue<int>());
        var chore = JsonNode.Parse(calls[1]!["function"]!["arguments"]!.GetValue<string>())!;
        Assert.Equal("Bins", chore["title"]!.GetValue<string>());
        Assert.Equal("GH-ABC", chore["memberId"]!.GetValue<string>());
    }

    [Fact]
    public void Leftover_tool_call_text_is_never_read_out()
    {
        Assert.False(GrevOS.Agent.Assistant.AiAgentService.WrittenCalls("Done, the bins are on Sam's list.", out _));
        Assert.Equal("Done.", GrevOS.Agent.Assistant.AiAgentService.Finished("Done."));
        Assert.DoesNotContain("<tool_call>", GrevOS.Agent.Assistant.AiAgentService.Finished("<tool_call>{\"name\":\"x\"}</tool_call>"));
    }
}
