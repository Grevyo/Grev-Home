using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml;

namespace GrevOS.Agent.Kitchen;

/// <summary>A recipe on another website, before it's opened.</summary>
public sealed record FoundRecipe(string Title, string Link, string Site, string? Photo);

/// <summary>A recipe read from its web page.</summary>
public sealed record WebRecipe(string Title, string Link, string Site, string? Photo, string? Serves, string? Time, IReadOnlyList<string> Ingredients, IReadOnlyList<string> Steps);

/// <summary>
/// Finds recipes on family food websites that let apps search them, and reads them from any page that describes its
/// recipe the way search engines ask for (schema.org). No account or API key.
/// </summary>
public sealed partial class RecipeFinder(IHttpClientFactory http)
{
    public const string HttpClientName = "recipes";

    public static readonly IReadOnlyDictionary<string, string> Sites = new Dictionary<string, string>
    {
        ["www.dontgobaconmyheart.co.uk"] = "Don't Go Bacon My Heart",
        ["www.myfussyeater.com"] = "My Fussy Eater",
        ["hintofhelen.com"] = "Hint of Helen",
        ["www.recipesmadeeasy.co.uk"] = "Recipes Made Easy",
        ["www.krumpli.co.uk"] = "Krumpli",
        ["www.recipetineats.com"] = "RecipeTin Eats",
    };

    private readonly ConcurrentDictionary<string, WebRecipe> _read = new();

    /// <summary>The best matches of every site, those with the words in their name first. Reached is false when none of them answered.</summary>
    public async Task<RecipeSearch> SearchAsync(string words, CancellationToken ct)
    {
        var found = await Task.WhenAll(Sites.Select(s => SearchAsync(s.Key, s.Value, words, ct)));
        var wanted = InventoryService.Normalise(words).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var recipes = found.OfType<List<FoundRecipe>>().SelectMany(site => site.Select((recipe, i) => (recipe, i)))
            .OrderByDescending(r => wanted.Count(w => r.recipe.Title.Contains(w, StringComparison.OrdinalIgnoreCase))).ThenBy(r => r.i)
            .Select(r => r.recipe).Take(36).ToList();
        return new RecipeSearch(recipes, found.Any(f => f is not null));
    }

