using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Kitchen;

namespace GrevOS.Agent.Tests;

public sealed class VideoLinkTests
{
    [Theory]
    [InlineData("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "video", "dQw4w9WgXcQ")]
    [InlineData("https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s", "video", "dQw4w9WgXcQ")]
    [InlineData("youtu.be/dQw4w9WgXcQ?si=abc", "video", "dQw4w9WgXcQ")]
    [InlineData("https://m.youtube.com/watch?v=dQw4w9WgXcQ", "video", "dQw4w9WgXcQ")]
    [InlineData("https://www.youtube.com/shorts/dQw4w9WgXcQ", "video", "dQw4w9WgXcQ")]
    [InlineData("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "video", "dQw4w9WgXcQ")]
    [InlineData("dQw4w9WgXcQ", "video", "dQw4w9WgXcQ")]
    [InlineData("https://www.youtube.com/playlist?list=PLabcdefghij1234", "playlist", "PLabcdefghij1234")]
    public void Finds_the_video_in_a_link(string link, string kind, string id)
    {
        Assert.Equal((kind, id), VideoService.ParseLink(link));
    }

    [Theory]
    [InlineData("")]
    [InlineData("pasta carbonara")]
    [InlineData("https://vimeo.com/123456")]
    [InlineData("https://www.youtube.com/watch?v=short")]
    [InlineData("https://evil.example/watch?v=dQw4w9WgXcQ")]
    public void Refuses_anything_that_is_not_a_youtube_link(string link)
    {
        Assert.Null(VideoService.ParseLink(link));
    }
}

public sealed class KitchenApiTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    [Fact]
    public async Task Videos_are_saved_with_their_title_once_and_can_be_removed()
    {
        agent.Feeds.Responses["https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DabcdefGHIJ1"] =
            (HttpStatusCode.OK, JsonSerializer.Serialize(new { title = "Perfect pancakes", author_name = "Grev Cooks", thumbnail_url = "https://i.ytimg.com/vi/abcdefGHIJ1/hqdefault.jpg" }));

        var added = await (await Client.PostAsJsonAsync("/api/videos", new { link = "https://youtu.be/abcdefGHIJ1" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Perfect pancakes", added.GetProperty("title").GetString());
        Assert.Equal("Grev Cooks", added.GetProperty("channel").GetString());

        // The same video again is not saved twice.
        var again = await (await Client.PostAsJsonAsync("/api/videos", new { link = "https://www.youtube.com/watch?v=abcdefGHIJ1" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(added.GetProperty("id").GetString(), again.GetProperty("id").GetString());

        // Offline: still saved, with a plain title.
        var offline = await (await Client.PostAsJsonAsync("/api/videos", new { link = "https://youtu.be/zyxwvuTSRQ0" })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("YouTube video", offline.GetProperty("title").GetString());

        Assert.Equal(HttpStatusCode.BadRequest, (await Client.PostAsJsonAsync("/api/videos", new { link = "pancakes" })).StatusCode);

        var list = await Client.GetFromJsonAsync<JsonElement>("/api/videos");
        Assert.Equal(2, list.GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await Client.DeleteAsync($"/api/videos/{added.GetProperty("id").GetString()}")).StatusCode);
        Assert.Equal(1, (await Client.GetFromJsonAsync<JsonElement>("/api/videos")).GetArrayLength());
    }
}
