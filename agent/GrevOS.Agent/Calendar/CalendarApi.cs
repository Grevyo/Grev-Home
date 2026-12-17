using System.Globalization;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Files;
using GrevOS.Agent.Organiser;

public static partial class AgentHost
{
    private const int MaxRangeDays = 400; // a year on the calendar

    private static void MapCalendarApi(RouteGroupBuilder api)
    {
        var calendar = api.MapGroup("/calendar");

        // Occurrences between two instants (ISO 8601). Defaults: from yesterday, for two weeks.
        calendar.MapGet("/events", (string? from, string? to, HttpRequest http, CalendarService service, HomeDates dates, MemberSessions sessions) =>
        {
            var fromUtc = ParseInstant(from) ?? DateTime.UtcNow.Date.AddDays(-1);
            var toUtc = ParseInstant(to) ?? fromUtc.AddDays(15);
            if (toUtc <= fromUtc) return Problem("The end of the range must be after its start.");
            if ((toUtc - fromUtc).TotalDays > MaxRangeDays) return Problem($"Ask for {MaxRangeDays} days or fewer at a time.");
            var events = service.GetEvents(fromUtc, toUtc, sessions.Who(http));
            return Results.Ok(CalendarService.InOrder(events.Concat(dates.Between(DateOnly.FromDateTime(fromUtc.ToLocalTime()), DateOnly.FromDateTime(toUtc.ToLocalTime().AddTicks(-1)), events))));
        });

        calendar.MapPost("/events", (EventRequest request, HttpRequest http, CalendarService service, OrganiserService organiser, HomeStore store, MemberSessions sessions) =>
        {
            var (ev, error) = ValidateEvent(request, "", store, sessions.Who(http));
            return error is not null ? Problem(error) : Results.Ok(SaveEvent(ev!, service, organiser));
        });

        // One event made on the screen, as stored (a repeating event's first date, not one occurrence).
        calendar.MapGet("/events/{id}", (string id, HttpRequest http, CalendarService service, MemberSessions sessions) =>
            service.GetLocalEvent(id, sessions.Who(http)) is { } ev
                ? Results.Ok(new
                {
                    ev.Id, ev.Title, ev.AllDay, ev.MemberId, ev.Location, ev.Notes, ev.Repeat, ev.Shift, ev.Colour, ev.Details, Private = ev.PrivateTo is not null,
                    Start = ev.AllDay ? ev.Start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : ev.Start.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                    End = ev.AllDay ? ev.End.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : ev.End.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                })
                : Results.NotFound());

        calendar.MapPut("/events/{id}", (string id, EventRequest request, HttpRequest http, CalendarService service, OrganiserService organiser, HomeStore store, MemberSessions sessions) =>
        {
            if (service.GetLocalEvent(id, sessions.Who(http)) is null) return Results.NotFound();
            var (ev, error) = ValidateEvent(request, id, store, sessions.Who(http));
            return error is not null ? Problem(error) : Results.Ok(SaveEvent(ev!, service, organiser));
        });

        calendar.MapDelete("/events/{id}", (string id, HttpRequest http, CalendarService service, OrganiserService organiser, MemberSessions sessions) =>
        {
            if (service.GetLocalEvent(id, sessions.Who(http)) is null || !service.DeleteLocalEvent(id)) return Results.NotFound();
            organiser.OffCalendar(id);
            return Results.Ok(new { removed = true });
        });

        // Deleted by accident: back as it was, for a day after.
        calendar.MapPost("/events/{id}/restore", (string id, HttpRequest http, CalendarService service, OrganiserService organiser, MemberSessions sessions) =>
        {
            if (service.DeletedEvent(id, sessions.Who(http)) is not { } ev) return Results.NotFound();
            SaveEvent(ev, service, organiser);
            service.RestoreDetails(id);
            return Results.Ok(new { restored = true });
        });

        // Someone in two places, or a child nobody's free to take.
        calendar.MapGet("/clashes", (string? from, string? to, HttpRequest http, Clashes clashes, MemberSessions sessions) =>
        {
            var fromUtc = ParseInstant(from) ?? DateTime.UtcNow;
            var toUtc = ParseInstant(to) ?? fromUtc.AddDays(7);
            return toUtc <= fromUtc || (toUtc - fromUtc).TotalDays > 45 ? Problem("Ask for 45 days or fewer.") : Results.Ok(clashes.Between(fromUtc, toUtc, sessions.Who(http)));
        });

        calendar.MapPost("/clashes/fine", (ClashRequest request, HttpRequest http, CalendarService service, MemberSessions sessions) =>
        {
            if (OneDay(request, http, service, sessions) is not { } ev) return Results.NotFound();
            service.SayFine(ev.Id);
            return Results.Ok(new { fine = true });
        });

        // Who's taking them, that day or every time. Nobody: not decided.
        calendar.MapPut("/taking", (ClashRequest request, HttpRequest http, CalendarService service, HomeStore store, MemberSessions sessions) =>
        {
            if (OneDay(request, http, service, sessions) is not { Shift: false } ev) return Results.NotFound();
            if (request.MemberId is { } who && store.GetMember(who) is null) return Problem("That person was not found.");
            if (request.Always) service.SetTaking(ev.Id, null); // that day goes by the rest
            service.SetTaking(request.Always ? ev.EventId : ev.Id, request.MemberId);
            return Results.Ok(new { request.MemberId });
        });

        // People who aren't on this screen, to choose for events.
        calendar.MapGet("/people", (CalendarService service) => Results.Ok(service.GetPeople()));

        calendar.MapPut("/people", (PersonRequest request, CalendarService service) =>
        {
            if ((ValidateName(request.Name, "Name") ?? ValidateColour(request.Colour)) is { } error) return Problem(error);
            if (!CalendarService.PeopleGroups.Contains(request.Group)) return Problem("Choose family, friends, work, school or other.");
            if (request.Was is not null && !service.GetPeople().Any(p => p.Name.Equals(request.Was, StringComparison.OrdinalIgnoreCase))) return Results.NotFound();
            var person = new SavedPerson(request.Name!.Trim(), request.Colour!, request.Group!);
            return service.SavePerson(person, request.Was) ? Results.Ok(person) : Problem($"{person.Name} is already on the list.");
        });

        calendar.MapDelete("/people", (string name, CalendarService service) =>
            service.RemovePerson(name) ? Results.Ok(new { removed = true }) : Results.NotFound());

        // Someone is off sick, didn't go or can't go, on one day of an event, a shift or school. No reason: they're going after all.
        calendar.MapPut("/absences", (AbsenceRequest request, HttpRequest http, CalendarService service, HomeStore store, MemberSessions sessions) =>
        {
            if (request.Why is not null && !CalendarService.AbsenceReasons.Contains(request.Why)) return Problem("Choose sick, didn't attend, can't attend, leave or bank holiday.");
            if (ParseInstant(request.Start) is not { } start || service.GetEvents(start.AddDays(-1), start.AddDays(1), sessions.Who(http)).FirstOrDefault(e => e.Id == request.EventId) is not { } ev) return Results.NotFound();
            if (request.Why is "leave" or "bank" && !ev.Shift) return Problem("Leave and bank holidays are for work and school days.");
            if (request.MemberId is { } who && store.GetMember(who) is null && ev.Guests?.Any(g => "guest:" + g.Name == who) != true) return Problem("That person was not found.");
            service.SetAbsence(request.EventId!, request.MemberId ?? "", request.Why);
            return Results.Ok(new { request.Why });
        });

        // Several days or people at once: a week's leave, or everyone off on a bank holiday.
        calendar.MapPut("/time-off", (TimeOffRequest request, HttpRequest http, TimeOff timeOff, HomeStore store, MemberSessions sessions) =>
        {
            if (request.Why is not null && !CalendarService.AbsenceReasons.Contains(request.Why)) return Problem("Choose why.");
            if (request.To < request.From || request.To.DayNumber - request.From.DayNumber > 366) return Problem("Choose the first and last day, up to a year.");
            if (request.People is not { Count: > 0 } people || people.Any(p => store.GetMember(p) is null)) return Problem("Choose who it's for.");
            return Results.Ok(new { changed = timeOff.Mark(request.From, request.To, people, request.Why, request.BankDays ?? [], sessions.Who(http)) });
        });

        calendar.MapGet("/leave", (TimeOff timeOff) => Results.Ok(timeOff.Left(DateOnly.FromDateTime(DateTime.Now))));

        // Your own, or anyone's for an admin. No days: not counted any more.
        calendar.MapPut("/leave/{grevId}", (string grevId, LeaveRequest request, HttpRequest http, TimeOff timeOff, HomeStore store, MemberSessions sessions) =>
        {
            if (sessions.Who(http) is not { } who || (who != grevId && store.GetMember(who) is not { IsAdmin: true })) return Problem("Lock the screen and unlock as yourself first.", StatusCodes.Status403Forbidden);
            if (store.GetMember(grevId) is null) return Results.NotFound();
            if (request.Days is { } days && (days is < 0.5 or > 366 || days * 2 % 1 != 0)) return Problem("Choose how many days, in halves.");
            if (request.Month is < 1 or > 12) return Problem("Choose the month it starts in.");
            timeOff.SetAllowance(grevId, request.Days is { } n ? new LeaveAllowance(n, request.Month, request.Bank) : null);
            return Results.Ok(timeOff.Left(DateOnly.FromDateTime(DateTime.Now)));
        });

        // Only offered when a work or school day is marked: they're never put on the calendar.
        calendar.MapGet("/bank-holidays", async (BankHolidays holidays, CancellationToken ct) => Results.Ok(new { holidays.Nation, Days = await holidays.DaysAsync(ct) }));

        calendar.MapPut("/bank-holidays", (NationRequest request, BankHolidays holidays) =>
        {
            if (!BankHolidays.Nations.Contains(request.Nation)) return Problem("Choose England and Wales, Scotland or Northern Ireland.");
            holidays.Nation = request.Nation!;
            return Results.Ok(new { holidays.Nation });
        });

        // ---- calendar links ----

        calendar.MapGet("/sources", (HttpRequest http, CalendarService service, MemberSessions sessions) => Results.Ok(service.GetSources(sessions.Who(http))));

        // Only your own calendar can be made private: a family one stays for everyone.
        calendar.MapPut("/sources/{id}/private", (string id, PrivateRequest request, HttpRequest http, CalendarService service, MemberSessions sessions) =>
        {
            var viewer = sessions.Who(http);
            if (service.GetSources(viewer).FirstOrDefault(s => s.Id == id) is not { } source) return Results.NotFound();
            if (request.Private && (viewer is null || source.MemberId != viewer)) return Problem("Only your own calendar can be made private.", StatusCodes.Status403Forbidden);
            service.SetSourcePrivate(id, request.Private ? viewer : null);
            return Results.Ok(new { request.Private });
        });

        calendar.MapPut("/sources/{id}/colour", (string id, ColourRequest request, HttpRequest http, CalendarService service, MemberSessions sessions) =>
        {
            if (service.GetSources(sessions.Who(http)).All(s => s.Id != id)) return Results.NotFound();
            if (request.Colour is not null && ValidateColour(request.Colour) is { } error) return Problem(error);
            service.SetSourceColour(id, request.Colour);
            return Results.Ok(new { request.Colour });
        });

        // Calendar files (.ics) on a USB stick that is plugged in.
        calendar.MapGet("/files", (FilesService files) => Results.Ok(files.CalendarFiles()));

        calendar.MapPost("/files", async (CalendarFileRequest request, HttpRequest http, CalendarService service, FilesService files, HomeStore store, MemberSessions sessions, CancellationToken ct) =>
        {
            if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return Problem("That family member was not found.");
            if (files.CalendarFiles().All(f => f.Root != request.Root || f.Path != request.Path) || files.Resolve(request.Root!, request.Path) is not { } path)
                return Problem("That file isn't there any more. Is the USB stick still plugged in?");
            string text;
            try
            {
                if (new FileInfo(path).Length > CalendarService.MaxFeedBytes) return Problem("That calendar is too big (over 5 MB).");
                text = await File.ReadAllTextAsync(path, ct);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return Problem("That file couldn't be read."); }
            if (!text.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase)) return Problem("That file isn't a calendar.");
            var name = Ics.About(text, "X-WR-CALNAME", "NAME") ?? Path.GetFileNameWithoutExtension(path);
            return Results.Ok(await service.ImportFileAsync(name[..Math.Min(40, name.Length)], $"{request.Root}/{request.Path}", text, request.MemberId, sessions.Who(http), ct));
        });

