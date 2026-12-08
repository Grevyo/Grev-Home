using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Family;

/// <summary>
/// Bedtime wind-down: at Time the screen dims (Dim), a banner opens the bedtime routine, and the Dots can say it's
/// bedtime (Announce). "Goodnight" said to a Dot puts the screen to sleep whenever it's said.
/// </summary>
public sealed record Bedtime(string Time, bool Dim = true, bool Announce = false)
{
    private const string Key = "bedtime";

    public static Bedtime? Read(HomeStore store)
    {
        try { return store.GetSetting(Key) is { } json ? JsonSerializer.Deserialize<Bedtime>(json, JsonOptions.Default) : null; }
        catch (JsonException) { return null; }
    }

    public static void Save(HomeStore store, Bedtime? bedtime) =>
        store.SetSetting(Key, bedtime is null ? null : JsonSerializer.Serialize(bedtime, JsonOptions.Default));

    public static bool IsTime(string? s) => TimeOnly.TryParseExact(s, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
}
