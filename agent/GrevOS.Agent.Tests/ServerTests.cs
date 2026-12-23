using Microsoft.Extensions.DependencyInjection;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class ServerTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    [Fact]
    public async Task A_ZimaOS_server_shows_its_apps_and_drives_and_stays_signed_in()
    {
        const string zima = "http://zima.test";
        (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        var adminGrevId = (await Client.GetFromJsonAsync<JsonElement>("/api/status")).GetProperty("members")[0].GetProperty("grevId").GetString();
        void Answer(string path, string body, HttpStatusCode status = HttpStatusCode.OK) => agent.Feeds.Responses[zima + path] = (status, body);

        var signIn = new { url = "zima.test", username = "me", password = "secret", adminGrevId, adminPin = "1234" };
        Answer("/v1/users/login", """{"success":10013,"message":"wrong"}""", HttpStatusCode.BadRequest);
        Assert.Contains("not right", await (await Client.PutAsJsonAsync("/api/server", signIn)).Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PutAsJsonAsync("/api/server", new { url = "zima.test", username = "me", password = "secret" })).StatusCode);
        Answer("/v1/users/login", """{"success":200,"data":{"token":{"access_token":"one","refresh_token":"keep","expires_at":1}}}""");
        (await Client.PutAsJsonAsync("/api/server", signIn)).EnsureSuccessStatusCode();

        Answer("/v2/app_management/web/appgrid", """
            {"data":[{"name":"homeassistant","title":{"en_us":"Home Assistant"},"port":"8123","scheme":"http","hostname":"","status":"running"},
                     {"name":"mymind","title":{"custom":"MyMind"},"port":"9555","status":"running"},{"name":"jelly","title":{"en_us":"Jellyfin"},"port":"8096","status":"exited"}]}
            """);
        Answer("/v2/local_storage/storages", """[{"name":"ZimaOS-HD","path":"/media/ZimaOS-HD","type":"SYSTEM","extensions":{"size":1000,"used":400}}]""");
        var server = await Client.GetFromJsonAsync<JsonElement>("/api/server");
        Assert.Equal(["Home Assistant|smarthome|http://zima.test:8123", "Jellyfin||http://zima.test:8096", "MyMind|ai|http://zima.test:9555"],
            server.GetProperty("apps").EnumerateArray().Select(a => $"{a.GetProperty("name")}|{a.GetProperty("use")}|{a.GetProperty("url")}"));

        // Its AI is found whatever port it's on.
        agent.Feeds.Responses["http://zima.test:9555/v1/models"] = (HttpStatusCode.OK, """{"data":[{"id":"m1"}]}""");
        var found = await (await Client.PostAsJsonAsync("/api/ai/find", new { address = "zima.test" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("MyMind", Assert.Single(found.EnumerateArray()).GetProperty("app").GetString());

        // The drives are in Files, for admins.
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.GetAsync("/api/files/roots")).StatusCode);
        var unlock = await (await Client.PostAsJsonAsync("/api/records/unlock", new { adminGrevId, adminPin = "1234" })).Content.ReadFromJsonAsync<JsonElement>();
        async Task<HttpResponseMessage> Files(HttpMethod method, string path, object? body = null)
        {
            var request = new HttpRequestMessage(method, "/api/files/" + path) { Content = body is null ? null : JsonContent.Create(body) };
            request.Headers.Add("X-GrevOS-Unlock", unlock.GetProperty("token").GetString());
            return await Client.SendAsync(request);
        }
        var drive = (await (await Files(HttpMethod.Get, "roots")).Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().Last();
        Assert.Equal(("server:/media/ZimaOS-HD", 600), (drive.GetProperty("id").GetString(), drive.GetProperty("freeBytes").GetInt32()));
        Answer("/v2_1/files/file?path=%2Fmedia%2FZimaOS-HD&index=1&size=10000&sort=name&direction=asc", """{"content":[{"name":"notes.txt","size":5,"is_dir":false,"modified":"2031-03-05T10:00:00Z"},{"name":"Trip","is_dir":true,"modified":1930000000}],"total":2}""");
        Answer("/v2_1/files/file?path=%2Fmedia%2FZimaOS-HD%2FTrip&index=1&size=10000&sort=name&direction=asc", """{"content":[{"name":"map.txt","size":5,"is_dir":false},{"name":"Empty","is_dir":true}]}""");
        Answer("/v2_1/files/file?path=%2Fmedia%2FZimaOS-HD%2FTrip%2FEmpty&index=1&size=10000&sort=name&direction=asc", """{"content":[]}""");
        var root = Uri.EscapeDataString("server:/media/ZimaOS-HD");
        var list = await (await Files(HttpMethod.Get, $"list?root={root}&path=")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["Trip folder", "notes.txt document"], list.GetProperty("entries").EnumerateArray().Select(e => $"{e.GetProperty("name")} {e.GetProperty("kind")}"));
        Assert.Equal(HttpStatusCode.NotFound, (await Files(HttpMethod.Get, $"list?root={root}&path=..%2F..")).StatusCode);

        // Copying a folder to this screen.
        Answer("/v3/file?token=one&files=%5B\"%2Fmedia%2FZimaOS-HD%2FTrip%2Fmap.txt\"%5D&action=download", "hello");
        var copied = await (await Files(HttpMethod.Post, "copy", new { root = "server:/media/ZimaOS-HD", path = "Trip", to = "Documents" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, copied.GetProperty("copied").GetInt32());
        Assert.Equal("hello", await (await Files(HttpMethod.Get, "raw?path=Documents%2FTrip%2Fmap.txt")).Content.ReadAsStringAsync());

        Assert.Equal(HttpStatusCode.OK, (await Files(HttpMethod.Get, "list?path=Documents%2FTrip%2FEmpty")).StatusCode);

        // A folder of photos can be chosen by an admin, for everyone to see. Nothing else in it can be opened.
        Answer("/v2_1/files/file?path=%2Fmedia%2FZimaOS-HD%2FPics&index=1&size=10000&sort=name&direction=asc", """{"content":[{"name":"cat.jpg","size":5,"is_dir":false},{"name":"plan.txt","size":5,"is_dir":false}]}""");
        Answer("/v3/file?token=one&files=%5B\"%2Fmedia%2FZimaOS-HD%2FPics%2Fcat.jpg\"%5D&action=download", "cat");
        var choose = new HttpRequestMessage(HttpMethod.Post, "/api/media/pictures") { Content = JsonContent.Create(new { from = "server", root = "server:/media/ZimaOS-HD", album = "Pics" }) };
        choose.Headers.Add("X-GrevOS-Unlock", unlock.GetProperty("token").GetString());
        var chosen = (await (await Client.SendAsync(choose)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        // An answer that isn't a list isn't an empty folder: copies kept from it mustn't be deleted.
        var lister = agent.Services.GetRequiredService<GrevOS.Agent.Servers.ZimaService>();
        const string odd = "/v2_1/files/file?path=%2Fmedia%2FZimaOS-HD%2FOdd&index=1&size=10000&sort=name&direction=asc";
        foreach (var (answer, isList) in new[] { ("{}", false), ("<html>", false), ("""{"content":"no"}""", false), ("""{"content":null}""", true), ("""{"data":{"content":[]}}""", true) })
        {
            Answer(odd, answer);
            Assert.Equal(isList, (await lister.ListAsync("server:/media/ZimaOS-HD", "Odd", default)).Entries is not null);
        }
        var pictures = await Client.GetFromJsonAsync<JsonElement>($"/api/media/pictures/{chosen}");
        Assert.Equal($"{chosen}/Pics/cat.jpg", Assert.Single(pictures.GetProperty("items").EnumerateArray()).GetProperty("id").GetString());
        Assert.Equal("cat", await Client.GetStringAsync($"/api/media/pictures/{chosen}/file?path=Pics/cat.jpg"));
        foreach (var other in new[] { "Pics/plan.txt", "Trip/map.txt", "Pics/../Trip/cat.jpg" })
            Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync($"/api/media/pictures/{chosen}/file?path={Uri.EscapeDataString(other)}")).StatusCode);

        // When the token runs out it's renewed, and the new one to renew with is kept. Then ZimaOS signs it out.
        Answer("/v2/app_management/web/appgrid", "", HttpStatusCode.Unauthorized);
        Answer("/v1/users/refresh", """{"success":200,"data":{"access_token":"two","refresh_token":"next"}}""");
        Assert.Contains("Sign in again", (await Client.GetFromJsonAsync<JsonElement>("/api/server")).GetProperty("problem").GetString());
        Assert.Contains(agent.Feeds.Seen, s => s.Url.EndsWith("/refresh", StringComparison.Ordinal) && s.Body.Contains("keep"));
        await Client.GetFromJsonAsync<JsonElement>("/api/server");
        Assert.Contains(agent.Feeds.Seen, s => s.Url.EndsWith("/refresh", StringComparison.Ordinal) && s.Body.Contains("next"));

        (await Client.PostAsJsonAsync("/api/server/remove", new { adminGrevId, adminPin = "1234" })).EnsureSuccessStatusCode();
        Assert.False((await Client.GetFromJsonAsync<JsonElement>("/api/server")).GetProperty("connected").GetBoolean());
    }
}
