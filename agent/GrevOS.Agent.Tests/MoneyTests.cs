using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Family;

namespace GrevOS.Agent.Tests;

public sealed class MoneyTests : IDisposable
{
    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private readonly string _dir = Path.Combine(Path.GetTempPath(), "grevos-money-" + Guid.NewGuid().ToString("N"));
    public void Dispose() { try { Directory.Delete(_dir, true); } catch (IOException) { } }

    [Fact]
    public void Pocket_money_is_paid_on_pay_day_and_catches_up_after_the_screen_was_off()
    {
        // Wednesday 2 December 2026; pay day Saturday.
        var clock = new Clock(new DateTimeOffset(2026, 12, 2, 9, 0, 0, TimeSpan.Zero));
        var money = new MoneyService(new AgentOptions { DataDirectory = _dir }, clock);
        money.SetPocketMoney("kid", 250, (int)DayOfWeek.Saturday);
        Assert.Equal(0, money.Balance("kid"));

        clock.Now = clock.Now.AddDays(3); // Saturday
        Assert.Equal(250, money.Accounts(["kid"])[0].Balance);
        Assert.Equal(250, money.Accounts(["kid"])[0].Balance); // paid once, however often it's looked at

        clock.Now = clock.Now.AddDays(15); // two more Saturdays went by while the screen was off
        Assert.Equal(750, money.Accounts(["kid"])[0].Balance);
        Assert.All(money.History("kid"), m => Assert.Equal("pocket money", m.Kind));
    }

    [Fact]
    public void Pocket_money_starts_today_when_today_is_pay_day()
    {
        var clock = new Clock(new DateTimeOffset(2026, 12, 5, 9, 0, 0, TimeSpan.Zero)); // a Saturday
        var money = new MoneyService(new AgentOptions { DataDirectory = _dir }, clock);
        money.SetPocketMoney("kid", 100, (int)DayOfWeek.Saturday);
        Assert.Equal(100, money.Balance("kid"));
        money.SetPocketMoney("kid", 200, (int)DayOfWeek.Saturday); // changing it doesn't pay again
        Assert.Equal(100, money.Balance("kid"));
    }

    [Fact]
    public void Saving_for_a_goal_and_buying_it()
    {
        var money = new MoneyService(new AgentOptions { DataDirectory = _dir }, new Clock(DateTimeOffset.UtcNow));
        money.Change("kid", 1500, "gift", "From Grandma");
        var goal = money.AddGoal("kid", "Lego set", "🧱", 1200);

        Assert.NotNull(money.MoveToGoal(goal.Id, 2000).Error); // only £15 to save
        Assert.Null(money.MoveToGoal(goal.Id, 1000).Error);
        Assert.Equal(500, money.Balance("kid"));
        Assert.Equal(1000, money.Accounts(["kid"])[0].SavedInGoals);
        Assert.Equal("Lego set needs £2.00 more.", money.Reach(goal.Id).Error);

        money.MoveToGoal(goal.Id, 400);
        var (reached, error) = money.Reach(goal.Id);
        Assert.Null(error);
        Assert.NotNull(reached!.Reached);
        Assert.Equal(300, money.Balance("kid")); // £15 - £12 (the £2 extra saved came back)
        Assert.Equal(0, money.Accounts(["kid"])[0].SavedInGoals);
        Assert.Equal("Bought Lego set", money.History("kid")[0].Note);

        Assert.NotNull(money.Change("kid", -500, "spent", "Sweets").Error);
        Assert.Null(money.Change("kid", -300, "spent", "Sweets").Error);
    }

    [Fact]
    public void Removing_a_goal_gives_the_savings_back()
    {
        var money = new MoneyService(new AgentOptions { DataDirectory = _dir }, new Clock(DateTimeOffset.UtcNow));
        money.Change("kid", 800, "earned", "Washed the car");
        var goal = money.AddGoal("kid", "Bike", "🚲", 10000);
        money.MoveToGoal(goal.Id, 600);
        Assert.True(money.RemoveGoal(goal.Id));
        Assert.Equal(800, money.Balance("kid"));
        Assert.Empty(money.Goals("kid"));
    }

