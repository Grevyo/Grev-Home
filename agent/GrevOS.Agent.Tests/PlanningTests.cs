using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Kitchen;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

/// <summary>Annual leave, several days off at once, the week ahead and what usually runs out.</summary>
public sealed class PlanningTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private HomeStore Store => agent.Services.GetRequiredService<HomeStore>();
    private TimeOff TimeOff => agent.Services.GetRequiredService<TimeOff>();
    private string sam = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Sam", colour = "#2FC7FF", pin = "4321" })).EnsureSuccessStatusCode();
            status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        sam = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        Store.SetWork(sam, new WorkPattern("09:00", "17:00", "weekly", [1, 2, 3, 4, 5]));
        Store.SetWork(sam, null, school: true);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<int> Mark(string from, string to, string? why, params string[] bankDays)
    {
        var answer = await Client.PutAsJsonAsync("/api/calendar/time-off", new { from, to, people = new[] { sam }, why, bankDays });
        answer.EnsureSuccessStatusCode();
        return (await answer.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("changed").GetInt32();
    }

    [Fact]
    public async Task A_week_off_is_booked_at_once_and_comes_out_of_the_leave()
    {
        TimeOff.SetAllowance(sam, new LeaveAllowance(28, 4));
        LeaveLeft Left(string today) => TimeOff.Left(DateOnly.Parse(today)).Single(l => l.MemberId == sam);

        // Monday 21 June to the Sunday after, with the Wednesday as a bank holiday: four days of leave.
        Assert.Equal(5, await Mark("2027-06-21", "2027-06-27", "leave", "2027-06-23"));
        Assert.Equal(0, await Mark("2027-06-21", "2027-06-27", "sick")); // already marked: left as they are
        var left = Left("2027-06-01");
        Assert.Equal((0, 4, 24d, "2028-03-31"), (left.Taken, left.Booked, left.Left, left.Until));
        Assert.Equal((2, 2), (Left("2027-06-22").Taken, Left("2027-06-22").Booked));

        TimeOff.SetAllowance(sam, new LeaveAllowance(28, 4, Bank: true));
        Assert.Equal(23, Left("2027-06-01").Left);
        Assert.Equal(28, Left("2028-06-01").Left); // a new leave year

        // Changing their hours doesn't give back what's been taken.
        Store.SetWork(sam, new WorkPattern("10:00", "18:00", "weekly", [1, 2, 3, 4, 5]));
        Assert.Equal(5, Left("2027-07-01").Taken);
        Store.SetWork(sam, new WorkPattern("09:00", "17:00", "weekly", [1, 2, 3, 4, 5]));

        Assert.Equal(5, await Mark("2027-06-21", "2027-06-27", null));
        Assert.Equal(28, Left("2027-06-01").Left);
    }

    [Fact]
    public async Task Clearing_leave_keeps_who_was_sick_and_a_plain_day_off_gets_its_reason()
    {
        Assert.Equal(1, await Mark("2027-09-06", "2027-09-06", "sick"));
        Store.SetWork(sam, Store.GetMember(sam)!.Work!.WithDayOff(new DateOnly(2027, 9, 7), true));
        Assert.Equal(1, await Mark("2027-09-06", "2027-09-07", "leave"));
        Assert.False(Store.GetMember(sam)!.Work!.IsOff(new DateOnly(2027, 9, 7)));
        Assert.Equal(1, await Mark("2027-09-06", "2027-09-07", null));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/calendar/time-off", new { from = "2027-09-07", to = "2027-09-06", people = new[] { sam }, why = "leave" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/calendar/time-off", new { from = "2027-09-06", to = "2027-09-07", people = Array.Empty<string>(), why = "leave" })).StatusCode);
    }

    [Fact]
    public async Task Only_you_or_an_admin_set_your_leave()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PutAsJsonAsync($"/api/calendar/leave/{sam}", new { days = 25 })).StatusCode);
        var session = (await (await Client.PostAsJsonAsync($"/api/members/{sam}/unlock", new { pin = "4321" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString();
        async Task<HttpStatusCode> Set(object body)
        {
            using var request = new HttpRequestMessage(HttpMethod.Put, $"/api/calendar/leave/{sam}") { Content = JsonContent.Create(body) };
            request.Headers.Add(MemberSessions.Header, session);
            return (await Client.SendAsync(request)).StatusCode;
        }
        Assert.Equal(HttpStatusCode.BadRequest, await Set(new { days = 25.3 }));
        Assert.Equal(HttpStatusCode.BadRequest, await Set(new { days = 25, month = 13 }));
        Assert.Equal(HttpStatusCode.OK, await Set(new { days = 25.5, month = 4 }));
        Assert.Equal(25.5, TimeOff.Allowance(sam)!.Days);
        Assert.Equal(HttpStatusCode.OK, await Set(new { days = (double?)null }));
        Assert.Null(TimeOff.Allowance(sam));
    }

    [Fact]
    public async Task The_week_ahead_says_who_is_working_who_is_off_and_what_is_not_planned()
    {
        await Mark("2027-10-13", "2027-10-13", "leave");
        (await Client.PostAsJsonAsync("/api/calendar/events", new { title = "Dentist", allDay = false, start = "2027-10-12T09:30:00Z", end = "2027-10-12T10:00:00Z" })).EnsureSuccessStatusCode();
        var service = agent.Services.GetRequiredService<WeekSummaryService>();
        var week = service.Build(new DateTime(2027, 10, 10, 18, 0, 0)); // Sunday evening: Monday to Sunday
        Assert.Equal(("2027-10-11", "2027-10-17"), (week.From, week.To));
        Assert.Contains(week.Items, i => i.Text == "Sam working Mon, Tue, Thu and Fri");
        Assert.Contains(week.Items, i => i.Text == "Sam off work Wed: annual leave");
        Assert.Contains(week.Items, i => i.Text == "No dinners planned yet");
        Assert.Contains("Dentist on Tuesday at ", week.Spoken);

        Assert.Equal("Monday to Friday", WeekSummaryService.Days([.. Enumerable.Range(11, 5).Select(d => new DateOnly(2027, 10, d))], "dddd"));
        foreach (var ask in new[] { "What's our week looking like?", "What does the week look like", "the week ahead", "How’s the week looking?", "Give me the weekly summary" }) Assert.True(WeekSummaryService.IsAsk(ask), ask);
        foreach (var ask in new[] { "What's on this week?", "add milk to the week", "week" }) Assert.False(WeekSummaryService.IsAsk(ask), ask);
    }

    [Fact]
    public async Task The_week_ahead_reminder_is_sunday_at_six_until_changed()
    {
        async Task<JsonElement> Now() => (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("weekSummary");
        Assert.Equal((true, 0, "18:00", false), ((await Now()).GetProperty("on").GetBoolean(), (await Now()).GetProperty("day").GetInt32(), (await Now()).GetProperty("time").GetString(), (await Now()).GetProperty("announce").GetBoolean()));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/briefing/week", new { on = true, day = 7, time = "18:00" })).StatusCode);
        (await Client.PutAsJsonAsync("/api/briefing/week", new { on = true, day = 6, time = "09:30", announce = true })).EnsureSuccessStatusCode();
        Assert.Equal("09:30", (await Now()).GetProperty("time").GetString());
    }

    [Fact]
    public void What_usually_runs_out_is_noticed_after_four_times()
    {
        var inventory = agent.Services.GetRequiredService<InventoryService>();
        var today = DateOnly.FromDateTime(DateTime.Now);
        StockItem Add(string name) => inventory.Save(new StockItem("", name, "fridge", 2, "", null, null, null, null, null, null, DateTimeOffset.UtcNow), null);
        var (milk, bread, odd) = (Add("Milk"), Add("Bread"), Add("Glue"));
        using var db = new SqliteConnection($"Data Source={Path.Combine(agent.Root, "data", "grevos.db")}");
        db.Open();
        void Log(StockItem item, int daysAgo, double change, double after, string reason)
        {
            using var command = db.CreateCommand();
            command.CommandText = "INSERT INTO inventory_log(id, item_id, name, change, after, reason, member_id, at) VALUES($id, $item, $name, $c, $a, $r, NULL, $at)";
            foreach (var (n, v) in new (string, object)[] { ("$id", Guid.NewGuid().ToString("N")), ("$item", item.Id), ("$name", item.Name), ("$c", change), ("$a", after), ("$r", reason),
                ("$at", new DateTimeOffset(DateTime.Today.AddDays(-daysAgo).AddHours(12)).ToUniversalTime().ToString("O")) }) command.Parameters.AddWithValue(n, v);
            command.ExecuteNonQuery();
        }
        foreach (var week in new[] { 1, 2, 3 }) Log(milk, week * 7 - 1, -1, 0, "used");
        Assert.DoesNotContain(inventory.Habits(today), h => h.Name == "Milk"); // three times could be chance
        Log(milk, 27, -1, 0, "out");
        foreach (var ago in new[] { 21, 14, 7, 0 }) Log(bread, ago + 6, 1, 1, "bought");
        foreach (var ago in new[] { 60, 58, 31, 5 }) Log(odd, ago, 1, 1, "bought");

        var habits = inventory.Habits(today);
        Assert.Equal($"You usually run out on a {today.AddDays(1).DayOfWeek}", habits.Single(h => h.Name == "Milk").Text);
        Assert.Equal("You usually buy it once a week", habits.Single(h => h.Name == "Bread").Text);
        Assert.Equal(today.AddDays(1), habits.Single(h => h.Name == "Bread").Due);
        Assert.DoesNotContain(habits, h => h.Name == "Glue");

        agent.Services.GetRequiredService<GrevOS.Agent.Organiser.OrganiserService>().AddToListByName(null, "Bread", null);
        Assert.Null(inventory.Habits(today).Single(h => h.Name == "Bread").Due); // already on the list
    }
}
