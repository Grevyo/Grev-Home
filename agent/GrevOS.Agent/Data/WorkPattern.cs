using System.Globalization;

namespace GrevOS.Agent.Data;

/// <summary>When someone works: their usual hours, and the days they work them on.</summary>
/// <param name="Start">HH:mm on the household's clock.</param>
/// <param name="End">HH:mm; at or before the start means the next day (a night shift).</param>
/// <param name="Kind">none (only shifts added by hand), weekly (the same days each week) or rotating.</param>
/// <param name="Days">Weekly: 0 Sunday to 6 Saturday.</param>
/// <param name="On">Rotating: shifts in a row, then <paramref name="Off"/> days off, over and over from <paramref name="First"/> (yyyy-MM-dd).</param>
public sealed record WorkPattern(string Start, string End, string Kind, int[]? Days = null, int On = 0, int Off = 0, string? First = null)
{
    public string? Problem() =>
        Time(Start) is null || Time(End) is null ? "Choose the hours."
        : Kind switch
        {
            "none" => null,
            "weekly" => Days is { Length: > 0 and <= 7 } && Days.All(d => d is >= 0 and <= 6) ? null : "Choose the days.",
            "rotating" => On is >= 1 and <= 31 && Off is >= 1 and <= 31 && FirstDay is not null ? null : "Choose the shifts, the days off and the first shift.",
            _ => "Choose how the days repeat.",
        };

    private DateOnly? FirstDay => DateOnly.TryParseExact(First, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day) ? day : null;

    private static TimeOnly? Time(string? text) => TimeOnly.TryParseExact(text, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var time) ? time : null;

    public bool WorksOn(DateOnly day) => Kind switch
    {
        "weekly" => Days!.Contains((int)day.DayOfWeek),
        "rotating" => day.DayNumber - FirstDay!.Value.DayNumber is >= 0 and var since && since % (On + Off) < On,
        _ => false,
    };

    /// <summary>The shifts starting from one day to another, on the household's clock.</summary>
    public IEnumerable<(DateTime Start, DateTime End)> Shifts(DateOnly from, DateOnly to)
    {
        var (start, end) = (Time(Start)!.Value, Time(End)!.Value);
        for (var day = from; day <= to; day = day.AddDays(1))
        {
            if (WorksOn(day)) yield return (RealTime(day.ToDateTime(start)), RealTime((end > start ? day : day.AddDays(1)).ToDateTime(end)));
        }
    }

    /// <summary>The hour the clocks skip in spring doesn't exist: use the one after.</summary>
    private static DateTime RealTime(DateTime wall) => TimeZoneInfo.Local.IsInvalidTime(wall) ? wall.AddHours(1) : wall;
}
