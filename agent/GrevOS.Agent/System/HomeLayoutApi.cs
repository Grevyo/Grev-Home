using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent;
using GrevOS.Agent.Data;

/// <summary>The tiles on the home page or a category's page, or the side panel's buttons. Each family member can have their own.</summary>
/// <param name="Shown">The tiles, in order. Null for the standard ones.</param>
/// <param name="Hidden">The ones taken off, so anything new since then can still appear.</param>
/// <param name="Sizes">How many columns and rows a resized tile covers, such as "4x2".</param>
/// <param name="Looks">How each restyled tile looks: its lettering, background, outline and so on.</param>
public sealed record HomeLayout(IReadOnlyList<string>? Shown, IReadOnlyList<string>? Hidden = null, IReadOnlyDictionary<string, string>? Sizes = null,
    IReadOnlyDictionary<string, Dictionary<string, string>>? Looks = null);

public static partial class AgentHost
{
    private const string Layouts = "/{page}/layout/{owner}";

    private static bool HasLayout(HomeStore store, string page, string owner) =>
        page is "home" or "side" or "plans" or "kitchen" or "family" or "house" or "apps" && (owner == "family" || store.GetMember(owner) is not null);

    private static void MapHomeLayoutApi(RouteGroupBuilder api)
    {
        // owner is "family" or a member's GrevID. A member without their own layout gets the family's.
        api.MapGet(Layouts, (string page, string owner, HomeStore store) =>
        {
            if (!HasLayout(store, page, owner)) return Results.NotFound();
            var own = ReadLayout(store, page, owner);
            return Results.Ok(new { layout = own ?? ReadLayout(store, page, "family") ?? new HomeLayout(null), personal = own is not null && owner != "family" });
        });

        api.MapPut(Layouts, (string page, string owner, HomeLayout request, HomeStore store) =>
        {
            if (!HasLayout(store, page, owner)) return Results.NotFound();
            if (request.Shown is not { Count: <= 80 } shown || request.Hidden is { Count: > 200 } ||
                shown.Concat(request.Hidden ?? []).Any(id => id is null || !TileIdPattern().IsMatch(id)) ||
                request.Sizes is { } sizes && (sizes.Count > 200 || sizes.Any(s => !TileIdPattern().IsMatch(s.Key) || s.Value is null || !TileSizePattern().IsMatch(s.Value))) ||
                request.Looks is { } looks && (looks.Count > 200 || looks.Any(l => !TileIdPattern().IsMatch(l.Key) || l.Value is not { Count: <= 60 } look ||
                    look.Any(c => !TileLookPattern().IsMatch(c.Key) || c.Value is null || !(c.Key == "title" ? IsTileName(c.Value) : TileChoicePattern().IsMatch(c.Value))))))
                return Problem("That layout doesn't look right.");
            var layout = new HomeLayout(shown.Distinct().ToList(), request.Hidden, request.Sizes, request.Looks);
            store.SetSetting($"{page}.layout.{owner}", JsonSerializer.Serialize(layout, JsonOptions.Default));
            return Results.Ok(new { layout, personal = owner != "family" });
        });

        // Back to the family's layout (or the built-in one, for the family).
        api.MapDelete(Layouts, (string page, string owner, HomeStore store) =>
        {
            if (!HasLayout(store, page, owner)) return Results.NotFound();
            store.SetSetting($"{page}.layout.{owner}", null);
            return Results.Ok(new { reset = true });
        });
    }

    /// <summary>What someone called a tile: their own words, so anything that can be typed.</summary>
    private static bool IsTileName(string name) => name.Trim().Length is > 0 and <= 40 && !name.Any(char.IsControl);

    private static HomeLayout? ReadLayout(HomeStore store, string page, string owner)
    {
        var json = store.GetSetting($"{page}.layout.{owner}");
        if (json is null) return null;
        try { return JsonSerializer.Deserialize<HomeLayout>(json, JsonOptions.Default); } catch (JsonException) { return null; }
    }

    /// <summary>Whether a side bar sent by the screen is one it could have.</summary>
    internal static bool SideIsRight(IReadOnlyList<GrevOS.Agent.Store.SideButton> side) =>
        side.Count <= 60 && side.All(b => b.Id is not null && TileIdPattern().IsMatch(b.Id) && b.Icon is { Length: <= 20 } && b.Name is { Length: <= 60 });

    [GeneratedRegex(@"^[a-z0-9][A-Za-z0-9:._-]{0,119}$")]
    private static partial Regex TileIdPattern();

    [GeneratedRegex("^[#A-Za-z0-9]{1,20}$")]
    private static partial Regex TileLookPattern();

    /// <summary>One choice, or several with commas between: people, lists and devices are kept by their ids.</summary>
    [GeneratedRegex(@"^[#A-Za-z0-9][#A-Za-z0-9,._:-]{0,499}$")]
    private static partial Regex TileChoicePattern();

    [GeneratedRegex("^[1-8]x[1-8]$")]
    private static partial Regex TileSizePattern();
}
