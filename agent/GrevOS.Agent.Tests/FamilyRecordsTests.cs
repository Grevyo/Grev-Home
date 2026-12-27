using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Family;

namespace GrevOS.Agent.Tests;

public sealed class FamilyRecordsTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string adminId = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            var setup = await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" });
            setup.EnsureSuccessStatusCode();
        }
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<JsonElement> Post(string path, object body, string? unlock = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
        if (unlock is not null) request.Headers.Add("X-GrevOS-Unlock", unlock);
        var response = await Client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonDocument.Parse(text).RootElement;
    }

    [Theory]
    [InlineData("24", "1 tablet", "23")]
    [InlineData("24 tablets", "2 tablets", "22 tablets")]
    [InlineData("24", "", "23")]
    [InlineData("1", "2 tablets", "1")] // not enough to count
    [InlineData("1 bottle", "5ml", "1 bottle")]
    [InlineData("100", "5ml", "100")]
    public async Task Doses_are_reminded_of_without_saying_what_and_counted(string stock, string dose, string after)
    {
        var unlock = (await Post("/api/records/unlock", new { adminGrevId = adminId, adminPin = "1234" })).GetProperty("token").GetString();
        var added = await Post("/api/records/medication", new { title = "Secretol", memberId = adminId, extra = new { dose, stock, remind = "20:00, 08:00,08:00" } }, unlock);
        var id = added.GetProperty("id").GetString();
        Assert.Equal("08:00,20:00", added.GetProperty("extra").GetProperty("remind").GetString());

        async Task<string?> Left()
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/records/medication");
            request.Headers.Add("X-GrevOS-Unlock", unlock);
            var all = await (await Client.SendAsync(request)).Content.ReadFromJsonAsync<JsonElement>();
            return all.GetProperty("records").EnumerateArray().Select(r => r.GetProperty("record")).First(r => r.GetProperty("id").GetString() == id).GetProperty("extra").GetProperty("stock").GetString();
        }

        var text = await Client.GetStringAsync("/api/medicines/doses");
        Assert.DoesNotContain("Secretol", text);
        Assert.Equal(["08:00", "20:00"], JsonDocument.Parse(text).RootElement.EnumerateArray().Where(d => d.GetProperty("id").GetString() == id).Select(d => d.GetProperty("time").GetString()!).ToArray());

        for (var i = 0; i < 2; i++) await Post($"/api/medicines/{id}/taken", new { time = "08:00" }); // twice is still once
        Assert.Equal(after, await Left());
        Assert.True(JsonDocument.Parse(await Client.GetStringAsync("/api/medicines/doses")).RootElement.EnumerateArray().First(d => d.GetProperty("id").GetString() == id).GetProperty("taken").GetBoolean());
        await Post($"/api/medicines/{id}/taken", new { time = "08:00", taken = false });
        Assert.Equal(stock, await Left());

        Assert.Equal(HttpStatusCode.NotFound, (await Client.PostAsJsonAsync($"/api/medicines/{id}/taken", new { time = "09:00" })).StatusCode);
        using var bad = new HttpRequestMessage(HttpMethod.Post, "/api/records/medication") { Content = JsonContent.Create(new { title = "x", extra = new { remind = "8am" } }) };
        bad.Headers.Add("X-GrevOS-Unlock", unlock);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.SendAsync(bad)).StatusCode);
    }

    [Fact]
    public async Task Notes_are_pinned_first_and_unknown_fields_are_refused()
    {
        await Post("/api/records/note", new { title = "Dentist moved to 3pm" });
        await Post("/api/records/note", new { title = "Feed the cat!", pinned = true, extra = new { colour = "#F7D046" } });
        var list = await Client.GetFromJsonAsync<JsonElement>("/api/records/note");
        Assert.Equal("Feed the cat!", list.GetProperty("records")[0].GetProperty("record").GetProperty("title").GetString());

        var bad = await Client.PostAsJsonAsync("/api/records/note", new { title = "x", extra = new { phone = "123" } });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/records/secrets")).StatusCode);
    }

    [Fact]
    public void Birthdays_come_round_every_year()
    {
        var today = new DateOnly(2026, 12, 3);
        Assert.Equal(new DateOnly(2027, 3, 14), RecordsService.NextOccurrence(new DateOnly(2015, 3, 14), "yearly", today));
        Assert.Equal(new DateOnly(2026, 12, 25), RecordsService.NextOccurrence(new DateOnly(2010, 12, 25), "yearly", today));
        Assert.Equal(new DateOnly(2026, 12, 3), RecordsService.NextOccurrence(new DateOnly(2026, 1, 3), "monthly", today));
    }

    [Fact]
    public async Task Bills_stay_locked_until_an_admin_unlocks_them()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.GetAsync("/api/records/bill")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/records/unlock", new { adminGrevId = adminId, adminPin = "0000" })).StatusCode);

        var unlock = await Post("/api/records/unlock", new { adminGrevId = adminId, adminPin = "1234" });
        var token = unlock.GetProperty("token").GetString()!;
        var bill = await Post("/api/records/bill", new { title = "Council tax", amount = 182.5, date = "2026-12-01", repeat = "monthly" }, token);

        using var get = new HttpRequestMessage(HttpMethod.Get, "/api/records/bill");
        get.Headers.Add("X-GrevOS-Unlock", token);
        var list = await (await Client.SendAsync(get)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Single(list.GetProperty("records").EnumerateArray());

        // Paid: moves on to next month.
        var paid = await Post($"/api/records/item/{bill.GetProperty("id").GetString()}/done", new { }, token);
        Assert.Equal("2027-01-01", paid.GetProperty("date").GetString());

        // Not visible without the token, even in "coming up".
        var coming = await Client.GetFromJsonAsync<JsonElement>("/api/coming-up?days=60");
        Assert.DoesNotContain(coming.EnumerateArray(), x => x.GetProperty("record").GetProperty("kind").GetString() == "bill");

        await Post("/api/records/lock", new { }, token);
        using var again = new HttpRequestMessage(HttpMethod.Get, "/api/records/bill");
        again.Headers.Add("X-GrevOS-Unlock", token);
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.SendAsync(again)).StatusCode);
    }

    [Fact]
    public async Task Plants_watered_today_are_due_again_after_their_interval()
    {
        var today = DateOnly.FromDateTime(DateTime.Now);
        var plant = await Post("/api/records/plant", new { title = "Basil", date = RecordsService.Day(today.AddDays(-5)), extra = new { everyDays = "3" } });
        var coming = await Client.GetFromJsonAsync<JsonElement>("/api/coming-up");
        Assert.Contains(coming.EnumerateArray(), x => x.GetProperty("record").GetProperty("title").GetString() == "Basil" && x.GetProperty("days").GetInt32() == -2);

        var watered = await Post($"/api/records/item/{plant.GetProperty("id").GetString()}/done", new { });
        Assert.Equal(RecordsService.Day(today), watered.GetProperty("date").GetString());
    }

    [Fact]
    public async Task Chore_points_buy_rewards_with_a_grown_up_approving()
    {
        var kid = await Post("/api/members", new { name = "Kid", colour = "#FF5C7A", pin = (string?)null, isAdmin = false, adminGrevId = adminId, adminPin = "1234" });
        var kidId = kid.GetProperty("grevId").GetString()!;
        var chore = await Post("/api/chores", new { title = "Tidy room", memberId = kidId, points = 5, repeat = "daily" });
        await Post($"/api/chores/{chore.GetProperty("id").GetString()}/toggle", new { memberId = kidId });

        var reward = await Post("/api/records/reward", new { title = "Pick the film", amount = 4, extra = new { emoji = "🎬" } });
        var rewardId = reward.GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync($"/api/rewards/{rewardId}/redeem", new { memberId = kidId })).StatusCode);

        var redeemed = await Post($"/api/rewards/{rewardId}/redeem", new { memberId = kidId, adminGrevId = adminId, adminPin = "1234" });
        var broke = await Client.PostAsJsonAsync($"/api/rewards/{rewardId}/redeem", new { memberId = kidId, adminGrevId = adminId, adminPin = "1234" });
        Assert.Equal(HttpStatusCode.BadRequest, broke.StatusCode);
        Assert.Contains("You have 1", await broke.Content.ReadAsStringAsync());

        // It's owed until it's given, and stacks up with the same one earned from a chore. It comes from whoever was chosen.
        var treat = await Post("/api/chores", new { title = "Wash the car", memberId = kidId, points = 0, treat = "🎬 pick the film", repeat = "daily" });
        await Post($"/api/chores/{treat.GetProperty("id").GetString()}/toggle", new { memberId = kidId });
        (await Client.PutAsJsonAsync("/api/rewards/from", new { memberId = kidId, reward = "🎬 Pick the film", fromId = adminId })).EnsureSuccessStatusCode();
        async Task<JsonElement[]> Owed() => [.. (await Client.GetFromJsonAsync<JsonElement>("/api/rewards/owed")).EnumerateArray()];
        Assert.Equal((2, adminId), (Assert.Single(await Owed()).GetProperty("count").GetInt32(), (await Owed())[0].GetProperty("fromId").GetString()));
        await Post("/api/rewards/given", new { memberId = kidId, reward = "🎬 Pick the film" });
        Assert.Equal(1, Assert.Single(await Owed()).GetProperty("count").GetInt32());
        await Post("/api/rewards/given", new { memberId = kidId, reward = "🎬 Pick the film" });
        Assert.Empty(await Owed());

        var rewards = await Client.GetFromJsonAsync<JsonElement>("/api/records/reward");
        var balance = rewards.GetProperty("balances").EnumerateArray().First(b => b.GetProperty("memberId").GetString() == kidId);
        Assert.Equal(1, balance.GetProperty("balance").GetInt32());

        await Post($"/api/rewards/redemptions/{redeemed.GetProperty("id").GetString()}/undo", new { adminGrevId = adminId, adminPin = "1234" });
        rewards = await Client.GetFromJsonAsync<JsonElement>("/api/records/reward");
        Assert.Equal(5, rewards.GetProperty("balances").EnumerateArray().First(b => b.GetProperty("memberId").GetString() == kidId).GetProperty("balance").GetInt32());
    }
}