        calendar.MapPost("/sources", async (SourceRequest request, CalendarService service, HomeStore store, CancellationToken ct) =>
        {
            var error = ValidateName(request.Name, "Calendar name");
            if (error is not null) return Problem(error);
            var url = CalendarService.NormaliseUrl(request.Url);
            if (url is null) return Problem("Paste the calendar's secret iCal address (it starts with https:// or webcal://).");
            if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return Problem("That family member was not found.");
            return Results.Ok(await service.AddSourceAsync(request.Name!.Trim(), url, request.MemberId, ct));
        });

        calendar.MapPost("/sources/{id}/sync", async (string id, HttpRequest http, CalendarService service, MemberSessions sessions, CancellationToken ct) =>
        {
            var viewer = sessions.Who(http);
            if (service.GetSources(viewer).All(s => s.Id != id)) return Results.NotFound();
            await service.SyncAsync(id, ct);
            return Results.Ok(service.GetSources(viewer).First(s => s.Id == id));
        });

        // ---- signed-in accounts, whose events can be changed here ----

        calendar.MapGet("/accounts", (CalendarAccountService accounts) => Results.Ok(new { available = accounts.Available(), status = accounts.Status }));

        calendar.MapPost("/accounts/{kind}", (string kind, AccountRequest request, HomeStore store, CalendarAccountService accounts, CancellationToken ct) => TryAccount(async () =>
        {
            if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return Problem("That family member was not found.");
            switch (kind)
            {
                case "icloud":
                    if (string.IsNullOrWhiteSpace(request.User) || string.IsNullOrWhiteSpace(request.Password)) return Problem("Enter the Apple Account email and an app-specific password.");
                    var added = await accounts.AddICloudAsync(request.User.Trim(), request.Password.Trim(), request.MemberId, ct);
                    return Results.Ok(new SignInStatus("done", $"Connected: {added} calendar{(added == 1 ? "" : "s")}."));
                case "google":
                    accounts.StartGoogle(request.MemberId);
                    return Results.Ok(accounts.Status);
                case "outlook":
                    return Results.Ok(await accounts.StartOutlookAsync(request.MemberId, ct));
                default:
                    return Results.NotFound();
            }
        }));