    [Theory]
    [InlineData(250, "£2.50")]
    [InlineData(50, "50p")]
    [InlineData(-1205, "-£12.05")]
    [InlineData(0, "£0.00")]
    public void Money_reads_like_money(int pence, string text) => Assert.Equal(text, MoneyService.Pounds(pence));
}

public sealed class MoneyApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Grown_ups_approve_money_in_and_out_and_children_save_for_goals()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var adminId = status.GetProperty("members").EnumerateArray().First(m => m.GetProperty("isAdmin").GetBoolean()).GetProperty("grevId").GetString()!;
        var kid = await (await client.PostAsJsonAsync("/api/members", new { name = "Ava", colour = "#FF8800", adminGrevId = adminId, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        var kidId = kid.GetProperty("grevId").GetString()!;

        var refused = await client.PostAsJsonAsync($"/api/money/{kidId}/change", new { amount = 500, kind = "gift", adminGrevId = adminId, adminPin = "0000" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        (await client.PostAsJsonAsync($"/api/money/{kidId}/change", new { amount = 500, kind = "gift", note = "Tooth fairy", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();

        var goal = await (await client.PostAsJsonAsync("/api/money/goals", new { memberId = kidId, title = "Slime kit", emoji = "🧪", target = 400 })).Content.ReadFromJsonAsync<JsonElement>();
        var goalId = goal.GetProperty("id").GetString()!;
        (await client.PostAsJsonAsync($"/api/money/goals/{goalId}/move", new { amount = 400 })).EnsureSuccessStatusCode();

        var all = await client.GetFromJsonAsync<JsonElement>("/api/money");
        var account = all.GetProperty("accounts").EnumerateArray().Single(a => a.GetProperty("memberId").GetString() == kidId);
        Assert.Equal(100, account.GetProperty("balance").GetInt32());
        Assert.Equal(400, account.GetProperty("savedInGoals").GetInt32());
        Assert.Equal(400, all.GetProperty("goals").EnumerateArray().Single().GetProperty("saved").GetInt32());

        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync($"/api/money/goals/{goalId}/reached", new { })).StatusCode);
        (await client.PostAsJsonAsync($"/api/money/goals/{goalId}/reached", new { adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        var history = await client.GetFromJsonAsync<JsonElement>($"/api/money/{kidId}/history");
        Assert.Equal("Bought Slime kit", history[0].GetProperty("note").GetString());
    }
}

public sealed class PollTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "grevos-polls-" + Guid.NewGuid().ToString("N"));
    public void Dispose() { try { Directory.Delete(_dir, true); } catch (IOException) { } }

    [Fact]
    public void Everyone_gets_one_vote_they_can_change_or_take_back()
    {
        var polls = new PollService(new AgentOptions { DataDirectory = _dir });
        var poll = polls.Add("What's for tea?", "🍽️", ["Pizza", "Tacos", "Fish fingers"], "mum");
        polls.Vote(poll.Id, "mum", 0);
        polls.Vote(poll.Id, "ava", 1);
        polls.Vote(poll.Id, "leo", 1);
        Assert.Equal([1], polls.Get(poll.Id)!.Leading);

        polls.Vote(poll.Id, "leo", 0); // changed his mind
        Assert.Equal([0], polls.Get(poll.Id)!.Leading);
        Assert.Equal(3, polls.Get(poll.Id)!.Votes.Count);

        polls.Vote(poll.Id, "leo", 0); // tapping it again takes the vote back
        Assert.Equal(2, polls.Get(poll.Id)!.Votes.Count);
        Assert.Equal([0, 1], polls.Get(poll.Id)!.Leading); // a tie

        Assert.NotNull(polls.Vote(poll.Id, "ava", 5).Error);
        polls.Close(poll.Id);
        Assert.Equal("That vote has finished.", polls.Vote(poll.Id, "leo", 2).Error);
    }
}
