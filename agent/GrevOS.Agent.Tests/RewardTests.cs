using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class RewardApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    [Fact]
    public async Task Chore_points_are_spent_on_rewards_a_parent_approves()
    {
        var client = agent.Client;
        var status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await client.PostAsJsonAsync("/api/setup", new { householdName = "The Grevs", memberName = "Mum", colour = "#3A7BD5", pin = "1234" })).EnsureSuccessStatusCode();
            status = await client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var mum = status.GetProperty("members").EnumerateArray().First(m => m.GetProperty("isAdmin").GetBoolean()).GetProperty("grevId").GetString()!;
        async Task<JsonElement> Post(string url, object body)
        {
            var response = await client.PostAsJsonAsync(url, body);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        async Task<int> Balance() => (await client.GetFromJsonAsync<JsonElement>("/api/rewards")).GetProperty("balances").EnumerateArray()
            .Where(b => b.GetProperty("memberId").GetString() == mum).Select(b => b.GetProperty("balance").GetInt32()).FirstOrDefault();

        // Earn 5 points on two days.
        var chore = await Post("/api/chores", new { title = "Hoover the stairs", memberId = mum, points = 5, repeat = "daily" });
        var choreId = chore.GetProperty("id").GetString();
        await Post($"/api/chores/{choreId}/toggle", new { day = "2027-02-01" });
        await Post($"/api/chores/{choreId}/toggle", new { day = "2027-02-02" });
        Assert.Equal(10, await Balance());

        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/rewards", new { title = "Film night pick", cost = 8, adminGrevId = mum, adminPin = "0000" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/rewards", new { title = "Free", cost = 0, adminGrevId = mum, adminPin = "1234" })).StatusCode);
        var film = (await Post("/api/rewards", new { title = "Film night pick", emoji = "🎬", cost = 8, adminGrevId = mum, adminPin = "1234" })).GetProperty("id").GetString();
        var big = (await Post("/api/rewards", new { title = "Day out", cost = 50, adminGrevId = mum, adminPin = "1234" })).GetProperty("id").GetString();

        // A claim needs a grown-up's PIN and enough points.
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync($"/api/rewards/{film}/claim", new { memberId = mum })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/rewards/{big}/claim", new { memberId = mum, adminGrevId = mum, adminPin = "1234" })).StatusCode);
        var claim = await Post($"/api/rewards/{film}/claim", new { memberId = mum, adminGrevId = mum, adminPin = "1234" });
        Assert.Equal("🎬", claim.GetProperty("emoji").GetString());
        Assert.Equal(2, await Balance());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/rewards/{film}/claim", new { memberId = mum, adminGrevId = mum, adminPin = "1234" })).StatusCode);

        // Removing the reward keeps the history; undoing the claim gives the points back.
        await Post($"/api/rewards/{film}/remove", new { adminGrevId = mum, adminPin = "1234" });
        var rewards = await client.GetFromJsonAsync<JsonElement>("/api/rewards");
        Assert.DoesNotContain(rewards.GetProperty("rewards").EnumerateArray(), r => r.GetProperty("id").GetString() == film);
        Assert.Equal("Film night pick", rewards.GetProperty("claims")[0].GetProperty("title").GetString());
        await Post($"/api/rewards/claims/{claim.GetProperty("id").GetString()}/undo", new { adminGrevId = mum, adminPin = "1234" });
        Assert.Equal(10, await Balance());
    }
}
