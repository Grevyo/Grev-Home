using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Organiser;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>"Did you mean eggs?": asked when what was heard matches nothing but sounds like one thing that does, and done only on a yes.</summary>
public sealed class NearMissTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Server = "http://nearmiss.test:1234";
    private OrganiserService Lists => agent.Services.GetRequiredService<OrganiserService>();
    private AiAgentService Ai => agent.Services.GetRequiredService<AiAgentService>();
    private readonly List<AiMessage> talk = [];
    private string admin = "";

    public async Task InitializeAsync()
    {
        if (!(await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("setupComplete").GetBoolean())
        {
            (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Alexa", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            foreach (var (name, quantity) in new[] { ("Semi-skimmed milk", 4), ("Pasta", 3), ("Weetabix", 2), ("Pepsi Max", 6), ("Baked beans", 4) })
                (await agent.Client.PostAsJsonAsync("/api/inventory", new { name, location = "cupboard", quantity, unit = "" })).EnsureSuccessStatusCode();
        }
        admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString()!;
        (await agent.Client.PutAsJsonAsync("/api/ai", new { connection = new { type = "openai", url = Server + "/v1", model = "m", name = "GrevMind", shareHousehold = true, allowActions = true }, key = "k", adminGrevId = admin, adminPin = "4321" })).EnsureSuccessStatusCode();
        foreach (var item in Lists.ShoppingList().ToList()) agent.Services.GetRequiredService<HouseholdActions>().OffList([item]);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>Says it as part of a conversation, as the tablet and a Dot do.</summary>
    private async Task<AiReply> Say(string text)
    {
        var reply = await Ai.AskAsync(text, [.. talk], admin, admin, default);
        talk.Add(new("user", text));
        talk.Add(new("assistant", reply.Reply));
        return reply;
    }

    private void OnList(params string[] items) => agent.Services.GetRequiredService<GrevOS.Agent.Kitchen.HouseholdCommands>().AddToList(items, null, admin);
    private void Queue(object message) => agent.Feeds.Queued.GetOrAdd(Server + "/v1/chat/completions", _ => new()).Enqueue(JsonSerializer.Serialize(new { choices = new[] { new { message } } }));
    private void Model(string tool, object args) => Queue(new { role = "assistant", content = "", tool_calls = new[] { new { id = "c1", type = "function", function = new { name = tool, arguments = JsonSerializer.Serialize(args) } } } });
    private void Says(string text) => Queue(new { role = "assistant", content = text });
    private double Left(string name) => agent.Services.GetRequiredService<GrevOS.Agent.Kitchen.InventoryService>().List().Single(i => i.Name == name).Quantity;

    [Theory]
    [InlineData("pastor", "Pasta")]
    [InlineData("melk", "Milk")]
    [InlineData("tea cakes", "take eggs")]
    [InlineData("netflicks", "Netflix")]
    [InlineData("wheat a bix", "Weetabix")]
    [InlineData("beans", "Bins")]
    [InlineData("grave", "Grev")]
    [InlineData("brockley", "Broccoli")]
    public void Sounds_like(string heard, string name) => Assert.Equal(name, NearMiss.Closest(heard, [name, "Washing powder", "Orange juice"]));

    [Theory]
    [InlineData("bread", "Butter")]
    [InlineData("shower", "Flour")]
    [InlineData("plans", "Pasta")]
    [InlineData("ham", "Jam jars")]
    [InlineData("crisps", "Chips")]
    [InlineData("cheese", "Peas")]
    [InlineData("dentist", "Birthday party")]
    public void Does_not_sound_like(string heard, string name) => Assert.Null(NearMiss.Closest(heard, [name]));

    [Fact]
    public void Two_that_are_as_close_is_not_a_guess_to_make() => Assert.Null(NearMiss.Closest("bat", ["Cat", "Hat"]));

    [Theory]
    [InlineData("yes")]
    [InlineData("Yeah, eggs.")]
    [InlineData("yes please")]
    [InlineData("Eggs!")]
    public async Task Takes_the_right_thing_off_the_list_only_after_a_yes(string yes)
    {
        OnList("Eggs", "Bread");
        var asked = await Say("Tea cakes off the shopping list.");
        Assert.Equal("Did you mean take eggs off the shopping list?", asked.Reply);
        Assert.Empty(asked.Changes);
        Assert.Contains("Eggs", Lists.ShoppingList());
        Assert.Equal("Took eggs off the shopping list.", (await Say(yes)).Reply);
        Assert.Equal(["Bread"], Lists.ShoppingList());
    }

    [Theory]
    [InlineData("no")]
    [InlineData("No thanks.")]
    [InlineData("never mind")]
    public async Task A_no_leaves_it_alone(string no)
    {
        OnList("Eggs");
        Assert.Equal("Did you mean eggs?", (await Say("take the egs off the shopping list")).Reply);
        Assert.Equal("OK, I've left it alone.", (await Say(no)).Reply);
        Assert.Contains("Eggs", Lists.ShoppingList());
    }

    [Fact]
    public async Task No_I_said_something_else_does_that_instead()
    {
        OnList("Eggs", "Bacon");
        await Say("Tea cakes off the shopping list");
        Assert.Equal("Took bacon off the shopping list.", (await Say("No, I said bacon")).Reply);
        Assert.Equal(["Eggs"], Lists.ShoppingList());
    }

    [Fact]
    public async Task Adding_asks_only_when_it_sounds_the_same_as_something_kept()
    {
        Assert.Equal("Did you mean pasta?", (await Say("Add pastor to the shopping list")).Reply);
        Assert.Empty(Lists.ShoppingList());
        Assert.Equal("Added Pasta to the shopping list.", (await Say("yes")).Reply);

        // Real things to buy aren't queried, however alike.
        foreach (var item in new[] { "pesto", "pastry", "butter", "string", "batteries" })
            Assert.StartsWith("Added", (await Say($"add {item} to the shopping list")).Reply);
        Assert.Equal(6, Lists.ShoppingList().Count());
    }

    [Fact]
    public async Task A_no_to_adding_adds_what_was_said()
    {
        Assert.Equal("Did you mean pasta?", (await Say("we've run out of pastor")).Reply);
        Assert.Contains("Pastor is on the shopping list", (await Say("no")).Reply);
        Assert.Equal(["Pastor"], Lists.ShoppingList());
        Assert.Equal(3, Left("Pasta"));
    }

    [Fact]
    public async Task Using_and_checking_ask_too()
    {
        var before = Left("Weetabix");
        Assert.Equal("Did you mean weetabix?", (await Say("I ate one wheatabicks")).Reply);
        Assert.Equal(before, Left("Weetabix"));
        await Say("yes");
        Assert.Equal(before - 1, Left("Weetabix"));

        Assert.Equal("Did you mean semi-skimmed milk?", (await Say("have we got any melk")).Reply);
        Assert.StartsWith("Semi-skimmed milk: 4", (await Say("yes")).Reply);
    }

    [Fact]
    public async Task Chores_events_and_names_ask_too()
    {
        (await agent.Client.PostAsJsonAsync("/api/chores", new { title = "Empty the bins", memberId = admin, points = 1, repeat = "daily" })).EnsureSuccessStatusCode();
        Assert.Equal("Did you mean “Empty the bins”?", (await Say("I've done the beans")).Reply);
        Assert.StartsWith("Marked empty the bins as done", (await Say("yes")).Reply);

        var day = DateTime.Today.AddDays(3).AddHours(15);
        agent.Services.GetRequiredService<CalendarService>().SaveLocalEvent(new LocalEvent("", "Dentist", false, day.ToUniversalTime(), day.AddHours(1).ToUniversalTime(), null, null, null, null));
        Assert.Equal("Did you mean dentist?", (await Say("when is the dentists'")).Reply is var r && r.StartsWith("Dentist is") ? "Did you mean dentist?" : r);
        Assert.Equal("Did you mean dentist?", (await Say("move the dennist to 4pm")).Reply);
        Assert.Contains("at 4pm", (await Say("yes")).Reply);

        Assert.Equal("Did you mean Alexa?", (await Say("when is Alexia's birthday")).Reply);
        Assert.Contains("Alexa", (await Say("yes")).Reply);
    }

    [Fact]
    public async Task What_the_ai_is_asked_to_do_is_checked_the_same_way()
    {
        OnList("Eggs");
        Model("remove_from_shopping_list", new { item = "egs" });
        var asked = await Say("we don't need egs any more so get rid of them would you");
        Assert.Equal("Did you mean eggs?", asked.Reply);
        Assert.Contains("Eggs", Lists.ShoppingList());

        Model("remove_from_shopping_list", new { item = "eggs" });
        Assert.Equal("Took eggs off the shopping list.", (await Say("yes")).Reply);
        Assert.Empty(Lists.ShoppingList());
        var sent = agent.Feeds.Seen.Last(s => s.Url == Server + "/v1/chat/completions").Body;
        Assert.Contains("we don't need eggs any more", JsonDocument.Parse(sent).RootElement.GetProperty("messages").EnumerateArray().Last(m => m.GetProperty("role").GetString() == "user").GetProperty("content").GetString());
    }

    [Fact]
    public async Task Other_things_are_not_mistaken_for_an_answer_or_a_near_miss()
    {
        OnList("Eggs");
        await Say("Tea cakes off the shopping list");
        Assert.Equal("Added Bread to the shopping list.", (await Say("add bread to the shopping list")).Reply);
        Says("Glad to help.");
        Assert.Equal("Glad to help.", (await Say("yes")).Reply); // the question has gone by
        Assert.Contains("Eggs", Lists.ShoppingList());

        // Taking the bins out isn't about beans.
        Says("Well done.");
        Assert.Equal("Well done.", (await Say("I took the binns")).Reply);

        // A guest isn't told what's here.
        Says("I can't say.");
        Assert.DoesNotContain("Did you mean", (await Ai.AskAsync("have we got any melk", [], null, null, default, guest: true)).Reply);
    }
}
