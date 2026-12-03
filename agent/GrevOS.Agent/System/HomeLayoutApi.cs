using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent;
using GrevOS.Agent.Data;

/// <summary>A home screen layout: the order of the tiles, and the ones hidden. Each family member can have their own.</summary>
public sealed record HomeLayout(IReadOnlyList<string> Order, IReadOnlyList<string> Hidden);

public static partial class AgentHost
{
    private static void MapHomeLayoutApi(RouteGroupBuilder api)
    {
        // owner is "family" or a member's GrevID. A member without their own layout gets the family's.
        api.MapGet("/home/layout/{owner}", (string owner, HomeStore store) =>
        {
            if (owner != "family" && store.GetMember(owner) is null) return Results.NotFound();
            var own = ReadLayout(store, owner);
            return Results.Ok(new { layout = own ?? ReadLayout(store, "family") ?? new HomeLayout([], []), personal = own is not null && owner != "family" });
        });

        api.MapPut("/home/layout/{owner}", (string owner, HomeLayout request, HomeStore store) =>
        {
            if (owner != "family" && store.GetMember(owner) is null) return Results.NotFound();
            var order = request.Order ?? [];
            var hidden = request.Hidden ?? [];
            if (order.Count > 80 || hidden.Count > 80 || order.Concat(hidden).Any(id => id is null || !TileIdPattern().IsMatch(id)))
                return Problem("That layout doesn't look right.");
            var layout = new HomeLayout(order.Distinct().ToList(), hidden.Distinct().ToList());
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