    private async Task<List<FoundRecipe>?> SearchAsync(string host, string site, string words, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            using var client = http.CreateClient(HttpClientName);
            var json = await client.GetStringAsync($"https://{host}/wp-json/wp/v2/posts?search={Uri.EscapeDataString(words)}&per_page=12&orderby=relevance&_embed=wp:featuredmedia&_fields=title,link,_links.wp:featuredmedia,_embedded", timeout.Token);
            return (JsonNode.Parse(json) as JsonArray ?? []).Select(p => new FoundRecipe(Clean(p?["title"]?["rendered"]?.ToString()), p?["link"]?.ToString() ?? "", site, Picture(p?["_embedded"]?["wp:featuredmedia"])))
                .Where(r => r.Title.Length > 0 && r.Link.StartsWith("https://", StringComparison.Ordinal) && !CollectionPattern().IsMatch(r.Title)).ToList();
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidOperationException || ex is OperationCanceledException && !ct.IsCancellationRequested) { return null; }
    }

    /// <summary>The smallest that's big enough to show.</summary>
    private static string? Picture(JsonNode? media)
    {
        if ((media as JsonArray)?.FirstOrDefault() is not JsonObject picture) return null;
        var sizes = (picture["media_details"]?["sizes"] as JsonObject)?.Select(s => s.Value).OfType<JsonObject>()
            .Select(s => (Url: s["source_url"]?.ToString(), Width: Number(s["width"]), Height: Number(s["height"])))
            .Where(s => s.Width >= 400 && s.Height >= 300).OrderBy(s => s.Width * s.Height).Select(s => s.Url).FirstOrDefault();
        return Web(sizes ?? picture["source_url"]?.ToString());
    }

    private static double Number(JsonNode? n) => double.TryParse(n?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : 0;
    private static string? Web(string? url) => url is { Length: <= 600 } && Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" ? url : null;

    /// <summary>Reads the recipe on a page.</summary>
    public async Task<(WebRecipe? Recipe, string? Error)> ReadAsync(string link, CancellationToken ct)
    {
        link = link.Trim();
        if (!link.Contains("://", StringComparison.Ordinal)) link = "https://" + link;
        if (link.Length > 600 || !Uri.TryCreate(link, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") || !uri.Host.Contains('.')) return (null, "That isn't the address of a web page.");
        if (_read.TryGetValue(link, out var before)) return (before, null);
        string page;
        try
        {
            using var client = http.CreateClient(HttpClientName);
            using var response = await client.GetAsync(uri, ct);
            if (!response.IsSuccessStatusCode) return (null, response.StatusCode == HttpStatusCode.NotFound ? "That page isn't there." : "That website doesn't let Grev Home read its recipes.");
            page = await response.Content.ReadAsStringAsync(ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException || ex is OperationCanceledException && !ct.IsCancellationRequested) { return (null, "That website didn't answer. Check the internet and try again."); }
        if (Parse(page, link, Sites.GetValueOrDefault(uri.Host) ?? uri.Host.Replace("www.", "", StringComparison.Ordinal)) is not { } recipe) return (null, "There's no recipe on that page that Grev Home can read.");
        if (_read.Count > 200) _read.Clear();
        _read[link] = recipe;
        return (recipe, null);
    }

    public static WebRecipe? Parse(string page, string link, string site)
    {
        foreach (Match script in ScriptPattern().Matches(page))
        {
            JsonNode? json;
            // Some have line breaks in the middle of their text.
            try { json = JsonNode.Parse(ControlPattern().Replace(script.Groups[1].Value, " "), documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true }); }
            catch (JsonException) { continue; }
            if (Recipe(json, 0) is not { } r) continue;
            var ingredients = (r["recipeIngredient"] as JsonArray ?? r["ingredients"] as JsonArray ?? []).Select(i => Clean(i?.ToString())).Where(i => i.Length > 0).Take(60).ToList();
            var title = Clean(r["name"]?.ToString());
            if (ingredients.Count == 0 || title.Length == 0) continue;
            return new WebRecipe(title.Length > 80 ? title[..80].TrimEnd() : title, link, site, Photo(r["image"]), Serves(r["recipeYield"]),
                Time(r["totalTime"], null) ?? Time(r["prepTime"], r["cookTime"]), ingredients, Steps(r["recipeInstructions"]).Where(s => s.Length > 0).Take(60).ToList());
        }
        return null;
    }

    private static JsonObject? Recipe(JsonNode? node, int deep) => node switch
    {
        _ when deep > 6 => null,
        JsonObject o when (o["@type"] is JsonArray types ? types.Any(t => t?.ToString() == "Recipe") : o["@type"]?.ToString() == "Recipe") => o,
        JsonObject o => o.Select(p => Recipe(p.Value, deep + 1)).FirstOrDefault(r => r is not null),
        JsonArray a => a.Select(n => Recipe(n, deep + 1)).FirstOrDefault(r => r is not null),
        _ => null,
    };

    private static string? Photo(JsonNode? image) => image switch
    {
        JsonArray a => a.Select(Photo).FirstOrDefault(p => p is not null),
        JsonObject o => Web(o["url"]?.ToString()),
        JsonValue v => Web(v.ToString()),
        _ => null,
    };

    private static string? Serves(JsonNode? yield) => DigitsPattern().Match((yield is JsonArray a ? a.FirstOrDefault() : yield)?.ToString() ?? "") is { Success: true } m ? m.Value : null;

    private static string? Time(JsonNode? first, JsonNode? second)
    {
        static TimeSpan Read(JsonNode? t) { try { return t is null ? default : XmlConvert.ToTimeSpan(t.ToString()); } catch (FormatException) { return default; } catch (OverflowException) { return default; } }
        var time = Read(first) + Read(second);
        if (time < TimeSpan.FromMinutes(1) || time > TimeSpan.FromDays(4)) return null;
        return string.Join(' ', new[] { time.TotalHours >= 1 ? $"{(int)time.TotalHours} hr" : "", time.Minutes > 0 ? $"{time.Minutes} min" : "" }.Where(t => t.Length > 0));
    }

    private static IEnumerable<string> Steps(JsonNode? node) => node switch
    {
        JsonArray a => a.SelectMany(Steps),
        JsonObject o when o["itemListElement"] is { } steps => Steps(steps),
        JsonObject o => Steps(o["text"] ?? o["name"]),
        JsonValue v => BreakPattern().Split(v.ToString()).Select(Clean),
        _ => [],
    };

    /// <summary>Without its tags, and with "&amp;amp;" as "&amp;" (some sites do that twice).</summary>
    private static string Clean(string? text) =>
        SpacePattern().Replace(TagPattern().Replace(WebUtility.HtmlDecode(WebUtility.HtmlDecode(text ?? "")), "").Replace("((", "(", StringComparison.Ordinal).Replace("))", ")", StringComparison.Ordinal).Replace("(, ", "(", StringComparison.Ordinal).Replace("()", "", StringComparison.Ordinal), " ").Trim();

    [GeneratedRegex("""<script[^>]*application/ld\+json[^>]*>(.*?)</script>""", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex ScriptPattern();

    [GeneratedRegex(@"[\x00-\x1F]+")]
    private static partial Regex ControlPattern();

    [GeneratedRegex(@"</?[a-z][^>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex TagPattern();

    [GeneratedRegex(@"\r?\n|<br\s*/?>|</p>|</li>", RegexOptions.IgnoreCase)]
    private static partial Regex BreakPattern();

    [GeneratedRegex(@"\s+")]
    private static partial Regex SpacePattern();

    [GeneratedRegex(@"\d+")]
    private static partial Regex DigitsPattern();

    /// <summary>"30 Family Dinner Recipes" isn't one.</summary>
    [GeneratedRegex(@"^\d+\+?\s(?!minute|min\b|ingredient|hour)|\b(?:recipes|ideas|meal plan|gift|giveaway|review)\b", RegexOptions.IgnoreCase)]
    private static partial Regex CollectionPattern();
}

public sealed record RecipeSearch(IReadOnlyList<FoundRecipe> Recipes, bool Reached);
