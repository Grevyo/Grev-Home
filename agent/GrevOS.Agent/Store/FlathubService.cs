using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Store;

/// <summary>Finds apps on Flathub, the app store for Linux.</summary>
public sealed partial class FlathubService(IHttpClientFactory http)
{
    public const string HttpClientName = "flathub";
    public const string Url = "https://flathub.org/api/v2";
    /// <summary>Flathub's categories, and what GrevStore calls them.</summary>
    public static readonly IReadOnlyDictionary<string, string> Categories = new Dictionary<string, string>
    {
        ["game"] = "Games", ["audiovideo"] = "Music and video", ["graphics"] = "Photos and art", ["education"] = "Learning",
        ["network"] = "Internet", ["office"] = "Office", ["science"] = "Science", ["utility"] = "Tools", ["system"] = "System", ["development"] = "Coding",
    };

    /// <summary>Apps by name or category, the most popular first.</summary>
    public async Task<(IReadOnlyList<CatalogueApp> Apps, string? Error)> SearchAsync(string? words, string? category, int page, CancellationToken ct)
    {
        var filters = new List<object> { new { filterType = "arches", value = "x86_64" }, new { filterType = "type", value = "desktop-application" } };
        if (category is not null && Categories.ContainsKey(category)) filters.Add(new { filterType = "main_categories", value = category });
        try
        {
            var response = await http.CreateClient(HttpClientName).PostAsJsonAsync($"{Url}/search", new { query = words ?? "", filters, hits_per_page = 40, page }, ct);
            response.EnsureSuccessStatusCode();
            var hits = (await response.Content.ReadFromJsonAsync<JsonObject>(ct))?["hits"] as JsonArray ?? [];
            return ([.. hits.OfType<JsonObject>().Select(h => Read(h, Text(h, "app_id"))).OfType<CatalogueApp>()], null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { return ([], "Flathub can't be reached right now."); }
    }

    /// <summary>One app, with how much there is to download. Null if Flathub doesn't have it.</summary>
    public async Task<CatalogueApp?> FindAsync(string id, CancellationToken ct)
    {
        if (!IdPattern().IsMatch(id)) return null;
        try
        {
            var client = http.CreateClient(HttpClientName);
            if (await client.GetFromJsonAsync<JsonObject>($"{Url}/appstream/{id}", ct) is not { } about || Read(about, id) is not { } app) return null;
            try
            {
                var size = (await client.GetFromJsonAsync<JsonObject>($"{Url}/summary/{id}", ct))?["download_size"]?.GetValue<long>() ?? 0;
                return size > 0 ? app with { Size = size > 1_000_000_000 ? $"{size / 1e9:0.0} GB" : $"{Math.Max(1, size / 1_000_000)} MB" } : app;
            }
            catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidOperationException) { return app; }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { return null; }
    }

    private static CatalogueApp? Read(JsonObject about, string? id)
    {
        if (id is null || !IdPattern().IsMatch(id) || Text(about, "name") is not { Length: > 0 } name) return null;
        var kinds = (about["main_categories"] is JsonValue main && main.TryGetValue<string>(out var one) ? [one] : (about["categories"] as JsonArray ?? []).Select(c => c?.ToString() ?? "")).Select(c => c.ToLowerInvariant());
        var category = kinds.Select(k => Categories.GetValueOrDefault(k)).FirstOrDefault(c => c is not null) ?? "Other";
        var description = System.Net.WebUtility.HtmlDecode(Tags().Replace(Text(about, "description") ?? "", " "));
        description = Spaces().Replace(description, " ").Trim();
        return new CatalogueApp(id, Short(name, 50), "flatpak", null, id, "📦", "#3A4A7A", category, null,
            Short(Text(about, "summary") ?? "", 160), Short(description, 700));
    }

    private static string Short(string text, int most) => text.Length <= most ? text : text[..(most - 1)].TrimEnd() + "…";
    private static string? Text(JsonObject o, string key) => o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    /// <summary>A Flathub app's id, like com.valvesoftware.SteamLink. Also in the system's rules (50-grevos-agent.rules).</summary>
    [GeneratedRegex(@"^(?=.{5,100}$)[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$")]
    public static partial Regex IdPattern();

    [GeneratedRegex("<[^>]+>")]
    private static partial Regex Tags();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
