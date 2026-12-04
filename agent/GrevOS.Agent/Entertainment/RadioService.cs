using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Entertainment;

/// <summary>An internet radio station.</summary>
public sealed record Station(string Id, string Name, string Url, string? Favicon, string? Country, string? Tags);

/// <param name="Sort">popular (the usual), trending, quality or name.</param>
/// <param name="From">How many of them to skip.</param>
public sealed record RadioSearch(string? Name, string? Country, string? Genre, string? Language, string? Sort, int From);

/// <summary>The countries (two letters) and languages that have stations, the most first.</summary>
public sealed record RadioPlaces(IReadOnlyList<string> Countries, IReadOnlyList<string> Languages);

/// <summary>
/// Internet radio from the free, community-run radio-browser.info directory. Grev Home only looks stations up there;
/// the audio streams straight from the station to the screen's speakers.
/// </summary>
public sealed class RadioService(HomeStore store, IHttpClientFactory http, AgentOptions options)
{
    public const string HttpClientName = "radio";

    public IReadOnlyList<Station> Favourites =>
        JsonSerializer.Deserialize<List<Station>>(store.GetSetting("radio.favourites") ?? "[]", JsonOptions.Default) ?? [];

    public void SetFavourites(IEnumerable<Station> stations) =>
        store.SetSetting("radio.favourites", JsonSerializer.Serialize(stations.Where(Valid).DistinctBy(s => s.Id).Take(40).ToList(), JsonOptions.Default));

    public static bool Valid(Station s) =>
        s.Id is { Length: > 0 and <= 64 } && s.Name is { Length: > 0 and <= 120 } &&
        Uri.TryCreate(s.Url, UriKind.Absolute, out var u) && u.Scheme is "http" or "https" &&
        (s.Favicon is null || s.Favicon.Length == 0 || (Uri.TryCreate(s.Favicon, UriKind.Absolute, out var f) && f.Scheme is "http" or "https"));

    private RadioPlaces? places;

    public async Task<RadioPlaces> PlacesAsync(CancellationToken ct)
    {
        if (places is not null) return places;
        try
        {
            var client = http.CreateClient(HttpClientName);
            async Task<List<string>> Most(string what, string field) =>
                (await client.GetFromJsonAsync<JsonArray>($"{options.RadioBaseUrl}/json/{what}?hidebroken=true&order=stationcount&reverse=true&limit=150", ct) ?? [])
                    .OfType<JsonObject>().Select(o => Str(o, field)?.Trim() ?? "").Where(v => v.Length is > 1 and <= 40).Distinct().ToList();
            return places = new RadioPlaces(await Most("countries", "iso_3166_1"), (await Most("languages", "name")).Take(60).ToList());
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { return new RadioPlaces([], []); }
    }

    public async Task<(IReadOnlyList<Station> Stations, string? Error)> SearchAsync(RadioSearch search, CancellationToken ct)
    {
        var query = "hidebroken=true&limit=60" + search.Sort switch
        {
            "trending" => "&order=clicktrend&reverse=true",
            "quality" => "&order=bitrate&reverse=true&bitrateMax=400",
            "name" => "&order=name",
            _ => "&order=clickcount&reverse=true",
        };
        void And(string key, string? value) { if (!string.IsNullOrWhiteSpace(value)) query += $"&{key}={Uri.EscapeDataString(value.Trim())}"; }
        And("name", search.Name);
        if (search.Country is { Length: 2 } country && country.All(char.IsAsciiLetter)) And("countrycode", country.ToUpperInvariant());
        And("tag", search.Genre?.ToLowerInvariant());
        And("language", search.Language?.ToLowerInvariant());
        if (search.From > 0) query += $"&offset={search.From}";
        try
        {
            var client = http.CreateClient(HttpClientName);
            var list = await client.GetFromJsonAsync<JsonArray>($"{options.RadioBaseUrl}/json/stations/search?{query}", ct) ?? [];
            var stations = list.OfType<JsonObject>().Select(s => new Station(
                    Str(s, "stationuuid") ?? "", (Str(s, "name") ?? "").Trim(), Str(s, "url_resolved") is { Length: > 0 } r ? r : Str(s, "url") ?? "",
                    Str(s, "favicon"), Str(s, "countrycode"), Str(s, "tags") is { } t ? string.Join(", ", t.Split(',').Take(3)) : null))
                .Where(Valid).DistinctBy(s => s.Name.ToLowerInvariant()).ToList();
            return (stations, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return ([], $"Couldn't reach the radio directory ({ex.Message}).");
        }
    }

    private static string? Str(JsonObject o, string key) => o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
}
