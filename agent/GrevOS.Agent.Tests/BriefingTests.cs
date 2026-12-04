using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Tests;

public sealed class BriefingTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Theory]
    [InlineData("Good morning", true)]
    [InlineData("hey grev, what's on today?", true)]
    [InlineData("What's happening tomorrow", true)]
    [InlineData("brief me", true)]
    [InlineData("morning briefing", true)]
    [InlineData("what's on the shopping list", false)]
    [InlineData("good morning to the kitchen lights", false)]
    public void Knows_when_it_is_asked_for_the_day(string text, bool asked) => Assert.Equal(asked, BriefingService.IsAsk(text));

    [Fact]
    public async Task Tomorrow_brings_together_the_calendar_dinner_chores_and_countdowns()
    {
        var client = agent.Client;
        var tomorrow = DateOnly.FromDateTime(DateTime.Now).AddDays(1);
        var day = tomorrow.ToString("yyyy-MM-dd");
        var swimming = tomorrow.ToDateTime(new TimeOnly(10, 0), DateTimeKind.Local).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");
        var swimmingEnd = tomorrow.ToDateTime(new TimeOnly(11, 0), DateTimeKind.Local).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");
        (await client.PostAsJsonAsync("/api/calendar/events", new { title = "Swimming", allDay = false, start = swimming, end = swimmingEnd, location = "Leisure centre" })).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync("/api/meals", new { day, slot = "dinner", text = "Fish pie" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/records/recipe", new { title = "Fish pie", body = "400g fish pie mix\n800g potatoes\nPeas" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/inventory", new { name = "Fish pie mix", location = "freezer", quantity = 1, unit = "packs" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/inventory", new { name = "Peas", location = "freezer", quantity = 0, unit = "bags" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/chores", new { title = "Feed the cat", points = 1, repeat = "once", day })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/records/countdown", new { title = "Holiday", date = tomorrow.AddDays(1).ToString("yyyy-MM-dd"), repeat = "none", extra = new Dictionary<string, string> { ["emoji"] = "🏖️" } })).EnsureSuccessStatusCode();

        (await client.PostAsJsonAsync("/api/records/bin", new { title = "Black bin", date = day, repeat = "weekly" })).EnsureSuccessStatusCode();
        var weekday = ((int)tomorrow.DayOfWeek).ToString();
        var otherDay = (((int)tomorrow.DayOfWeek + 2) % 7).ToString();
        (await client.PostAsJsonAsync("/api/records/bag", new { title = "PE kit", extra = new Dictionary<string, string> { ["days"] = $"{otherDay},{weekday}" } })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/records/bag", new { title = "Library book", extra = new Dictionary<string, string> { ["days"] = otherDay } })).EnsureSuccessStatusCode();
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/records/bag", new { title = "Recorder", extra = new Dictionary<string, string> { ["days"] = "8" } })).StatusCode);

        var briefing = await client.GetFromJsonAsync<JsonElement>("/api/briefing?tomorrow=true");
        Assert.True(briefing.GetProperty("tomorrow").GetBoolean());
        var items = briefing.GetProperty("items").EnumerateArray().ToList();
        var swim = items.Single(i => i.GetProperty("kind").GetString() == "event");
        Assert.Equal("Swimming · Leisure centre", swim.GetProperty("text").GetString());
        Assert.Equal("10:00", swim.GetProperty("time").GetString());
        Assert.Contains(items, i => i.GetProperty("text").GetString() == "Dinner: Fish pie");
        Assert.Contains(items, i => i.GetProperty("text").GetString() == "Take out of the freezer tonight: Fish pie mix");
        Assert.Contains(items, i => i.GetProperty("text").GetString() == "1 chore to do: Feed the cat");
        Assert.Contains(items, i => i.GetProperty("text").GetString() == "Holiday the day after");

        Assert.Contains(items, i => i.GetProperty("text").GetString() == "Black bin collected tomorrow: put out tonight");
        Assert.Contains(items, i => i.GetProperty("text").GetString() == "Pack for tomorrow: PE kit");

        var spoken = briefing.GetProperty("spoken").GetString()!;
        Assert.Contains("There is 1 thing on the calendar tomorrow. The first is Swimming at 10am.", spoken);
        Assert.Contains("Dinner tomorrow is Fish pie.", spoken);

        var asked = await (await client.PostAsJsonAsync("/api/ai/ask", new { message = "What's on tomorrow?" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains("Swimming at 10am", asked.GetProperty("reply").GetString());
    }
}

public sealed class AlarmTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Alarms_need_a_time_and_can_be_turned_off_and_on()
    {
        var client = agent.Client;
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/records/alarm", new { title = "Wake up" })).StatusCode);
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/records/alarm", new { title = "Wake up", extra = new Dictionary<string, string> { ["time"] = "07:00", ["days"] = "1,9" } })).StatusCode);
        var alarm = await (await client.PostAsJsonAsync("/api/records/alarm", new { title = "Wake up", extra = new Dictionary<string, string> { ["time"] = "07:00", ["days"] = "1,2,3,4,5" } })).Content.ReadFromJsonAsync<JsonElement>();
        var id = alarm.GetProperty("id").GetString();
        var off = await (await client.PostAsync($"/api/records/item/{id}/done", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(off.GetProperty("done").GetBoolean());
        var on = await (await client.PostAsync($"/api/records/item/{id}/done", null)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(on.GetProperty("done").GetBoolean());
        // An alarm with no days rings every day.
        (await client.PostAsJsonAsync("/api/records/alarm", new { title = "Medicine", extra = new Dictionary<string, string> { ["time"] = "08:30" } })).EnsureSuccessStatusCode();
    }
}

public sealed class ChoreRotaTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "grevos-rota-" + Guid.NewGuid().ToString("N"));
    public void Dispose() { try { Directory.Delete(_dir, true); } catch (IOException) { } }

    [Fact]
    public void A_rota_chore_takes_turns_and_points_go_to_whoever_had_the_turn()
    {
        var organiser = new GrevOS.Agent.Organiser.OrganiserService(new AgentOptions { DataDirectory = _dir });
        var dishes = organiser.SaveChore(new Chore("", "Empty the dishwasher", 2, "daily", Rota: ["ava", "leo"]));
        var bins = organiser.SaveChore(new Chore("", "Bins out", 3, "weekly", Days: [2], Rota: ["ava", "leo", "sam"]));
        var monday = new DateOnly(2026, 12, 7);

        var today = organiser.GetChoresFor(monday).Single(c => c.Id == dishes.Id).MemberId;
        var tomorrow = organiser.GetChoresFor(monday.AddDays(1)).Single(c => c.Id == dishes.Id).MemberId;
        Assert.NotEqual(today, tomorrow);
        Assert.Equal(today, organiser.GetChoresFor(monday.AddDays(2)).Single(c => c.Id == dishes.Id).MemberId);

        // Weekly: the same person all week, the next person next week.
        var tuesday = monday.AddDays(1);
        var thisWeek = organiser.GetChoresFor(tuesday).Single(c => c.Id == bins.Id).MemberId;
        var nextWeek = organiser.GetChoresFor(tuesday.AddDays(7)).Single(c => c.Id == bins.Id).MemberId;
        Assert.NotEqual(thisWeek, nextWeek);

        organiser.ToggleChore(dishes.Id, monday, null);
        Assert.Equal(today, organiser.GetPoints(monday, monday).Single().MemberId);

        organiser.ForgetMember("leo");
        Assert.Equal("ava", organiser.GetChoresFor(monday.AddDays(1)).Single(c => c.Id == dishes.Id).MemberId); // only Ava left
    }
}

public sealed class AskGrevFamilyTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Grev_says_whose_turn_it_is_and_how_much_money_someone_has()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        var kid = await (await client.PostAsJsonAsync("/api/members", new { name = "Ava", colour = "#FF8800", adminGrevId = adminId, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        var kidId = kid.GetProperty("grevId").GetString()!;
        (await client.PostAsJsonAsync("/api/chores", new { title = "Empty the dishwasher", memberId = kidId, points = 2, repeat = "daily" })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync($"/api/money/{kidId}/change", new { amount = 350, kind = "gift", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();

        async Task<string> Ask(string text) =>
            (await (await client.PostAsJsonAsync("/api/command", new { text })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reply").GetString()!;

        Assert.Equal("It's Ava's turn to empty the dishwasher today.", await Ask("Whose turn is it to empty the dishwasher?"));
        Assert.Equal("Ava has £3.50 to spend.", await Ask("How much money has Ava got?"));
        Assert.Equal("I don't know anyone called Bob.", await Ask("how much pocket money has bob got"));
    }
}
