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
        var saved = await Client.PutAsJsonAsync("/api/settings/appearance", new { theme = "light", textSize = "xlarge", reduceMotion = true, accent = "#FF9F1C", nightStart = "21:30", nightEnd = "07:00", photoFrame = false, size = 85 });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        status = await Client.GetFromJsonAsync<JsonElement>("/api/status");
        Assert.Equal("xlarge", status.GetProperty("appearance").GetProperty("textSize").GetString());
        Assert.Equal(85, status.GetProperty("appearance").GetProperty("size").GetInt32());
        var tiny = await Client.PutAsJsonAsync("/api/settings/appearance", new { theme = "dark", textSize = "normal", accent = "#FF9F1C", nightStart = "21:30", nightEnd = "07:00", size = 20 });
        Assert.Equal(HttpStatusCode.BadRequest, tiny.StatusCode);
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

        var list = await Client.GetFromJsonAsync<JsonElement>("/api/media/pictures/all");
        Assert.Equal([Photo], list.GetProperty("items").EnumerateArray().Where(i => i.GetProperty("kind").GetString() == "image" && i.GetProperty("source").GetString() == "immich").Select(i => i.GetProperty("id").GetString()!).ToArray());
        var image = await Client.GetAsync($"/api/photos/{Photo}");
        Assert.Equal("jpeg-bytes", await image.Content.ReadAsStringAsync());
        Assert.Contains(agent.Feeds.Seen, s => s.Url.EndsWith("thumbnail?size=preview"));
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/photos/not-a-guid")).StatusCode);
    }

    [Fact]
    public async Task Newer_Immich_albums_are_searched_for_their_photos()
    {
        const string Album = "7e6f5a4b-3c2d-4e1f-9a8b-7c6d5e4f3a2b";
        (await Client.PutAsJsonAsync("/api/photos/settings", new { url = Immich, key = "immich-key", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        agent.Feeds.Responses[$"{Immich}/api/albums/{Album}"] = (HttpStatusCode.OK, $$"""{"id":"{{Album}}","assetCount":1}""");
        agent.Feeds.Responses[$"{Immich}/api/search/metadata"] = (HttpStatusCode.OK, $$"""{"assets":{"items":[{"id":"{{Photo}}","type":"IMAGE","livePhotoVideoId":"live-video"}],"nextPage":null} }""");
        var chosen = await (await Client.PostAsJsonAsync("/api/media/pictures", new { from = "immich", album = Album })).Content.ReadFromJsonAsync<JsonElement>();
        var list = await Client.GetFromJsonAsync<JsonElement>($"/api/media/pictures/{chosen.GetProperty("id").GetString()}");
        var photo = Assert.Single(list.GetProperty("items").EnumerateArray());
        Assert.Equal((Photo, "live-video"), (photo.GetProperty("id").GetString(), photo.GetProperty("live").GetString()));
        Assert.Contains(agent.Feeds.Seen, s => s.Url.EndsWith("/api/search/metadata") && s.Body.Contains(Album));
    }

    [Fact]
    public async Task On_this_day_groups_photos_from_todays_date_in_past_years()
    {
        (await Client.PutAsJsonAsync("/api/photos/settings", new { url = Immich, key = "immich-key", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        var today = DateTime.Now;
        string On(int yearsBack, int dayShift = 0) => today.AddYears(-yearsBack).AddDays(dayShift).ToString("yyyy-MM-dd") + "T10:15:00.000Z";
        // Immich answers every year's search with these (a test stand-in): only today's date in past years counts.
        agent.Feeds.Responses[$"{Immich}/api/search/metadata"] = (HttpStatusCode.OK, $$"""
            {"assets":{"items":[
              {"id":"11111111-1111-4111-8111-111111111111","type":"IMAGE","fileCreatedAt":"{{On(3)}}","localDateTime":"{{On(3)}}"},
              {"id":"22222222-2222-4222-8222-222222222222","type":"VIDEO","fileCreatedAt":"{{On(5)}}","localDateTime":"{{On(5)}}"},
              {"id":"33333333-3333-4333-8333-333333333333","type":"IMAGE","fileCreatedAt":"{{On(3, 1)}}","localDateTime":"{{On(3, 1)}}"},
              {"id":"44444444-4444-4444-8444-444444444444","type":"IMAGE","fileCreatedAt":"{{On(0)}}","localDateTime":"{{On(0)}}"}
            ] } }
            """);
        var result = await Client.GetFromJsonAsync<JsonElement>("/api/photos/on-this-day");
        Assert.Equal(JsonValueKind.Null, result.GetProperty("error").ValueKind);
        var memories = result.GetProperty("memories").EnumerateArray().ToList();
        Assert.Equal([3, 5], memories.Select(m => m.GetProperty("yearsAgo").GetInt32()));
        Assert.Equal("11111111-1111-4111-8111-111111111111", memories[0].GetProperty("assets")[0].GetProperty("id").GetString());
        Assert.Equal("video", memories[1].GetProperty("assets")[0].GetProperty("type").GetString());
        Assert.Contains(agent.Feeds.Seen, s => s.Url.EndsWith("/api/search/metadata") && s.Body.Contains("takenAfter"));

        // Saving the settings again forgets them.
        agent.Feeds.Responses[$"{Immich}/api/search/metadata"] = (HttpStatusCode.OK, """{"assets":{"items":[]}}""");
        (await Client.PutAsJsonAsync("/api/photos/settings", new { url = Immich, key = "immich-key", adminGrevId = adminId, adminPin = "1234" })).EnsureSuccessStatusCode();
        Assert.Empty((await Client.GetFromJsonAsync<JsonElement>("/api/photos/on-this-day")).GetProperty("memories").EnumerateArray());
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
        (await Client.PutAsJsonAsync("/api/home/layout/family", new { shown = new[] { "weather", "clock" }, sizes = new { clock = "2x1" } })).EnsureSuccessStatusCode();
        Assert.False((await Client.PutAsJsonAsync("/api/home/layout/family", new { shown = new[] { "clock" }, sizes = new { clock = "9x1" } })).IsSuccessStatusCode);
        Assert.False((await Client.PutAsJsonAsync("/api/home/layout/family", new { shown = new[] { "clock" }, looks = new { clock = new { paper = "red;" } } })).IsSuccessStatusCode);
        // A tile can have a name of its own, and several choices at once.
        (await Client.PutAsJsonAsync("/api/home/layout/family", new { shown = new[] { "weather", "clock" }, sizes = new { clock = "2x1" },
            looks = new { agenda = new { title = "What's on, Mum?", who = "GH-0123456789AB,family", emoji = "1f3f4-200d-2620-fe0f" } } })).EnsureSuccessStatusCode();
        Assert.False((await Client.PutAsJsonAsync("/api/home/layout/family", new { shown = new[] { "clock" }, looks = new { clock = new { title = new string('a', 41) } } })).IsSuccessStatusCode);
        var mine = await Client.GetFromJsonAsync<JsonElement>($"/api/home/layout/{adminId}");
        Assert.False(mine.GetProperty("personal").GetBoolean());
        Assert.Equal("weather", mine.GetProperty("layout").GetProperty("shown")[0].GetString());
        Assert.Equal("2x1", mine.GetProperty("layout").GetProperty("sizes").GetProperty("clock").GetString());

        (await Client.PutAsJsonAsync($"/api/home/layout/{adminId}", new { shown = new[] { "app:netflix", "clock" } })).EnsureSuccessStatusCode();
        mine = await Client.GetFromJsonAsync<JsonElement>($"/api/home/layout/{adminId}");
        Assert.True(mine.GetProperty("personal").GetBoolean());
        Assert.Equal("app:netflix", mine.GetProperty("layout").GetProperty("shown")[0].GetString());

        await Client.DeleteAsync($"/api/home/layout/{adminId}");
        mine = await Client.GetFromJsonAsync<JsonElement>($"/api/home/layout/{adminId}");
        Assert.False(mine.GetProperty("personal").GetBoolean());

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PutAsJsonAsync("/api/home/layout/family", new { shown = new[] { "<script>" } })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/home/layout/nobody")).StatusCode);

        // The side panel and the category pages have their own.
        (await Client.PutAsJsonAsync("/api/side/layout/family", new { shown = new[] { "stock" }, hidden = new[] { "calendar" } })).EnsureSuccessStatusCode();
        var side = (await Client.GetFromJsonAsync<JsonElement>($"/api/side/layout/{adminId}")).GetProperty("layout");
        Assert.Equal(("stock", "calendar"), (side.GetProperty("shown")[0].GetString(), side.GetProperty("hidden")[0].GetString()));
        Assert.Equal("weather", (await Client.GetFromJsonAsync<JsonElement>("/api/home/layout/family")).GetProperty("layout").GetProperty("shown")[0].GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await Client.GetAsync("/api/other/layout/family")).StatusCode);
    }
}
