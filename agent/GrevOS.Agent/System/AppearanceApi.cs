using GrevOS.Agent;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Data;

/// <summary>How Grev Home looks: theme, size, motion, accent colour, night hours and the photo frame.</summary>
/// <param name="TextSize">What the size was chosen with before Size: used until that is.</param>
/// <param name="Size">How big everything is, in per cent of the usual for the screen.</param>
public sealed record Appearance(string Theme, string TextSize, bool ReduceMotion, string Accent, string NightStart, string NightEnd, bool PhotoFrame, int? Size = null)
{
    public static readonly Appearance Default = new("dark", "normal", false, "#2FC7FF", "22:00", "06:30", true);
    public static readonly string[] Themes = ["dark", "light", "contrast"];
    public static readonly string[] TextSizes = ["normal", "large", "xlarge"];
}

public static partial class AgentHost
{
    internal static Appearance ReadAppearance(HomeStore store)
    {
        var json = store.GetSetting("ui.appearance");
        if (json is null) return Appearance.Default;
        try { return JsonSerializer.Deserialize<Appearance>(json, JsonOptions.Default) ?? Appearance.Default; }
        catch (JsonException) { return Appearance.Default; }
    }

    private static void MapAppearanceApi(RouteGroupBuilder api)
    {
        api.MapGet("/settings/appearance", (HomeStore store) => Results.Ok(ReadAppearance(store)));

        // Anyone can change how the screen looks (bigger text helps grandparents; there is nothing to protect).
        api.MapPut("/settings/appearance", (Appearance request, HomeStore store) =>
        {
            if (!Appearance.Themes.Contains(request.Theme)) return Problem("Theme must be dark, light or contrast.");
            if (!Appearance.TextSizes.Contains(request.TextSize)) return Problem("Text size must be normal, large or xlarge.");
            if (request.Size is < 70 or > 130) return Problem("The size must be from 70% to 130%.");
            if (request.Accent is null || !ColourPattern().IsMatch(request.Accent)) return Problem("Choose an accent colour.");
            if (!ClockPattern().IsMatch(request.NightStart ?? "") || !ClockPattern().IsMatch(request.NightEnd ?? "")) return Problem("Night hours must look like 22:00.");
            store.SetSetting("ui.appearance", JsonSerializer.Serialize(request, JsonOptions.Default));
            return Results.Ok(ReadAppearance(store));
        });
    }

    [GeneratedRegex(@"^(?:[01]\d|2[0-3]):[0-5]\d$")]
    private static partial Regex ClockPattern();
}
