using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace GrevOS.Agent.Tests;

public sealed class RadioTests(AgentFixture agent) : IClassFixture<AgentFixture>
{
    private HttpClient Client => agent.Client;

    [Fact]
    public async Task Stations_are_searched_and_bad_ones_dropped()
    {
        agent.Feeds.Responses["https://radio.test/json/stations/search?hidebroken=true&limit=60&order=clickcount&reverse=true&name=bbc&countrycode=GB&tag=pop&offset=60"] = (HttpStatusCode.OK, """
            [
              {"stationuuid":"a1","name":"BBC Radio 2 ","url":"http://x/r2","url_resolved":"https://stream.test/r2.mp3","favicon":"https://img.test/r2.png","countrycode":"GB","tags":"pop,music,uk,bbc"},
              {"stationuuid":"a2","name":"bbc radio 2","url":"https://dup.test/","url_resolved":"","favicon":"","countrycode":"GB","tags":""},
              {"stationuuid":"a3","name":"Sneaky","url":"javascript:alert(1)","url_resolved":"","favicon":"","countrycode":"GB","tags":""}
            ]
            """);
        var result = await Client.GetFromJsonAsync<JsonElement>("/api/radio/search?q=bbc&country=gb&genre=Pop&from=60");
        var stations = result.GetProperty("stations").EnumerateArray().ToList();
        Assert.Single(stations);
        Assert.Equal("BBC Radio 2", stations[0].GetProperty("name").GetString());
        Assert.Equal("https://stream.test/r2.mp3", stations[0].GetProperty("url").GetString());
        Assert.Equal("pop, music, uk", stations[0].GetProperty("tags").GetString());
    }

    [Fact]
    public async Task Favourites_are_kept_and_checked()
    {
        var station = new { id = "a1", name = "BBC Radio 2", url = "https://stream.test/r2.mp3", favicon = (string?)null, country = "GB", tags = (string?)null };
        (await Client.PutAsJsonAsync("/api/radio/favourites", new[] { station })).EnsureSuccessStatusCode();
        var saved = await Client.GetFromJsonAsync<JsonElement>("/api/radio/favourites");
        Assert.Equal("BBC Radio 2", saved[0].GetProperty("name").GetString());
        var bad = await Client.PutAsJsonAsync("/api/radio/favourites", new[] { station with { url = "file:///etc/passwd" } });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }
}
