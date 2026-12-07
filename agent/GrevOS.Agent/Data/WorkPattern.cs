using System.Globalization;

namespace GrevOS.Agent.Data;

/// <summary>When someone works or is at school: their usual hours, and the days they work them on.</summary>
/// <param name="Start">HH:mm on the household's clock.</param>
/// <param name="End">HH:mm; at or before the start means the next day (a night shift).</param>
/// <param name="Kind">none (only shifts added by hand), weekly (the same days each week) or rotating.</param>
/// <param name="Days">Weekly: 0 Sunday to 6 Saturday.</param>
/// <param name="On">Rotating: shifts in a row, then <paramref name="Off"/> days off, over and over from <paramref name="First"/> (yyyy-MM-dd).</param>
/// <param name="DaysOff">Days (yyyy-MM-dd) whose shift isn't worked: holiday, or off sick.</param>
/// <param name="More">Different hours on other days, such as finishing earlier on Fridays.</param>
public sealed record WorkPattern(string Start, string End, string Kind, int[]? Days = null, int On = 0, int Off = 0, string? First = null,
    string[]? DaysOff = null, WorkPattern[]? More = null)
{
    private const int MaxMore = 6;

    private IEnumerable<WorkPattern> All => [this, .. More ?? []];

    public string? Problem() => More is { Length: > MaxMore } ? "That's too many different hours."
        : All.Select(p => p is null ? "Choose the hours." : p.OwnProblem()).FirstOrDefault(p => p is not null);

    private string? OwnProblem() =>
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

    /// <summary>Takes a day off, or goes back to working it. Days off long past are forgotten.</summary>
    public WorkPattern WithDayOff(DateOnly day, bool off)
    {
        var (text, old) = (Text(day), Text(DateOnly.FromDateTime(DateTime.Now).AddYears(-1)));
        var others = (DaysOff ?? []).Where(d => d != text && string.CompareOrdinal(d, old) >= 0);
        return this with { DaysOff = [.. others, .. off ? [text] : Array.Empty<string>()] };
    }

    public bool IsOff(DateOnly day) => DaysOff?.Contains(Text(day)) == true;

    private static string Text(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>The hours someone usually has on that day of the week, or their main ones (as the calendar's "Add shift" does).</summary>
    public (TimeOnly Start, TimeOnly End) HoursOn(DateOnly day)
    {
        var hours = All.FirstOrDefault(p => p.Kind == "weekly" && p.Days?.Contains((int)day.DayOfWeek) == true) ?? this;
        return (Time(hours.Start)!.Value, Time(hours.End)!.Value);
    }

    /// <summary>Whether the pattern has a shift that day, taken off or not.</summary>
    public bool WorksOn(DateOnly day) => All.Any(p => p.HasShift(day));

    private bool HasShift(DateOnly day) => Kind switch
    {
        "weekly" => Days!.Contains((int)day.DayOfWeek),
        "rotating" => day.DayNumber - FirstDay!.Value.DayNumber is >= 0 and var since && since % (On + Off) < On,
        _ => false,
    };

    /// <summary>The shifts starting from one day to another, on the household's clock.</summary>
    public IEnumerable<(DateTime Start, DateTime End)> Shifts(DateOnly from, DateOnly to)
    {
        for (var day = from; day <= to; day = day.AddDays(1))
        {
            if (IsOff(day)) continue;
            foreach (var pattern in All.Where(p => p.HasShift(day)))
            {
                var (start, end) = (Time(pattern.Start)!.Value, Time(pattern.End)!.Value);
                yield return (RealTime(day.ToDateTime(start)), RealTime((end > start ? day : day.AddDays(1)).ToDateTime(end)));
            }
        }
    }

    /// <summary>The hour the clocks skip in spring doesn't exist: use the one after.</summary>
    private static DateTime RealTime(DateTime wall) => TimeZoneInfo.Local.IsInvalidTime(wall) ? wall.AddHours(1) : wall;
}
