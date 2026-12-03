using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

// Each test gets its own agent (and database), since linking changes state the others would see.
public sealed class GrevDadLinkTests : IAsyncLifetime
{
    private readonly AgentFixture _agent = new();
    private HttpClient Client => _agent.Client;
    private const string Base = AgentFixture.GrevDadUrl;
    private const string Start = """{"ok":true,"linkId":"6f1c0a52-8d0e-4c43-9a43-0d1d2b6f3a11","deviceCode":"secret-device-code","userCode":"ABCD-2345","verificationUri":"https://grevdad.test/link","verificationUriComplete":"https://grevdad.test/link?code=ABCD-2345","expiresAt":4102444800,"intervalSeconds":3}""";
    private const string Approved = """{"ok":true,"status":"approved","deviceToken":"device-token-1","deviceId":"d1","account":{"username":"grev","displayName":"Grev"}}""";

    public Task InitializeAsync() => _agent.InitializeAsync();
    public Task DisposeAsync() => _agent.DisposeAsync();

    private async Task<string> AdminId()
    {
        await new AgentApiTests(_agent).Setup_creates_household_and_admin_and_cannot_run_twice();
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        return status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    private async Task<string> Link()
    {
        var admin = await AdminId();
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/start"] = (HttpStatusCode.Created, Start);
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/status"] = (HttpStatusCode.OK, Approved);
        Assert.Equal(HttpStatusCode.OK, (await Client.PostAsJsonAsync("/api/grevdad/link", new { adminGrevId = admin, adminPin = "1234" })).StatusCode);
        Assert.True((await Client.GetFromJsonAsync<JsonElement>("/api/grevdad")).GetProperty("linked").GetBoolean());
        return admin;
    }

    [Fact]
    public async Task Linking_needs_an_admin_and_waits_for_approval_on_grev_dad()
    {
        var admin = await AdminId();
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/start"] = (HttpStatusCode.Created, Start);
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/status"] = (HttpStatusCode.OK, """{"ok":true,"status":"pending","expiresAt":4102444800}""");

        var refused = await Client.PostAsJsonAsync("/api/grevdad/link", new { adminGrevId = admin, adminPin = "0000" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);

        var info = await (await Client.PostAsJsonAsync("/api/grevdad/link", new { adminGrevId = admin, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(info.GetProperty("linked").GetBoolean());
        Assert.Equal("ABCD-2345", info.GetProperty("pending").GetProperty("userCode").GetString());
        Assert.DoesNotContain("secret-device-code", info.ToString());
        var start = _agent.Feeds.Seen.Last(r => r.Url.EndsWith("/link/start", StringComparison.Ordinal));
        Assert.Contains("\"household\":\"The Grevs\"", start.Body);
        Assert.Contains("The Grevs screen", start.Body);

        info = await Client.GetFromJsonAsync<JsonElement>("/api/grevdad");
        Assert.Equal("ABCD-2345", info.GetProperty("pending").GetProperty("userCode").GetString());
        Assert.Contains("secret-device-code", _agent.Feeds.Seen.Last(r => r.Url.EndsWith("/link/status", StringComparison.Ordinal)).Body);

        _agent.Feeds.Responses[$"{Base}/api/grevos/link/status"] = (HttpStatusCode.OK, Approved);
        info = await Client.GetFromJsonAsync<JsonElement>("/api/grevdad");
        Assert.True(info.GetProperty("linked").GetBoolean());
        Assert.Equal("Grev", info.GetProperty("displayName").GetString());
        Assert.Equal(JsonValueKind.Null, info.GetProperty("pending").ValueKind);
        Assert.DoesNotContain("device-token-1", info.ToString());
    }

    [Fact]
    public async Task A_refused_code_is_reported()
    {
        var admin = await AdminId();
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/start"] = (HttpStatusCode.Created, Start);
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/status"] = (HttpStatusCode.OK, """{"ok":true,"status":"denied"}""");
        await Client.PostAsJsonAsync("/api/grevdad/link", new { adminGrevId = admin, adminPin = "1234" });
        var info = await Client.GetFromJsonAsync<JsonElement>("/api/grevdad");
        Assert.False(info.GetProperty("linked").GetBoolean());
        Assert.Equal(JsonValueKind.Null, info.GetProperty("pending").ValueKind);
        Assert.Contains("refused", info.GetProperty("message").GetString());
    }

    [Fact]
    public async Task Videos_sent_from_grev_dad_arrive_and_are_confirmed()
    {
        await Link();
        _agent.Feeds.Responses[$"{Base}/api/grevos/device"] = (HttpStatusCode.OK, """{"ok":true,"account":{"username":"grev","displayName":"Grev G"}}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox"] = (HttpStatusCode.OK,
            """{"ok":true,"items":[{"id":"11111111-1111-4111-8111-111111111111","kind":"video","sentAt":1,"link":"https://youtu.be/aaaaaaaaaaa","from":"Grev"},{"id":"22222222-2222-4222-8222-222222222222","kind":"video","link":"not a link"}]}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox/ack"] = (HttpStatusCode.OK, """{"ok":true}""");

        var sync = await (await Client.PostAsJsonAsync("/api/grevdad/sync", new { })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, sync.GetProperty("added").GetInt32());
        Assert.Equal("Grev G", sync.GetProperty("info").GetProperty("displayName").GetString());
        Assert.NotEqual(JsonValueKind.Null, sync.GetProperty("info").GetProperty("lastSync").ValueKind);

        var videos = await Client.GetFromJsonAsync<JsonElement>("/api/videos");
        Assert.Contains(videos.EnumerateArray(), v => v.GetProperty("youtubeId").GetString() == "aaaaaaaaaaa");

        var hello = _agent.Feeds.Seen.Last(r => r.Url == $"{Base}/api/grevos/device");
        Assert.Equal("Bearer device-token-1", hello.Auth);
        Assert.False(string.IsNullOrEmpty(hello.Version));
        var ack = _agent.Feeds.Seen.Last(r => r.Url.EndsWith("/inbox/ack", StringComparison.Ordinal));
        Assert.Contains("11111111-1111-4111-8111-111111111111", ack.Body);
        Assert.Contains("22222222-2222-4222-8222-222222222222", ack.Body); // unusable items are confirmed too, so they aren't resent
    }

    [Fact]
    public async Task Shared_lists_go_to_grev_dad_and_come_back_with_changes_from_phones()
    {
        await Link();
        var list = (await Client.GetFromJsonAsync<JsonElement>("/api/lists"))[0].GetProperty("id").GetString();
        var milk = (await (await Client.PostAsJsonAsync($"/api/lists/{list}/items", new { text = "Milk" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        _agent.Feeds.Responses[$"{Base}/api/grevos/device"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/lists"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox/ack"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new
        {
            items = new object[]
            {
                new { id = "1", kind = "list", list, item = milk, done = true },
                new { id = "2", kind = "list", list, text = "Bread" },
                new { id = "3", kind = "list", list = "gone", text = "Nothing" },
            },
        }));
        // The second time nothing is new, so nothing is sent or done twice.
        for (var i = 0; i < 2; i++) await Client.PostAsJsonAsync("/api/grevdad/sync", new { });

        var sent = Assert.Single(_agent.Feeds.Seen, r => r.Url.EndsWith("/device/lists", StringComparison.Ordinal));
        Assert.Equal("Bearer device-token-1", sent.Auth);
        var items = JsonDocument.Parse(sent.Body).RootElement.GetProperty("lists")[0].GetProperty("items").EnumerateArray()
            .Select(i => (i.GetProperty("text").GetString(), i.GetProperty("done").GetBoolean()));
        Assert.Equal([("Bread", false), ("Milk", true)], items);
    }

    [Fact]
    public async Task A_change_grev_dad_sends_again_does_not_undo_what_was_done_here_since()
    {
        await Link();
        var list = (await Client.GetFromJsonAsync<JsonElement>("/api/lists"))[0].GetProperty("id").GetString();
        _agent.Feeds.Responses[$"{Base}/api/grevos/device"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/lists"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new { items = new[] { new { id = "1", kind = "list", list, text = "Bread" } } }));
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox/ack"] = (HttpStatusCode.InternalServerError, "");
        await Client.PostAsJsonAsync("/api/grevdad/sync", new { });
        var bread = (await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{list}/items"))[0].GetProperty("id").GetString();
        await Client.PostAsJsonAsync($"/api/lists/{list}/items/{bread}/toggle", new { });

        await Client.PostAsJsonAsync("/api/grevdad/sync", new { });
        Assert.True((await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{list}/items"))[0].GetProperty("done").GetBoolean());
    }

    [Fact]
    public async Task Each_person_links_their_own_account_as_themselves()
    {
        var admin = await Link();
        var path = $"/api/members/{admin}/grevdad";
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.GetAsync(path)).StatusCode);
        var session = (await (await Client.PostAsJsonAsync($"/api/members/{admin}/unlock", new { pin = "1234" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString();
        async Task<JsonElement> Send(HttpMethod method, string end, object? body = null)
        {
            using var request = new HttpRequestMessage(method, path + end) { Content = body is null ? null : JsonContent.Create(body) };
            request.Headers.Add("X-GrevOS-Member", session);
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }

        Assert.False((await Send(HttpMethod.Get, "")).GetProperty("linked").GetBoolean());
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/status"] = (HttpStatusCode.OK, Approved.Replace("device-token-1", "device-token-2").Replace("\"grev\"", "\"sam\""));
        await Send(HttpMethod.Post, "/link", new { adminGrevId = admin, adminPin = "1234" });
        Assert.Equal("sam", (await Send(HttpMethod.Get, "")).GetProperty("username").GetString());
        Assert.Equal("grev", (await Client.GetFromJsonAsync<JsonElement>("/api/grevdad")).GetProperty("username").GetString());

        // What comes from their phone is theirs.
        var list = (await Client.GetFromJsonAsync<JsonElement>("/api/lists"))[0].GetProperty("id").GetString();
        _agent.Feeds.Responses[$"{Base}/api/grevos/device"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/lists"] = (HttpStatusCode.OK, """{"ok":true}""");
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/inbox"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new { items = new[] { new { id = "1", kind = "list", list, text = "Bread" } } }));
        await Send(HttpMethod.Post, "/sync", new { });
        Assert.Equal("Bearer device-token-2", _agent.Feeds.Seen.Last(r => r.Url.EndsWith("/device/lists", StringComparison.Ordinal)).Auth);
        Assert.Equal(admin, (await Client.GetFromJsonAsync<JsonElement>($"/api/lists/{list}/items"))[0].GetProperty("addedBy").GetString());

        Assert.False((await Send(HttpMethod.Post, "/remove", new { })).GetProperty("linked").GetBoolean());
        Assert.True((await Client.GetFromJsonAsync<JsonElement>("/api/grevdad")).GetProperty("linked").GetBoolean());
    }

    [Fact]
    public async Task Removing_needs_an_admin_and_tells_grev_dad()
    {
        var admin = await Link();
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/grevdad/remove", new { adminGrevId = admin, adminPin = "9999" })).StatusCode);
        _agent.Feeds.Responses[$"{Base}/api/grevos/device/unlink"] = (HttpStatusCode.OK, """{"ok":true}""");
        var info = await (await Client.PostAsJsonAsync("/api/grevdad/remove", new { adminGrevId = admin, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(info.GetProperty("linked").GetBoolean());
        Assert.Equal("Bearer device-token-1", _agent.Feeds.Seen.Last(r => r.Url.EndsWith("/device/unlink", StringComparison.Ordinal)).Auth);
    }

    [Fact]
    public async Task Forgets_the_link_when_grev_dad_no_longer_knows_the_screen()
    {
        await Link();
        _agent.Feeds.Responses[$"{Base}/api/grevos/device"] = (HttpStatusCode.Unauthorized, """{"ok":false}""");
        var sync = await (await Client.PostAsJsonAsync("/api/grevdad/sync", new { })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(sync.GetProperty("info").GetProperty("linked").GetBoolean());
        Assert.Contains("removed", sync.GetProperty("info").GetProperty("message").GetString());
    }

    [Fact]
    public async Task Says_so_when_grev_dad_cannot_be_reached()
    {
        var admin = await AdminId();
        _agent.Feeds.Responses[$"{Base}/api/grevos/link/start"] = (0, "");
        var response = await Client.PostAsJsonAsync("/api/grevdad/link", new { adminGrevId = admin, adminPin = "1234" });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }
}
