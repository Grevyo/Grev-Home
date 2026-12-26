using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Calendar;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Everyday requests done with no AI, each checked against what was really saved. Now is Saturday 26 December 2026, 18:30.</summary>
public sealed class HouseholdActionsTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private static readonly DateTime Now = new(2026, 12, 26, 18, 30, 0);
    private HouseholdActions Actions => agent.Services.GetRequiredService<HouseholdActions>();
    private CalendarService Calendar => agent.Services.GetRequiredService<CalendarService>();
    private Task<ActionResult?> Say(string text, string? who = null) => Actions.RunAsync(text, who, who, Now, default);
    private async Task Stock(string name, double quantity, string? expires = null) =>
        (await agent.Client.PostAsJsonAsync("/api/inventory", new { name, location = "fridge", quantity, unit = "", expires })).EnsureSuccessStatusCode();
    private DateTime? Starts(string title) => Calendar.GetLocalEvents().SingleOrDefault(e => e.Title == title)?.Start.ToLocalTime();

    [Theory]
    [InlineData("Add a dentist appointment next Friday at 3pm", "Dentist appointment", "2027-01-01T15:00", "Friday 1 January at 3pm")]
    [InlineData("remind me to ring mum tomorrow at 6", "Ring mum", "2026-12-27T18:00", "Sunday 27 December, at 6pm")]
    [InlineData("can you put swimming on the calendar for tuesday at half 4 please", "Swimming", "2026-12-29T16:30", "Tuesday 29 December at 4:30pm")]
    public async Task Adds_an_event_on_the_day_said_and_says_that_day(string said, string title, string starts, string spoken)
    {
        var result = await Say(said);
        Assert.Contains(spoken, result!.Reply);
        Assert.Equal(DateTime.Parse(starts), Starts(title));

        // Said again (or sent twice): still there once, and it says so.
        Assert.Contains("already", (await Say(said))!.Reply);
        Assert.NotNull(Starts(title));
    }

    [Fact]
    public async Task Moves_an_event_without_being_told_its_day()
    {
        await Say("add vet appointment on wednesday at 2pm");
        var result = await Say("move the vet appointment to 4pm");
        Assert.Equal("Moved Vet appointment from Wednesday 30 December at 2pm to Wednesday 30 December at 4pm.", result!.Reply);
        Assert.Equal(new DateTime(2026, 12, 30, 16, 0, 0), Starts("Vet appointment"));
        Assert.Contains("Nothing was moved", (await Say("move the opera to 4pm"))!.Reply);
    }

    [Fact]
    public async Task Says_which_chores_are_left()
    {
        Assert.Matches("^(There are no chores today|Every chore is done today|Still to do today: )", (await Say("what chores are left today"))!.Reply);
        Assert.NotNull(await Say("which jobs still need doing"));
        Assert.Null(await Say("which jobs are there on friday"));
    }

    [Fact]
    public async Task Finds_when_something_is_by_its_name()
    {
        await Say("add eye test appointment on wednesday at 2pm");
        Assert.Contains("is Wednesday 30 December at 2pm.", (await Say("what day is my eye test"))!.Reply);
        Assert.Null(await Say("when is the next world cup"));
    }

    [Fact]
    public async Task A_dated_reminder_to_buy_something_is_a_reminder()
    {
        var commands = agent.Services.GetRequiredService<GrevOS.Agent.Kitchen.HouseholdCommands>();
        Assert.False(commands.Run("remind me to buy a card on friday", null).Handled);
        Assert.Contains("Paint", commands.Run("stick paint on the list for when I next go shopping", null).Reply);
        Assert.Contains("Glue", commands.Run("we're completely out of glue now", null).Reply, StringComparison.OrdinalIgnoreCase);
        Assert.NotNull(await Say("remind me to buy a card on friday"));
        Assert.False(commands.Run("we've used up the squash, and take string off the list", null).Handled);
        Assert.False(commands.Run("put it on the list", null).Handled);
        Assert.EndsWith("?", commands.Run("put the thing on the list", null).Reply);
        Assert.Equal(2, commands.Run("add salt and pepper to the list", null).Changes.Count);
    }

    [Theory]
    [InlineData("add a dentist appointment on 31 february at 3pm")]
    [InlineData("add an optician appointment today at 9am")]
    [InlineData("add a doctors appointment")]
    public async Task Adds_nothing_when_the_time_is_wrong_gone_or_missing(string said)
    {
        var before = Calendar.GetLocalEvents().Count;
        var result = await Say(said);
        Assert.Empty(result!.Changes);
        Assert.Equal(before, Calendar.GetLocalEvents().Count);
    }

    [Fact]
    public async Task Says_what_is_in_and_what_is_going_off()
    {
        await Stock("Milk", 2, "2026-12-28");
        await Stock("Butter", 0);
        await Stock("Ham", 1, "2026-12-25");
        Assert.Equal("Milk: 2 in the fridge. Use it by Monday 28 December.", (await Say("Have we got any milk left?"))!.Reply);
        Assert.StartsWith("No, there's no butter left.", (await Say("is there any butter"))!.Reply);
        Assert.StartsWith("Milk: 2", (await Say("how much milk have we got in the fridge"))!.Reply);
        var soon = (await Say("What's going off soon?"))!.Reply;
        Assert.Contains("milk", soon);
        Assert.Contains("past its date", soon);
        Assert.Null(await Say("have we got any plans"));
        Assert.Null(await Say("how many people live in france"));
    }

    [Fact]
    public async Task Takes_things_off_the_shopping_list_and_marks_chores_done()
    {
        await agent.Client.PostAsJsonAsync("/api/command", new { text = "add crisps to the shopping list" });
        Assert.Equal("Took crisps off the shopping list.", (await Say("take the crisps off the shopping list"))!.Reply);
        Assert.Contains("Nothing was removed", (await Say("take the crisps off the shopping list"))!.Reply);

        var added = await agent.Client.PostAsJsonAsync("/api/members", new { name = "Sam", colour = "#2FC7FF", role = "admin", isAdmin = true });
        var sam = added.IsSuccessStatusCode ? (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grevId").GetString()
            : (await agent.Client.GetFromJsonAsync<JsonElement>("/api/members")).EnumerateArray().Select(m => m.GetProperty("grevId").GetString()).FirstOrDefault() ?? await SetUp();
        (await agent.Client.PostAsJsonAsync("/api/chores", new { title = "Empty the dishwasher", memberId = sam, points = 1, repeat = "daily" })).EnsureSuccessStatusCode();
        Assert.StartsWith("Marked empty the dishwasher as done", (await Say("Mark the dishwasher as done", sam))!.Reply);
        // Said twice, it stays done.
        Assert.Contains("already", (await Say("I've done the dishwasher", sam))!.Reply);
        Assert.Null(await Say("I've done the shopping", sam));
    }

    private async Task<string?> SetUp() => (await (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Testers", memberName = "Sam", colour = "#2FC7FF" }))
        .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grevId").GetString();

    [Theory]
    [InlineData("Set a timer for 10 minutes", "600", "Timer set on the tablet for 10 minutes.")]
    [InlineData("set a 5 minute timer for the pasta", "300", "Pasta timer set on the tablet for 5 minutes.")]
    [InlineData("can you set a timer for an hour please", "3600", "Timer set on the tablet for 1 hour.")]
    [InlineData("set an egg timer for half an hour", "1800", "Egg timer set on the tablet for 30 minutes.")]
    [InlineData("set a timer for two minutes for the eggs", "120", "Eggs timer set on the tablet for 2 minutes.")]
    public void A_timer_goes_to_the_tablet(string said, string seconds, string reply)
    {
        var timer = KitchenTimer.Asked(said);
        Assert.Equal((reply, KitchenTimer.Screen, seconds), (timer!.Value.Reply, timer.Value.Show.Screen, timer.Value.Show.Part));
    }

    [Theory]
    [InlineData("cancel the timer")]
    [InlineData("how long is left on the timer")]
    [InlineData("set a timer")]
    [InlineData("set a timer for 90 hours")]
    public void Not_a_timer_it_can_start(string said) => Assert.Null(KitchenTimer.Asked(said));

    [Fact]
    public async Task Says_plainly_when_there_is_no_forecast() => Assert.Contains("can't get the forecast", (await Say("What's the weather like tomorrow?"))!.Reply);

    [Theory]
    [InlineData("stick washing up liquid on the shopping list and tell me what's on tomorrow")]
    [InlineData("add a dentist appointment on friday at 3pm and add milk to the list")]
    [InlineData("tell me a joke")]
    [InlineData("add milk to the shopping list for friday")]
    [InlineData("what's the capital of australia")]
    [InlineData("put the kettle on")]
    public async Task Leaves_everything_else_for_the_ai(string said) => Assert.Null(await Say(said));
}
