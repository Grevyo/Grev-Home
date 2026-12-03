using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

/// <summary>Account settings (name, PIN or password, auto-lock), and private things staying private.</summary>
public sealed class AccountTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private async Task<string> AddMember(string name, string? pin = null)
    {
        var status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
        {
            (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
            status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        }
        var admin = status.GetProperty("members")[0].GetProperty("grevId").GetString();
        var added = await agent.Client.PostAsJsonAsync("/api/members", new { name, colour = "#FF8800", pin, adminGrevId = admin, adminPin = "1234" });
        added.EnsureSuccessStatusCode();
        return (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("grevId").GetString()!;
    }

    private async Task<string> Unlock(string id, string? pin = null)
    {
        var response = await agent.Client.PostAsJsonAsync($"/api/members/{id}/unlock", new { pin });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;
    }

    /// <summary>A request as an unlocked member, or as the Family account without a session.</summary>
    private async Task<(HttpStatusCode Status, string Body)> Send(HttpMethod method, string path, string? session, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (session is not null) request.Headers.Add("X-GrevOS-Member", session);
        if (body is not null) request.Content = JsonContent.Create(body);
        using var response = await agent.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private static string Id(string body) => JsonDocument.Parse(body).RootElement.GetProperty("id").GetString()!;

    [Theory]
    [InlineData("1234", true, "4")]
    [InlineData("123456", true, "6")]
    [InlineData("12345678", true, "8")]
    [InlineData("purple elephant", true, "words")]
    [InlineData("12345", false, null)]
    [InlineData("abc", false, null)]
    public async Task A_pin_is_4_6_or_8_digits_or_words(string pin, bool ok, string? kind)
    {
        var id = await AddMember("Pin");
        var session = await Unlock(id);
        var (status, body) = await Send(HttpMethod.Put, $"/api/members/{id}/pin", session, new { current = (string?)null, pin });
        Assert.Equal(ok ? HttpStatusCode.OK : HttpStatusCode.BadRequest, status);
        if (!ok) return;
        Assert.Equal(kind, JsonDocument.Parse(body).RootElement.GetProperty("pinKind").GetString());
        await Unlock(id, pin);
        // Changing it again needs the current one.
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{id}/pin", session, new { current = "0000", pin = "4321" })).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Put, $"/api/members/{id}/pin", session, new { current = pin, pin = (string?)null })).Status);
    }

    [Fact]
    public async Task Members_change_only_their_own_profile()
    {
        var mine = await AddMember("Old name");
        var other = await AddMember("Other");
        var session = await Unlock(mine);
        var profile = new { name = "New name", colour = "#3EE08F", autoLock = 10 };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{other}/profile", session, profile)).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{mine}/profile", null, profile)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Put, $"/api/members/{mine}/profile", session, profile with { autoLock = 0 })).Status);
        var saved = JsonDocument.Parse((await Send(HttpMethod.Put, $"/api/members/{mine}/profile", session, profile)).Body).RootElement;
        Assert.Equal("New name", saved.GetProperty("name").GetString());
        Assert.Equal(10, saved.GetProperty("autoLock").GetInt32());
        // Locking ends it.
        await Send(HttpMethod.Post, "/api/members/lock", session);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(HttpMethod.Put, $"/api/members/{mine}/profile", session, profile)).Status);
    }

    [Fact]
    public async Task Private_things_show_only_to_their_owner_and_everything_else_to_the_family()
    {
        var mine = await AddMember("Owner");
        var me = await Unlock(mine);
        var someoneElse = await Unlock(await AddMember("Nosy"));
        var day = DateTime.Now.ToString("yyyy-MM-dd");
        var next = DateTime.Now.AddDays(1).ToString("yyyy-MM-dd");

        object Event(string title, bool isPrivate) => new { title, allDay = true, start = day, end = next, @private = isPrivate };
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/calendar/events", null, Event("x", true))).Status);
        var ev = Id((await Send(HttpMethod.Post, "/api/calendar/events", me, Event("Surprise party", true))).Body);
        await Send(HttpMethod.Post, "/api/calendar/events", me, Event("Shared picnic", false));
        var list = Id((await Send(HttpMethod.Post, "/api/lists", me, new { name = "Secret presents", @private = true })).Body);
        var note = Id((await Send(HttpMethod.Post, "/api/records/note", me, new { title = "Secret note", extra = new { @private = "1" } })).Body);

        foreach (var (path, secret) in new[] { ("/api/calendar/events", "Surprise party"), ("/api/lists", "Secret presents"), ("/api/records/note", "Secret note"), ("/api/briefing?tomorrow=false", "Surprise party") })
        {
            Assert.Contains(secret, (await Send(HttpMethod.Get, path, me)).Body);
            Assert.DoesNotContain(secret, (await Send(HttpMethod.Get, path, null)).Body);
            Assert.DoesNotContain(secret, (await Send(HttpMethod.Get, path, someoneElse)).Body);
        }
        Assert.Contains("Shared picnic", (await Send(HttpMethod.Get, "/api/calendar/events", null)).Body);

        foreach (var path in new[] { $"/api/calendar/events/{ev}", $"/api/lists/{list}", $"/api/records/item/{note}" })
            Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Delete, path, someoneElse)).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, $"/api/lists/{list}/items", null)).Status);

        // Asking in words only finds a private list for whoever unlocked, whatever member the request names.
        var ask = new { text = "add perfume to the secret presents list", memberId = mine };
        await Send(HttpMethod.Post, "/api/command", someoneElse, ask);
        Assert.DoesNotContain("Perfume", (await Send(HttpMethod.Get, $"/api/lists/{list}/items", me)).Body);
        foreach (var made in JsonDocument.Parse((await Send(HttpMethod.Get, "/api/lists", null)).Body).RootElement.EnumerateArray()
            .Where(l => l.GetProperty("name").GetString()!.Equals("secret presents", StringComparison.OrdinalIgnoreCase)))
            await Send(HttpMethod.Delete, $"/api/lists/{made.GetProperty("id").GetString()}", null);
        await Send(HttpMethod.Post, "/api/command", me, ask);
        Assert.Contains("Perfume", (await Send(HttpMethod.Get, $"/api/lists/{list}/items", me)).Body);

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, $"/api/lists/{list}/share", me)).Status);
        Assert.Contains("Secret presents", (await Send(HttpMethod.Get, "/api/lists", null)).Body);

        // Removing someone who has private things works.
        var admin = (await agent.Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString();
        (await agent.Client.PostAsJsonAsync($"/api/members/{mine}/remove", new { adminGrevId = admin, adminPin = "1234" })).EnsureSuccessStatusCode();
    }
}
