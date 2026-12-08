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
    private const string PastKey = "holiday.past";

    public static Holiday? Read(HomeStore store)
    {
        try { return store.GetSetting(Key) is { } json ? JsonSerializer.Deserialize<Holiday>(json, JsonOptions.Default) : null; }
        catch (JsonException) { return null; }
    }

    /// <summary>
    /// Starts, changes or ends (null) the holiday. The days already away are kept apart, so the streaks they paused stay
    /// unbroken after "We're back" or the next holiday.
    /// </summary>
    public static void Save(HomeStore store, Holiday? holiday)
    {
        if (Read(store) is { } was && Parse(was.From) is { } from && Parse(was.To) is { } to)
        {
            var today = DateOnly.FromDateTime(DateTime.Now);
            // Back early: away until yesterday. Changed while away: the new one says what's next.
            var until = holiday is null || Parse(holiday.From) is not { } next || next > to ? (to < today ? to : today.AddDays(-1)) : next.AddDays(-1);
            if (until > to) until = to;
            if (from <= until) SavePast(store, [.. Past(store), new Holiday(Day(from), Day(until))]);
        }
        store.SetSetting(Key, holiday is null ? null : JsonSerializer.Serialize(holiday, JsonOptions.Default));
    }

    private static string Day(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Holidays that have been: for streaks.</summary>
    public static IReadOnlyList<Holiday> Past(HomeStore store)
    {
        try { return store.GetSetting(PastKey) is { } json ? JsonSerializer.Deserialize<List<Holiday>>(json, JsonOptions.Default) ?? [] : []; }
        catch (JsonException) { return []; }
    }

    private static void SavePast(HomeStore store, IEnumerable<Holiday> past) =>
        store.SetSetting(PastKey, JsonSerializer.Serialize(past.TakeLast(30).ToList(), JsonOptions.Default));

    public bool Covers(DateOnly day) => Parse(From) is { } from && Parse(To) is { } to && day >= from && day <= to;

    /// <summary>Whether a day is part of a holiday (now, or one that's been), read once: for counting over many days.</summary>
    public static Func<DateOnly, bool> Days(HomeStore? store)
    {
        if (store is null) return _ => false;
        var all = Past(store).ToList();
        if (Read(store) is { } h) all.Add(h);
        return all.Count == 0 ? _ => false : day => all.Any(a => a.Covers(day));
    }

    public static DateOnly? Parse(string? day) =>
        DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}
