using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Entertainment;

namespace GrevOS.Agent.Tests;

public sealed class TvTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private const string Free = """
        #EXTM3U
        #EXTINF:-1 tvg-name="One" tvg-logo="https://img.test/one.png" tvg-id="One.uk" tvg-country="GB" group-title="UK",Channel One Ⓖ
        https://one.test/live/index.m3u8
        #EXTINF:-1 tvg-id="Copied.uk" tvg-country="GB" group-title="UK",A copy of a paid channel
        http://203.0.113.9/paid/index.m3u8
        #EXTINF:-1 tvg-id="" group-title="VOD Movies (EN)",A film
        https://films.test/film.m3u8
        """;
    private const string Services = """
        #EXTM3U
        #EXTINF:-1 tvg-id="One.uk@HD" tvg-logo="" group-title="News;Kids",Channel One (1080p) [Not 24/7]
        https://one.amagi.tv/playlist.m3u8
        #EXTINF:-1 tvg-id="Westerns.us@SD" tvg-logo="https://img.test/w.png" group-title="Movies",Westerns, all day (720p)
        https://jmp2.uk/plu-123.m3u8
        #EXTINF:-1 tvg-id="Paid.us@SD" group-title="Movies",From nobody knows where
        https://somewhere.test/paid.m3u8
        """;

    [Fact]
    public void Only_channels_that_are_really_free_are_listed()
    {
        var channels = TvService.Merge(Free, Services);
        Assert.Equal(["Channel One", "Westerns, all day"], channels.Select(c => c.Name));
        Assert.Equal("GB", channels[0].Country);
        Assert.Equal(["News", "Kids"], channels[0].Kinds);
        Assert.Equal(["https://one.test/live/index.m3u8", "https://one.amagi.tv/playlist.m3u8"], channels[0].Urls);
        Assert.Equal("US", channels[1].Country);
    }

    [Fact]
    public async Task A_stream_comes_through_the_agent_with_everything_in_it()
    {
        agent.Feeds.Responses["https://one.test/live/index.m3u8"] = (HttpStatusCode.OK, "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:6,\n../part1.ts?a=b&c\n");
        var playlist = await agent.Client.GetStringAsync("/api/stream?t=T&u=" + Uri.EscapeDataString("https://one.test/live/index.m3u8"));
        Assert.Contains("URI=\"/api/stream?t=T&u=https%3A%2F%2Fone.test%2Flive%2Fkey.bin\"", playlist);
        Assert.Contains("\n/api/stream?t=T&u=https%3A%2F%2Fone.test%2Fpart1.ts%3Fa%3Db%26c\n", playlist);
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.Client.GetAsync("/api/stream?u=file%3A%2F%2F%2Fetc%2Fpasswd")).StatusCode);
    }

    [Theory]
    [InlineData("192.168.1.1", false)]
    [InlineData("127.0.0.1", false)]
    [InlineData("::ffff:10.0.0.1", false)]
    [InlineData("172.20.0.1", false)]
    [InlineData("fd00::1", false)]
    [InlineData("8.8.8.8", true)]
    [InlineData("2606:4700::1111", true)]
    public void Streams_only_come_from_the_internet(string address, bool outside) => Assert.Equal(outside, StreamRelay.IsOutside(IPAddress.Parse(address)));

    [Fact]
    public async Task Favourite_channels_are_kept()
    {
        agent.Feeds.Responses[TvService.FreeListUrl] = (HttpStatusCode.OK, Free);
        agent.Feeds.Responses[TvService.ServicesListUrl] = (HttpStatusCode.OK, Services);
        (await agent.Client.PutAsJsonAsync("/api/tv/favourites", new[] { "One.uk" })).EnsureSuccessStatusCode();
        var tv = await agent.Client.GetFromJsonAsync<JsonElement>("/api/tv");
        Assert.Equal("One.uk", tv.GetProperty("favourites")[0].GetString());
        Assert.Equal("One.uk", tv.GetProperty("channels")[0].GetProperty("id").GetString());
    }
}
