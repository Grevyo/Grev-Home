using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class AppearancePhotoTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Immich = "http://immich.test:2283";
    private const string Photo = "1f0e8c2a-5d4b-4a8e-9a77-0c2b1d3e4f50";
    private HttpClient Client => agent.Client;
    private string adminId = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
        agent.Feeds.Responses[$"{Immich}/api/albums"] = (HttpStatusCode.OK, """[{"id":"6d5e4c3b-2a19-4f8e-8d7c-6b5a49382716","albumName":"Fridge door","assetCount":2}]""");
        agent.Feeds.Responses[$"{Immich}/api/albums/6d5e4c3b-2a19-4f8e-8d7c-6b5a49382716"] = (HttpStatusCode.OK,
            $$"""{"assets":[{"id":"{{Photo}}","type":"IMAGE"},{"id":"2a1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d","type":"VIDEO"}]}""");
        agent.Feeds.Responses[$"{Immich}/api/assets/{Photo}/thumbnail?size=preview"] = (HttpStatusCode.OK, "jpeg-bytes");
        agent.Feeds.ContentTypes[$"{Immich}/api/assets/{Photo}/thumbnail?size=preview"] = "image/jpeg";
    }

    public Task DisposeAsync() => Task.CompletedTask;

    [Fact]
    public async Task Appearance_is_saved_checked_and_part_of_the_status()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        Assert.Equal("dark", status.GetProperty("appearance").GetProperty("theme").GetString());
        var saved = await Client.PutAsJsonAsync("/api/settings/appearance", new { theme = "light", textSize = "xlarge", reduceMotion = true, accent = "#FF9F1C", nightStart = "21:30", nightEnd = "07:00", photoFrame = false });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        Assert.Equal("xlarge", status.GetProperty("appearance").GetProperty("textSize").GetString());
        var bad = await Client.PutAsJsonAsync("/api/settings/appearance", new { theme = "neon", textSize = "normal", accent = "#FF9F1C", nightStart = "21:30", nightEnd = "07:00" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        bad = await Client.PutAsJsonAsync("/api/settings/appearance", new { theme = "dark", textSize = "normal", accent = "#FF9F1C", nightStart = "25:00", nightEnd = "07:00" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Fact]
    public async Task Photos_come_from_an_Immich_album_with_the_key()
    {
        var test = await (await Client.PostAsJsonAsync("/api/photos/test", new { url = Immich, key = "immich-key" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(test.GetProperty("ok").GetBoolean());
        Assert.Equal("Fridge door", test.GetProperty("albums")[0].GetProperty("name").GetString());

        Assert.Equal(HttpStatusCode.Forbidden, (await Client.PutAsJsonAsync("/api/photos/settings", new { url = Immich, key = "immich-key" })).StatusCode);
        var saved = await Client.PutAsJsonAsync("/api/photos/settings", new { url = Immich, key = "immich-key", album = "6d5e4c3b-2a19-4f8e-8d7c-6b5a49382716", adminGrevId = adminId, adminPin = "1234" });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.DoesNotContain("immich-key", await Client.GetStringAsync("/api/photos/settings"));

        var list = await Client.GetFromJsonAsync<JsonElement>("/api/photos");
        Assert.Equal([Photo], list.GetProperty("ids").EnumerateArray().Select(i => i.GetString()).ToArray());
        var image = await Client.GetAsync($"/api/photos/{Photo}");
        Assert.Equal("jpeg-bytes", await image.Content.ReadAsStringAsync());
        Assert.Contains(agent.Feeds.Seen, s => s.Url.EndsWith("thumbnail?size=preview"));
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/photos/not-a-guid")).StatusCode);
    }
}

public sealed class HomeLayoutTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private HttpClient Client => agent.Client;
    private string adminId = "";

    public async Task InitializeAsync()
    {
        var status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        adminId = status.GetProperty("members")[0].GetProperty("grevId").GetString()!;
    }

    public Task DisposeAsync() => Task.CompletedTask;

    [Fact]
    public async Task Members_get_the_family_layout_until_they_make_their_own()
    {
        (await Client.PutAsJsonAsync("/api/home/layout/family", new { order = new[] { "weather", "clock" }, hidden = new[] { "videos" } })).EnsureSuccessStatusCode();
        var mine = await Client.GetFromJsonAsync<JsonElement>($"/api/home/layout/{adminId}");
        Assert.False(mine.GetProperty("personal").GetBoolean());
        Assert.Equal("weather", mine.GetProperty("layout").GetProperty("order")[0].GetString());

        (await Client.PutAsJsonAsync($"/api/home/layout/{adminId}", new { order = new[] { "app:netflix", "clock" }, hidden = Array.Empty<string>() })).EnsureSuccessStatusCode();
        mine = await Client.GetFromJsonAsync<JsonElement>($"/api/home/layout/{adminId}");
        Assert.True(mine.GetProperty("personal").GetBoolean());
        Assert.Equal("app:netflix", mine.GetProperty("layout").GetProperty("order")[0].GetString());

        await Client.DeleteAsync($"/api/home/layout/{adminId}");
        mine = await Client.GetFromJsonAsync<JsonElement>($"/api/home/layout/{adminId}");
        Assert.False(mine.GetProperty("personal").GetBoolean());

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/home/layout/family", new { order = new[] { "<script>" }, hidden = Array.Empty<string>() })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/home/layout/nobody")).StatusCode);
    }
}
