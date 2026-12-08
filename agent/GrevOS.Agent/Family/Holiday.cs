using System.Globalization;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.Family;

/// <summary>
/// Holiday mode: the family's away from From to To (days, inclusive). Chores and routines are paused (and streaks don't
/// break), reminders and alarms wait, the Dots stay quiet, and the lock screen shows Note ("Back on Saturday").
/// </summary>
public sealed record Holiday(string From, string To, string? Note = null)
{
    private const string Key = "holiday";

    public static Holiday? Read(HomeStore store)
    {
        try { return store.GetSetting(Key) is { } json ? JsonSerializer.Deserialize<Holiday>(json, JsonOptions.Default) : null; }
        catch (JsonException) { return null; }
    }

    public static void Save(HomeStore store, Holiday? holiday) =>
        store.SetSetting(Key, holiday is null ? null : JsonSerializer.Serialize(holiday, JsonOptions.Default));

    public bool Covers(DateOnly day) => Parse(From) is { } from && Parse(To) is { } to && day >= from && day <= to;

    /// <summary>Whether a day is part of the holiday, read once: for counting over many days.</summary>
    public static Func<DateOnly, bool> Days(HomeStore? store) => store is not null && Read(store) is { } h ? h.Covers : _ => false;

    public static DateOnly? Parse(string? day) =>
        DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}