        calendar.MapPost("/sources/{id}/events", (string id, EventRequest request, HttpRequest http, CalendarService service, HomeStore store, MemberSessions sessions, CalendarAccountService accounts, CancellationToken ct) =>
            ChangeRemote(id, request, http, service, store, sessions, ev => accounts.CreateAsync(id, ev, ct)));

        // The event's id is the calendar's own and can hold any character, so it isn't part of the path.
        calendar.MapPut("/sources/{id}/events", (string id, string uid, EventRequest request, HttpRequest http, CalendarService service, HomeStore store, MemberSessions sessions, CalendarAccountService accounts, CancellationToken ct) =>
            ChangeRemote(id, request, http, service, store, sessions, ev => accounts.UpdateAsync(id, uid, ev, ct)));

        calendar.MapDelete("/sources/{id}/events", (string id, string uid, HttpRequest http, CalendarService service, MemberSessions sessions, CalendarAccountService accounts, CancellationToken ct) => TryAccount(async () =>
        {
            if (service.GetSources(sessions.Who(http)).All(s => s.Id != id)) return Results.NotFound();
            await accounts.DeleteAsync(id, uid, ct);
            return Results.Ok(new { removed = true });
        }));

        calendar.MapDelete("/sources/{id}", (string id, HttpRequest http, CalendarService service, MemberSessions sessions) =>
            service.GetSources(sessions.Who(http)).Any(s => s.Id == id) && service.RemoveSource(id) ? Results.Ok(new { removed = true }) : Results.NotFound());
    }

    private static Task<IResult> ChangeRemote(string sourceId, EventRequest request, HttpRequest http, CalendarService service, HomeStore store, MemberSessions sessions, Func<RemoteEvent, Task> change) => TryAccount(async () =>
    {
        var viewer = sessions.Who(http);
        if (service.GetSources(viewer).All(s => s.Id != sourceId)) return Results.NotFound();
        var (ev, error) = ValidateEvent(request, "", store, viewer);
        if (error is not null) return Problem(error);
        if (ev!.Repeat == "fortnightly" || CalendarService.RepeatDays(ev.Repeat) is not null) return Problem("Only events on this screen's calendar can repeat like that.");
        await change(new RemoteEvent(ev.Title, ev.AllDay, ev.Start, ev.End, ev.Location, ev.Repeat, ev.Notes));
        return Results.Ok(new { saved = true });
    });

    private static async Task<IResult> TryAccount(Func<Task<IResult>> action)
    {
        try { return await action(); }
        catch (Exception ex) when (ex is CalendarAccountException or HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return Problem(CalendarAccountService.Explain(ex));
        }
    }

    /// <summary>Saves an event. A chore is on the chores page too, with the same id, to tick off for points.</summary>
    private static CalendarEvent? OneDay(ClashRequest request, HttpRequest http, CalendarService service, MemberSessions sessions) =>
        ParseInstant(request.Start) is { } start ? service.GetEvents(start.AddDays(-1), start.AddDays(1), sessions.Who(http)).FirstOrDefault(e => e.Id == request.EventId) : null;

    private static LocalEvent SaveEvent(LocalEvent ev, CalendarService service, OrganiserService organiser)
    {
        var saved = service.SaveLocalEvent(ev);
        if (saved is { Details.Kind: "chore", PrivateTo: null })
        {
            var day = DateOnly.FromDateTime(saved.AllDay ? saved.Start : saved.Start.ToLocalTime());
            organiser.KeepChore(saved.Id, saved.Title, saved.MemberId, saved.Details.People, saved.Details.Points ?? 1, saved.Repeat, day,
                saved.AllDay ? null : saved.Start.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture), saved.AllDay ? 30 : Math.Clamp((int)(saved.End - saved.Start).TotalMinutes, 5, 720));
        }
        else organiser.OffCalendar(saved.Id, keepPoints: true);
        return saved;
    }

    private static string? DetailsProblem(EventDetails details, EventRequest request, HomeStore store)
    {
        if (details.Kind is not null && !CalendarService.EventKinds.Contains(details.Kind)) return "That kind of event isn't known.";
        if (details.People is { } people && (people.Count > 30 || people.Any(p => store.GetMember(p) is null))) return "That family member was not found.";
        if (details.Guests is { } guests && (guests.Count > 50 || guests.Any(g => string.IsNullOrWhiteSpace(g) || g.Length > 60))) return "A guest's name is too long.";
        if (details.Alerts is { } alerts && (alerts.Count > 10 || alerts.Any(a => a is < -1 or > 1440))) return "Reminders can be up to a day before.";
        if (details.Until is not null && !TryParseDay(details.Until, out _)) return "Choose the last day it repeats.";
        if (details.Points is < 0 or > 100) return "Points must be 100 or fewer.";
        if (details.Kind == "chore" && details.Until is not null) return "A chore repeats until it's removed.";
        if (details.Kind == "chore" && request.Title!.Trim().Length > 80) return "Give the chore a short name.";
        return null;
    }

    private static (LocalEvent? Event, string? Error) ValidateEvent(EventRequest request, string id, HomeStore store, string? viewer)
    {
        if (request.Private && viewer is null) return (null, "Unlock as yourself to make something private.");
        if (string.IsNullOrWhiteSpace(request.Title)) return (null, "Give the event a name.");
        var title = request.Title.Trim();
        if (title.Length > 120) return (null, "The event name must be 120 characters or fewer.");
        if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return (null, "That family member was not found.");
        if (request.Repeat is not null && !CalendarService.CanRepeat(request.Repeat)) return (null, "That isn't a way to repeat.");
        if (request.Details is { } details && DetailsProblem(details, request, store) is { } detailsError) return (null, detailsError);
        if (request.Shift && (request.MemberId is null || request.AllDay || request.Private || request.Repeat is not null)) return (null, "Choose who is working, and the hours.");
        if (request.Colour is not null && ValidateColour(request.Colour) is { } colourError) return (null, colourError);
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
            EmptyToNull(request.Location?.Trim()), EmptyToNull(request.Notes?.Trim()), request.Repeat, request.Private ? viewer : null, request.Shift, request.Colour, request.Details), null);
    }

    private static DateTime? ParseInstant(string? value) =>
        !string.IsNullOrWhiteSpace(value) &&
        DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var parsed)
            ? DateTime.SpecifyKind(parsed, DateTimeKind.Utc) : null;

    private static bool TryParseDay(string? value, out DateTime day) =>
        DateTime.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);
}

