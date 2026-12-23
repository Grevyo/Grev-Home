using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Data;
using GrevOS.Agent.Photos;
using Microsoft.Extensions.DependencyInjection;

namespace GrevOS.Agent.Tests;

public sealed class KeptMediaTests(AgentFixture agent) : IClassFixture<AgentFixture>, IAsyncLifetime
{
    private const string Immich = "http://immich.test:2283", Album = "6d5e4c3b-2a19-4f8e-8d7c-6b5a49382716";
    private const string Photo = "1f0e8c2a-5d4b-4a8e-9a77-0c2b1d3e4f50", Video = "2a1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
    private static readonly DateTimeOffset Start = DateTimeOffset.UtcNow;
    private readonly List<string> _made = [];
    private string _id = "";
    private KeptMedia Kept => agent.Services.GetRequiredService<KeptMedia>();
    private HomeStore Store => agent.Services.GetRequiredService<HomeStore>();
    private string Folder => Path.Combine(agent.Root, "data", "kept");

    public async Task InitializeAsync()
    {
        var status = await agent.Client.GetFromJsonAsync<JsonElement>("/api/status");
        if (!status.GetProperty("setupComplete").GetBoolean())
            (await agent.Client.PostAsJsonAsync("/api/setup", new { householdName = "Test", memberName = "Admin", colour = "#2FC7FF", pin = "1234" })).EnsureSuccessStatusCode();
        Kept.On = false;
        await Kept.KeepUpAsync(Start, default); // each test starts with nothing kept
        Kept.On = true;
        Store.SetSetting("photos.url", Immich);
        Store.SetSetting("photos.key", "k");
        Holds((Photo, "IMAGE", "a"), (Video, "VIDEO", "b"));
        var chosen = await (await agent.Client.PostAsJsonAsync("/api/media/pictures", new { from = "immich", album = Album })).Content.ReadFromJsonAsync<JsonElement>();
        _id = chosen.GetProperty("id").GetString()!;
        Store.SetSetting("lock.look", JsonSerializer.Serialize(new Dictionary<string, string> { ["photos"] = _id }));
        Kept.FreeSpace = () => long.MaxValue;
        Kept.Make = (copy, path, _) =>
        {
            _made.Add(copy.Key);
            Directory.CreateDirectory(Folder);
            File.WriteAllText(path, "copy of " + copy.Key);
            return Task.FromResult(0);
        };
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private void Holds(params (string Id, string Type, string Sum)[] items) =>
        agent.Feeds.Responses[$"{Immich}/api/albums/{Album}"] = (HttpStatusCode.OK, JsonSerializer.Serialize(new { assets = items.Select(i => new { id = i.Id, type = i.Type, checksum = i.Sum }) }));

    private Task Look() => Kept.KeepUpAsync(Start, default, look: true);
    private int Copies => Directory.GetFiles(Folder).Count(f => !f.EndsWith("kept.json", StringComparison.Ordinal));
    private async Task<JsonElement[]> Shown() => [.. (await agent.Client.GetFromJsonAsync<JsonElement>($"/api/media/pictures/{_id}")).GetProperty("items").EnumerateArray()];

    [Fact]
    public async Task Each_one_is_fetched_once_and_then_plays_from_this_device()
    {
        await Look();
        await Look();
        Assert.Equal([KeptMedia.ImmichKey("image", Photo), KeptMedia.ImmichKey("video", Video)], _made);
        agent.Feeds.Responses[$"{Immich}/api/albums/{Album}"] = (0, ""); // and with Immich off
        Assert.Equal(2, (await Shown()).Length);
        Assert.Equal("copy of " + KeptMedia.ImmichKey("video", Video), await agent.Client.GetStringAsync($"/api/photos/{Video}/video"));
        Assert.Equal("copy of " + KeptMedia.ImmichKey("image", Photo), await agent.Client.GetStringAsync($"/api/photos/{Photo}"));
        using var part = new HttpRequestMessage(HttpMethod.Get, $"/api/photos/{Video}/video") { Headers = { Range = new(0, 3) } };
        Assert.Equal("copy", await (await agent.Client.SendAsync(part)).Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task What_leaves_the_album_is_deleted_here()
    {
        await Look();
        Assert.Equal(2, Copies);
        Holds((Photo, "IMAGE", "a"));
        await Look();
        Assert.Equal(1, Copies);
        Assert.Null(Kept.Find(KeptMedia.ImmichKey("video", Video)));
        Assert.Equal(Photo, Assert.Single(await Shown()).GetProperty("id").GetString());
        Holds();
        await Look();
        Assert.Equal(0, Copies);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(404)]
    [InlineData(401)]
    [InlineData(500)]
    public async Task Nothing_is_deleted_when_Immich_has_trouble(int answer)
    {
        await Look();
        agent.Feeds.Responses[$"{Immich}/api/albums/{Album}"] = ((HttpStatusCode)answer, "");
        await Look();
        Assert.Equal(2, Copies);
    }

    [Fact]
    public async Task A_strange_answer_isnt_an_empty_album()
    {
        await Look();
        agent.Feeds.Responses[$"{Immich}/api/albums/{Album}"] = (HttpStatusCode.OK, "{}");
        agent.Feeds.Responses[$"{Immich}/api/search/metadata"] = (HttpStatusCode.OK, "{}");
        await Look();
        Assert.Equal(2, Copies);
    }

    [Fact]
    public async Task A_deleted_album_and_a_changed_choice_take_their_copies_with_them()
    {
        await Look();
        agent.Feeds.Responses[$"{Immich}/api/albums/{Album}"] = (HttpStatusCode.BadRequest, "");
        await Look();
        Assert.Equal(0, Copies);
        Holds((Photo, "IMAGE", "a"));
        await Look();
        Assert.Equal(1, Copies);
        Store.SetSetting("lock.look", """{"behind":"plain"}""");
        await Kept.KeepUpAsync(Start, default); // noticed straight away, not at the next look
        Assert.Equal(0, Copies);
    }

    [Fact]
    public async Task A_replaced_photo_is_fetched_again_and_the_old_copy_goes()
    {
        await Look();
        Holds((Photo, "IMAGE", "changed"), (Video, "VIDEO", "b"));
        await Look();
        Assert.Equal(3, _made.Count);
        Assert.Equal(2, Copies);
    }

    [Fact]
    public async Task A_video_waits_for_its_copy_but_not_when_there_cant_be_one()
    {
        Kept.Make = (_, _, _) => Task.FromResult(404);
        // Listed and not tried yet.
        Kept.FreeSpace = () => { Assert.True(Kept.Waiting(KeptMedia.ImmichKey("video", Video), "b")); return long.MaxValue; };
        await Look();
        Assert.All(await Shown(), i => Assert.False(i.GetProperty("waiting").GetBoolean())); // it wouldn't come: play it from Immich
        Kept.FreeSpace = () => 1024;
        await Look();
        Assert.True(Kept.Status().Full);
        Assert.Equal(0, Copies);
        Assert.All(await Shown(), i => Assert.False(i.GetProperty("waiting").GetBoolean()));
    }

    [Fact]
    public async Task A_video_that_didnt_fit_isnt_fetched_again_until_theres_more_room()
    {
        long free = 10L << 30;
        var tries = 0;
        Kept.FreeSpace = () => free;
        var make = Kept.Make!;
        Kept.Make = (copy, path, ct) => { if (!copy.Video) return make(copy, path, ct); tries++; return Task.FromResult(free < 12L << 30 ? CompatibleVideo.NoRoom : 415); };
        await Look();
        await Look();
        Assert.Equal((1, 1, true), (tries, Copies, Kept.Status().Full));
        free = 20L << 30;
        await Look();
        Assert.Equal((2, false), (tries, Kept.Status().Full));
    }

    [Fact]
    public async Task A_daily_mix_is_kept_until_its_source_changes()
    {
        Store.SetSetting("lock.look", "{}"); // everything, from the album in Settings
        Store.SetSetting("photos.album", Album);
        await Look();
        Assert.Equal(2, Copies);
        Store.SetSetting("photos.album", null);
        void Mix(string id) => agent.Feeds.Responses[$"{Immich}/api/search/random"] = (HttpStatusCode.OK, $$"""[{"id":"{{id}}","type":"IMAGE"}]""");
        const string first = "3b1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d", second = "4c1b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
        Mix(first);
        await Look();
        Assert.Equal(1, Copies);
        Mix(second);
        await Look(); // the same day
        Assert.NotNull(Kept.Find(KeptMedia.ImmichKey("image", first)));
    }

    [Fact]
    public async Task Turning_it_off_deletes_the_copies()
    {
        await Look();
        (await agent.Client.PutAsJsonAsync("/api/photos/kept", new { on = false })).EnsureSuccessStatusCode();
        await Kept.KeepUpAsync(Start, default);
        Assert.False(Directory.Exists(Folder));
        Assert.Null(Kept.Find(KeptMedia.ImmichKey("image", Photo)));
    }

    [Theory]
    [InlineData("codec_name=h264\nwidth=1920\nheight=1080\npix_fmt=yuv420p\navg_frame_rate=30000/1001\n", true)]
    [InlineData("codec_name=h264\nwidth=3840\nheight=2160\npix_fmt=yuv420p\navg_frame_rate=30/1\n", false)]
    [InlineData("codec_name=h264\nwidth=1080\nheight=1920\npix_fmt=yuv420p\navg_frame_rate=60/1\n", false)]
    [InlineData("codec_name=hevc\nwidth=1280\nheight=720\npix_fmt=yuv420p\navg_frame_rate=30/1\n", false)]
    [InlineData("", false)]
    public void Only_easy_videos_are_left_as_they_are(string probe, bool easy) => Assert.Equal(easy, CompatibleVideo.EasyToPlay(probe));
}
