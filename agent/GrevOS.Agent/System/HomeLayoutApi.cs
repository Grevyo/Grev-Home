using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent;
using GrevOS.Agent.Data;

/// <summary>The tiles on a home page. Each family member can have their own.</summary>
/// <param name="Shown">The tiles, in order. Null for the standard ones.</param>
/// <param name="Hidden">Only in layouts saved before 0.3.3, when every tile was on the home page: the ones taken off.</param>
public sealed record HomeLayout(IReadOnlyList<string>? Shown, IReadOnlyList<string>? Hidden = null);

public static partial class AgentHost
{
    private static void MapHomeLayoutApi(RouteGroupBuilder api)
    {
        // owner is "family" or a member's GrevID. A member without their own layout gets the family's.
        api.MapGet("/home/layout/{owner}", (string owner, HomeStore store) =>
        {
            if (owner != "family" && store.GetMember(owner) is null) return Results.NotFound();
            var own = ReadLayout(store, owner);
            return Results.Ok(new { layout = own ?? ReadLayout(store, "family") ?? new HomeLayout(null), personal = own is not null && owner != "family" });
        });

        api.MapPut("/home/layout/{owner}", (string owner, HomeLayout request, HomeStore store) =>
        {
            if (owner != "family" && store.GetMember(owner) is null) return Results.NotFound();
            if (request.Shown is not { Count: <= 80 } shown || shown.Any(id => id is null || !TileIdPattern().IsMatch(id)))
                return Problem("That layout doesn't look right.");
            var layout = new HomeLayout(shown.Distinct().ToList());
            store.SetSetting($"home.layout.{owner}", JsonSerializer.Serialize(layout, JsonOptions.Default));
            return Results.Ok(new { layout, personal = owner != "family" });
        });

        // Back to the family's layout (or the built-in one, for the family).
        api.MapDelete("/home/layout/{owner}", (string owner, HomeStore store) =>
        {
            if (owner != "family" && store.GetMember(owner) is null) return Results.NotFound();
            store.SetSetting($"home.layout.{owner}", null);
            return Results.Ok(new { reset = true });
        });
    }

    private static HomeLayout? ReadLayout(HomeStore store, string owner)
    {
        var json = store.GetSetting($"home.layout.{owner}");
        if (json is null) return null;
        try { return JsonSerializer.Deserialize<HomeLayout>(json, JsonOptions.Default); } catch (JsonException) { return null; }
    }

    [GeneratedRegex(@"^[a-z0-9][a-z0-9:-]{0,59}$")]
    private static partial Regex TileIdPattern();
}