/// <param name="EventId">One day of it (CalendarEvent.Id), which starts at <paramref name="Start"/>.</param>
public sealed record TimeOffRequest(DateOnly From, DateOnly To, List<string>? People, string? Why, List<string>? BankDays = null);
public sealed record LeaveRequest(double? Days, int Month = 1, bool Bank = false);
public sealed record NationRequest(string? Nation);
public sealed record AbsenceRequest(string? EventId, string? Start, string? MemberId, string? Why);

public sealed record EventRequest(string? Title, bool AllDay, string? Start, string? End, string? MemberId, string? Location, string? Notes, string? Repeat, bool Private = false, bool Shift = false,
    string? Colour = null, EventDetails? Details = null);
/// <param name="Was">The name of the person to change; null to add someone.</param>
public sealed record PersonRequest(string? Name, string? Colour, string? Group, string? Was = null);
public sealed record ColourRequest(string? Colour);
public sealed record CalendarFileRequest(string? Root, string? Path, string? MemberId);
public sealed record AccountRequest(string? MemberId, string? User, string? Password);
public sealed record PrivateRequest(bool Private);
public sealed record SourceRequest(string? Name, string? Url, string? MemberId);

public sealed record ClashRequest(string? EventId, string? Start, string? MemberId = null, bool Always = false);
