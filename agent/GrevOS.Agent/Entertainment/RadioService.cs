using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Entertainment;

/// <summary>An internet radio station.</summary>
public sealed record Station(string Id, string Name, string Url, string? Favicon, string? Country, string? Tags);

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

    /// <summary>Stations by name, or the most popular in a country when there is no name.</summary>
    public async Task<(IReadOnlyList<Station> Stations, string? Error)> SearchAsync(string? name, string? country, CancellationToken ct)
    {
        var query = "hidebroken=true&order=clickcount&reverse=true&limit=40";
        if (!string.IsNullOrWhiteSpace(name)) query += $"&name={Uri.EscapeDataString(name.Trim())}";
        if (!string.IsNullOrWhiteSpace(country) && country.Length == 2 && country.All(char.IsLetter)) query += $"&countrycode={country.ToUpperInvariant()}";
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
