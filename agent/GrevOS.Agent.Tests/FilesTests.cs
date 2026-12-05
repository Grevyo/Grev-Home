using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class FilesTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string adminId = "";
    private string unlock = "";
    private string FamilyDir => Path.Combine(agent.Root, "data", "files");

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        var r = await Client.PostAsJsonAsync("/api/records/unlock", new { adminGrevId = adminId, adminPin = "1234" });
        unlock = (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private HttpRequestMessage Req(HttpMethod method, string path, object? body = null, bool unlocked = true)
    {
        var m = new HttpRequestMessage(method, path);
        if (unlocked) m.Headers.Add("X-GrevOS-Unlock", unlock);
        if (body is not null) m.Content = JsonContent.Create(body);
        return m;
    }

    [Fact]
    public async Task Files_need_an_admin_and_start_with_the_standard_folders()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.SendAsync(Req(HttpMethod.Get, "/api/files/list", unlocked: false))).StatusCode);
        var list = await (await Client.SendAsync(Req(HttpMethod.Get, "/api/files/list"))).Content.ReadFromJsonAsync<JsonElement>();
        var names = list.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToList();
        Assert.Contains("Photos", names);
        Assert.Contains("Videos", names);
        var roots = await (await Client.SendAsync(Req(HttpMethod.Get, "/api/files/roots"))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("family", roots[0].GetProperty("id").GetString());
    }

    [Fact]
    public async Task Paths_cannot_leave_the_family_folder()
    {
        File.WriteAllText(Path.Combine(agent.Root, "data", "secret.txt"), "no");
        foreach (var path in new[] { "../secret.txt", "..%2Fsecret.txt", "Photos/../../secret.txt", "/etc/passwd" })
        {
            var raw = await Client.SendAsync(Req(HttpMethod.Get, $"/api/files/raw?path={path}"));
            Assert.NotEqual(HttpStatusCode.OK, raw.StatusCode);
        }
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/delete", new { path = ".." }))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/delete", new { path = "Photos" }))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/folder", new { path = "", name = "../x" }))).StatusCode);
        Assert.True(File.Exists(Path.Combine(agent.Root, "data", "secret.txt")));
        Assert.True(Directory.Exists(Path.Combine(FamilyDir, "Photos")));
    }

    [Fact]
    public async Task Folders_are_made_renamed_moved_and_deleted()
    {
        Assert.Equal(HttpStatusCode.OK, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/folder", new { path = "Documents", name = "School" }))).StatusCode);
        File.WriteAllText(Path.Combine(FamilyDir, "Documents", "School", "term dates.txt"), "Sept");
        Assert.Equal(HttpStatusCode.OK, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/rename", new { path = "Documents/School", name = "School 2027" }))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/move", new { path = "Documents/School 2027/term dates.txt", to = "Documents" }))).StatusCode);
        Assert.True(File.Exists(Path.Combine(FamilyDir, "Documents", "term dates.txt")));
        var raw = await Client.SendAsync(Req(HttpMethod.Get, "/api/files/raw?path=Documents/term%20dates.txt"));
        Assert.Equal("Sept", await raw.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.OK, (await Client.SendAsync(Req(HttpMethod.Post, "/api/files/delete", new { path = "Documents/School 2027" }))).StatusCode);
        Assert.False(Directory.Exists(Path.Combine(FamilyDir, "Documents", "School 2027")));
    }

    [Fact]
    public async Task A_usb_stick_is_offered_and_its_photos_copy_in_without_overwriting()
    {
        var stick = Path.Combine(agent.SysRoot, "media", "grevhome", "HOLIDAY");
        Directory.CreateDirectory(Path.Combine(stick, "Spain"));
        File.WriteAllText(Path.Combine(stick, "Spain", "beach.jpg"), "jpeg");
        var roots = await (await Client.SendAsync(Req(HttpMethod.Get, "/api/files/roots"))).Content.ReadFromJsonAsync<JsonElement>();
        var usb = roots.EnumerateArray().First(r => r.GetProperty("name").GetString() == "HOLIDAY");
        Assert.True(usb.GetProperty("removable").GetBoolean());
        var id = usb.GetProperty("id").GetString();

        for (var i = 0; i < 2; i++)
        {
            var copy = await Client.SendAsync(Req(HttpMethod.Post, "/api/files/copy", new { root = id, path = "Spain/beach.jpg", to = "Photos" }));
            Assert.Equal(HttpStatusCode.OK, copy.StatusCode);
        }
        Assert.True(File.Exists(Path.Combine(FamilyDir, "Photos", "beach.jpg")));
        Assert.True(File.Exists(Path.Combine(FamilyDir, "Photos", "beach (2).jpg")));

        // The lock screen gets them without an admin, with the token in the address (video elements can't send headers).
        var standby = await Client.GetFromJsonAsync<JsonElement>("/api/media/pictures/all");
        Assert.Contains(standby.GetProperty("items").EnumerateArray(), i => i.GetProperty("id").GetString() == "Photos/beach.jpg");
        using var bare = new HttpClient { BaseAddress = Client.BaseAddress };
        Assert.Equal(HttpStatusCode.Unauthorized, (await bare.GetAsync("/api/media/local?path=Photos/beach.jpg")).StatusCode);
        var media = await bare.GetAsync($"/api/media/local?path=Photos/beach.jpg&t={agent.Token}");
        Assert.Equal("image/jpeg", media.Content.Headers.ContentType?.MediaType);
        // ...but only photos and videos, and the query token works nowhere else.
        Assert.Equal(HttpStatusCode.NotFound, (await bare.GetAsync($"/api/media/local?path=Documents/term%20dates.txt&t={agent.Token}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await bare.GetAsync($"/api/status?t={agent.Token}")).StatusCode);

        // A screen-sized copy is made once and kept: a kept one is sent without making it again.
        var full = Path.Combine(FamilyDir, "Photos", "beach.jpg");
        var info = new FileInfo(full);
        var key = $"local:{Path.GetFullPath(full)}:{info.Length}:{info.LastWriteTimeUtc.Ticks}";
        var kept = Path.Combine(agent.Root, "data", "cache", "photo",
            Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(key)))[..32] + ".jpg");
        Directory.CreateDirectory(Path.GetDirectoryName(kept)!);
        await File.WriteAllTextAsync(kept, "kept copy");
        var small = await bare.GetAsync($"/api/media/local?path=Photos/beach.jpg&size=screen&t={agent.Token}");
        Assert.Equal("kept copy", await small.Content.ReadAsStringAsync());
        Assert.Equal("image/jpeg", small.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public void The_kept_copies_never_pass_their_limit_and_the_least_used_go_first()
    {
        var cache = Path.Combine(agent.Root, "trim-test");
        Directory.CreateDirectory(Path.Combine(cache, "video"));
        for (var i = 0; i < 5; i++)
        {
            var file = Path.Combine(cache, "video", $"{i}.mp4");
            File.WriteAllBytes(file, new byte[100]);
            File.SetLastWriteTimeUtc(file, DateTime.UtcNow.AddMinutes(i)); // 4 was used most recently
        }
        GrevOS.Agent.Photos.CompatibleVideo.Trim(cache, 250);
        Assert.Equal(["3.mp4", "4.mp4"], Directory.GetFiles(Path.Combine(cache, "video")).Select(f => Path.GetFileName(f) ?? "").Order().ToArray());
    }

    [Fact]
    public async Task An_album_or_one_photo_can_be_chosen()
    {
        Directory.CreateDirectory(Path.Combine(FamilyDir, "Photos", "Zoo"));
        foreach (var name in new[] { "lion.jpg", "lion.mov", "bear.jpg" }) File.WriteAllText(Path.Combine(FamilyDir, "Photos", "Zoo", name), "jpeg");
        async Task<string[]> Chosen(object choice)
        {
            var id = (await (await Client.PostAsJsonAsync("/api/media/pictures", choice)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
            return [.. (await Client.GetFromJsonAsync<JsonElement>($"/api/media/pictures/{id}")).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetString()!).Order()];
        }
        Assert.Equal(["Photos/Zoo/bear.jpg", "Photos/Zoo/lion.jpg"], await Chosen(new { from = "local", album = "Photos/Zoo" }));
        Assert.Equal(["Photos/Zoo/lion.jpg"], await Chosen(new { from = "local", album = "Photos/Zoo", photo = "Photos/Zoo/lion.jpg" }));
        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PostAsJsonAsync("/api/media/pictures", new { from = "server", root = "server:/media", album = "Trip" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/media/pictures/nothing")).StatusCode);

        // The lock screen's look.
        (await Client.PutAsJsonAsync("/api/lock-screen", new { scene = "sea" })).EnsureSuccessStatusCode();
        Assert.Equal("{\"scene\":\"sea\"}", await Client.GetStringAsync("/api/lock-screen"));
        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/lock-screen", new { scene = "<b>" })).StatusCode);
    }
}
