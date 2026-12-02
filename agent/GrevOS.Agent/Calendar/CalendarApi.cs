using System.Globalization;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;

public static partial class AgentHost
{
    private const int MaxRangeDays = 100;

    private static void MapCalendarApi(RouteGroupBuilder api)
    {
        var calendar = api.MapGroup("/calendar");

        // Occurrences between two instants (ISO 8601). Defaults: from yesterday, for two weeks.
        calendar.MapGet("/events", (string? from, string? to, CalendarService service) =>
        {
            var fromUtc = ParseInstant(from) ?? DateTime.UtcNow.Date.AddDays(-1);
            var toUtc = ParseInstant(to) ?? fromUtc.AddDays(15);
            if (toUtc <= fromUtc) return Problem("The end of the range must be after its start.");
            if ((toUtc - fromUtc).TotalDays > MaxRangeDays) return Problem($"Ask for {MaxRangeDays} days or fewer at a time.");
            return Results.Ok(service.GetEvents(fromUtc, toUtc));
        });

        calendar.MapPost("/events", (EventRequest request, CalendarService service, HomeStore store) =>
        {
            var (ev, error) = ValidateEvent(request, "", store);
            return error is not null ? Problem(error) : Results.Ok(service.SaveLocalEvent(ev!));
        });

        // One event made on the screen, as stored (a repeating event's first date, not one occurrence).
        calendar.MapGet("/events/{id}", (string id, CalendarService service) =>
            service.GetLocalEvent(id) is { } ev
                ? Results.Ok(new
                {
                    ev.Id, ev.Title, ev.AllDay, ev.MemberId, ev.Location, ev.Notes, ev.Repeat,
                    Start = ev.AllDay ? ev.Start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : ev.Start.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                    End = ev.AllDay ? ev.End.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : ev.End.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                })
                : Results.NotFound());

        calendar.MapPut("/events/{id}", (string id, EventRequest request, CalendarService service, HomeStore store) =>
        {
            if (service.GetLocalEvent(id) is null) return Results.NotFound();
            var (ev, error) = ValidateEvent(request, id, store);
            return error is not null ? Problem(error) : Results.Ok(service.SaveLocalEvent(ev!));
        });

        calendar.MapDelete("/events/{id}", (string id, CalendarService service) =>
            service.DeleteLocalEvent(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        // ---- calendar links ----

        calendar.MapGet("/sources", (CalendarService service) => Results.Ok(service.GetSources()));

        calendar.MapPost("/sources", async (SourceRequest request, CalendarService service, HomeStore store, CancellationToken ct) =>
        {
            var error = ValidateName(request.Name, "Calendar name");
            if (error is not null) return Problem(error);
            var url = CalendarService.NormaliseUrl(request.Url);
            if (url is null) return Problem("Paste the calendar's secret iCal address (it starts with https:// or webcal://).");
            if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return Problem("That family member was not found.");
            return Results.Ok(await service.AddSourceAsync(request.Name!.Trim(), url, request.MemberId, ct));
        });

        calendar.MapPost("/sources/{id}/sync", async (string id, CalendarService service, CancellationToken ct) =>
        {
            if (service.GetSources().All(s => s.Id != id)) return Results.NotFound();
            await service.SyncAsync(id, ct);
            return Results.Ok(service.GetSources().First(s => s.Id == id));
        });

        calendar.MapDelete("/sources/{id}", (string id, CalendarService service) =>
            service.RemoveSource(id) ? Results.Ok(new { removed = true }) : Results.NotFound());
    }

    private static (LocalEvent? Event, string? Error) ValidateEvent(EventRequest request, string id, HomeStore store)
    {
        if (string.IsNullOrWhiteSpace(request.Title)) return (null, "Give the event a name.");
        var title = request.Title.Trim();
        if (title.Length > 120) return (null, "The event name must be 120 characters or fewer.");
        if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return (null, "That family member was not found.");
        if (request.Repeat is not null && !CalendarService.RepeatOptions.Contains(request.Repeat)) return (null, "Repeat must be daily, weekly, monthly or yearly.");
        if (request.Location is { Length: > 200 } || request.Notes is { Length: > 2000 }) return (null, "The place or notes are too long.");

        DateTime start, end;
        if (request.AllDay)
        {
            if (!TryParseDay(request.Start, out start) || !TryParseDay(request.End, out end)) return (null, "Choose the day.");
            if (end <= start) end = start.AddDays(1);
            if ((end - start).TotalDays > 366) return (null, "An event can last at most a year.");
        }
        else
        {
            if (ParseInstant(request.Start) is not { } s || ParseInstant(request.End) is not { } e) return (null, "Choose the time.");
            if (e < s) return (null, "The event must end after it starts.");
            if ((e - s).TotalDays > 31) return (null, "A timed event can last at most a month. Use an all-day event instead.");
            (start, end) = (s, e);
        }

        return (new LocalEvent(id, title, request.AllDay, start, end, request.MemberId,
            EmptyToNull(request.Location?.Trim()), EmptyToNull(request.Notes?.Trim()), request.Repeat), null);
    }

    private static DateTime? ParseInstant(string? value) =>
        !string.IsNullOrWhiteSpace(value) &&
        DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var parsed)
            ? DateTime.SpecifyKind(parsed, DateTimeKind.Utc) : null;

    private static bool TryParseDay(string? value, out DateTime day) =>
        DateTime.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);
}

public sealed record EventRequest(string? Title, bool AllDay, string? Start, string? End, string? MemberId, string? Location, string? Notes, string? Repeat);
public sealed record SourceRequest(string? Name, string? Url, string? MemberId);
