using System.Globalization;
using GrevOS.Agent;
using GrevOS.Agent.Calendar;
using GrevOS.Agent.Data;
using GrevOS.Agent.Organiser;

public static partial class AgentHost
{
    private static void MapOrganiserApi(RouteGroupBuilder api)
    {
        // ---- lists ----
        api.MapGet("/lists", (HttpRequest http, OrganiserService o, MemberSessions sessions) => Results.Ok(o.GetLists(sessions.Who(http))));

        api.MapPost("/lists", (NewListRequest request, HttpRequest http, OrganiserService o, MemberSessions sessions) =>
        {
            var error = ValidateName(request.Name, "List name");
            if (error is not null) return Problem(error);
            var viewer = sessions.Who(http);
            if (request.Private && viewer is null) return Problem("Unlock as yourself to make something private.");
            var icon = string.IsNullOrWhiteSpace(request.Icon) || request.Icon.Length > 8 ? "📝" : request.Icon;
            return Results.Ok(o.AddList(request.Name!.Trim(), icon, request.Private ? viewer : null));
        });

        // Everything about one list: someone else's private list answers as if it isn't there.
        var one = api.MapGroup("/lists/{id}").AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext.Request;
            var services = context.HttpContext.RequestServices;
            var viewer = services.GetRequiredService<MemberSessions>().Who(http);
            return services.GetRequiredService<OrganiserService>().ListExists((string)http.RouteValues["id"]!, viewer) ? await next(context) : Results.NotFound();
        });

        one.MapDelete("", (string id, OrganiserService o) => o.RemoveList(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        one.MapPost("/share", (string id, OrganiserService o) => { o.ShareList(id); return Results.Ok(new { shared = true }); });

        one.MapGet("/items", (string id, OrganiserService o) => Results.Ok(o.GetItems(id)));

        one.MapGet("/usual", (string id, OrganiserService o) => Results.Ok(o.Usual(id)));

        one.MapPost("/put-away", (string id, MemberAction request, GrevOS.Agent.Kitchen.MealShopping meals) =>
            Results.Ok(new { put = meals.PutAway(id, request.MemberId) }));

        one.MapPost("/items", (string id, NewItemRequest request, OrganiserService o, HomeStore store) =>
        {
            if (string.IsNullOrWhiteSpace(request.Text)) return Problem("Type what to add.");
            if (request.Text.Trim().Length > 120) return Problem("Keep it to 120 characters or fewer.");
            if (MemberProblem(request.MemberId, store) is { } problem) return problem;
            return Results.Ok(o.AddItem(id, request.Text.Trim(), request.MemberId));
        });

        one.MapPost("/items/{itemId}/toggle", (string id, string itemId, MemberAction request, OrganiserService o) =>
            o.ToggleItem(id, itemId, request.MemberId) is { } item ? Results.Ok(item) : Results.NotFound());

        one.MapPut("/items/{itemId}", (string id, string itemId, NewItemRequest request, OrganiserService o) =>
        {
            if (string.IsNullOrWhiteSpace(request.Text)) return Problem("Type what it should say.");
            if (request.Text.Trim().Length > 120) return Problem("Keep it to 120 characters or fewer.");
            return o.RenameItem(id, itemId, request.Text.Trim()) switch { null => Results.NotFound(), false => Problem("That's already on the list."), _ => Results.Ok(new { saved = true }) };
        });

        // A code for a phone to open the list with (none when the tablet isn't on the home Wi-Fi).
        one.MapPost("/phone", (string id, PhoneLists phones, AgentOptions options, GrevOS.Agent.SystemServices.RemoteService remote) =>
        {
            if (options.DotsPort <= 0 || remote.Get().Address is not { } at) return Results.Ok(new { url = (string?)null, expires = (DateTimeOffset?)null });
            var (code, expires) = phones.Start(id);
            return Results.Ok(new { url = (string?)$"http://{at}:{options.DotsPort}/dots/list/{code}", expires = (DateTimeOffset?)expires });
        });

        one.MapDelete("/items/{itemId}", (string id, string itemId, OrganiserService o) =>
            o.RemoveItem(id, itemId) ? Results.Ok(new { removed = true }) : Results.NotFound());

        one.MapPost("/clear-done", (string id, OrganiserService o) => Results.Ok(new { removed = o.ClearDone(id) }));

        // ---- chores ----
        api.MapGet("/chores", (string? day, OrganiserService o) =>
            ParseDayOrToday(day) is { } d ? Results.Ok(o.GetChoresFor(d)) : Problem("Day must look like 2026-12-02."));

        // Chores made before, to make again.
        api.MapGet("/chores/made", (OrganiserService o) => Results.Ok(o.ChoresMade()));

        api.MapDelete("/chores/made/{id}", (string id, OrganiserService o) => o.ForgetMade(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        api.MapPost("/chores", (NewChoreRequest request, OrganiserService o, HomeStore store) => SaveChore("", request, o, store));

        // ---- routines: chores with steps, which everyone they're for has their own of ----
        api.MapGet("/routines", (OrganiserService o) => Results.Ok(o.GetRoutines()));

        api.MapPost("/routines", (RoutineRequest request, OrganiserService o, HomeStore store, CalendarService calendar) => SaveRoutine("", request, o, store, calendar));

        api.MapPut("/routines/{id}", (string id, RoutineRequest request, OrganiserService o, HomeStore store, CalendarService calendar) =>
            o.GetRoutines().Any(r => r.Id == id) ? SaveRoutine(id, request, o, store, calendar) : Results.NotFound());

        // A chore added on the calendar changes there too.
        api.MapPut("/chores/{id}", (string id, NewChoreRequest request, OrganiserService o, HomeStore store, CalendarService calendar) =>
        {
            if (!o.ChoreExists(id)) return Results.NotFound();
            var saved = SaveChore(id, request, o, store);
            if (saved is IValueHttpResult { Value: Chore chore } && calendar.GetLocalEvent(id) is { Details: { } details } ev)
            {
                var start = ev.AllDay ? ev.Start : ev.Start.ToLocalTime();
                var days = chore.Days ?? [];
                if (chore.Anytime)
                {
                    calendar.DeleteLocalEvent(id); // events have a day, so it's only on the chores page now
                    return saved;
                }
                var move = chore.DueDay is not null ? ParseDayOrToday(chore.DueDay)!.Value.DayNumber - DateOnly.FromDateTime(start).DayNumber
                    : days.Select(d => (d - (int)start.DayOfWeek + 7) % 7).DefaultIfEmpty().Min();
                DateTime Move(DateTime time) => ev.AllDay ? time.AddDays(move) : time.ToLocalTime().AddDays(move).ToUniversalTime();
                calendar.SaveLocalEvent(ev with
                {
                    Title = chore.Title, MemberId = chore.MemberId, Start = Move(ev.Start), End = Move(ev.End),
                    Repeat = chore.Repeat == "once" ? null : days.Count > 1 ? "days:" + string.Join(',', days) : chore.Repeat, Details = details with { Points = chore.Points, People = chore.People?.ToList() },
                });
            }
            return saved;
        });

        api.MapDelete("/chores/{id}", (string id, bool? keepPoints, OrganiserService o, CalendarService calendar) =>
        {
            if (!o.RemoveChore(id, keepPoints)) return Results.NotFound();
            calendar.DeleteLocalEvent(id); // one added on the calendar is there too
            return Results.Ok(new { removed = true });
        });

        api.MapPost("/chores/{id}/toggle", (string id, ChoreToggleRequest request, OrganiserService o, HomeStore store) =>
        {
            if (ParseDayOrToday(request.Day) is not { } day) return Problem("Day must look like 2026-12-02.");
            if (o.GetChoresFor(day).FirstOrDefault(c => c.Id == id) is not { } chore) return Results.NotFound();
            var who = request.Members ?? (request.MemberId is { } one ? [one] : []);
            if (chore.Routine is not null)
                return who.Count != 1 ? Problem("Choose whose routine it is.") : o.ToggleRoutine(id, day, who[0]) is { } tick ? Results.Ok(tick) : Results.NotFound();
            if (WhoProblem(who, chore.For, store) is { } problem) return problem;
            if (who.Count > 1 && chore.Share is null) return Problem("Only one person can do that chore.");
            if (chore.Share == "choose" && request.Points is { } points && (points.Count != who.Count || points.Any(p => p < 0) || points.Sum() > chore.Points))
                return Problem($"Share out up to {chore.Points} points.");
            return Results.Ok(new { done = o.ToggleChore(id, day, who, request.Points) });
        });

        // Someone picks up a chore that's anyone's, or puts it back.
        api.MapPost("/chores/{id}/pick", (string id, ChoreToggleRequest request, OrganiserService o, HomeStore store) =>
        {
            if (ParseDayOrToday(request.Day) is not { } day) return Problem("Day must look like 2026-12-02.");
            if (o.GetChoresFor(day).FirstOrDefault(c => c.Id == id) is not { } chore) return Results.NotFound();
            if (request.MemberId is null) return Problem("Choose who's doing it.");
            if (WhoProblem([request.MemberId], chore.For, store) is { } problem) return problem;
            if (chore.MemberId is not null || chore.People is not null) return Problem("That chore is already someone's job.");
            o.PickChore(chore, day, request.MemberId);
            return Results.Ok(new { saved = true });
        });

        // Points for the day, week (Monday to Sunday), month or year containing the given day, for all time, or between two days (2026-12-01..2026-12-05); or what one person's are for.
        api.MapGet("/chores/points", (string? day, string? period, string? memberId, OrganiserService o) =>
        {
            if (ParseDayOrToday(day) is not { } d) return Problem("Day must look like 2026-12-02.");
            var monday = d.AddDays(-(((int)d.DayOfWeek + 6) % 7));
            var month = new DateOnly(d.Year, d.Month, 1);
            (DateOnly From, DateOnly To)? days = period switch
            {
                "day" => (d, d),
                null or "week" => (monday, monday.AddDays(6)),
                "month" => (month, month.AddMonths(1).AddDays(-1)),
                "year" => (new DateOnly(d.Year, 1, 1), new DateOnly(d.Year, 12, 31)),
                "all" => (DateOnly.MinValue, DateOnly.MaxValue),
                _ => period.Split("..") is [{ Length: > 0 } first, { Length: > 0 } last] && ParseDayOrToday(first) is { } from && ParseDayOrToday(last) is { } to ? (from, to) : null,
            };
            if (days is not { } between) return Problem("Choose day, week, month, year, all or two days.");
            return memberId is null ? Results.Ok(o.GetPoints(between.From, between.To)) : Results.Ok(o.GetEarned(memberId, between.From, between.To));
        });

        api.MapDelete("/chores/{id}/points", (string id, string? day, string? memberId, OrganiserService o) =>
            ParseDayOrToday(day) is { } d && memberId is not null && o.RemoveEarned(id, d, memberId) ? Results.Ok(new { removed = true }) : Results.NotFound());

        // ---- meals ----
        api.MapGet("/meals", (string? from, int? days, OrganiserService o) =>
            ParseDayOrToday(from) is { } d ? Results.Ok(o.GetMeals(d, Math.Clamp(days ?? 7, 1, 42))) : Problem("Day must look like 2026-12-02."));

        api.MapPut("/meals", (MealRequest request, OrganiserService o) =>
        {
            if (ParseDayOrToday(request.Day) is not { } day || request.Day is null) return Problem("Choose the day.");
            if (!OrganiserService.MealSlots.Contains(request.Slot)) return Problem("Meal must be breakfast, lunch or dinner.");
            if (request.Text is { Length: > 120 }) return Problem("Keep it to 120 characters or fewer.");
            o.SetMeal(day, request.Slot!, request.Text);
            return Results.Ok(new { day = request.Day, slot = request.Slot, text = request.Text?.Trim() ?? "" });
        });
    }

    private static IResult SaveChore(string id, NewChoreRequest request, OrganiserService o, HomeStore store)
    {
        if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Trim().Length > 80) return Problem("Give the chore a short name.");
        static string? Text(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        var treat = Text(request.Treat);
        var category = Text(request.Category);
        if (treat is { Length: > 60 } || category is { Length: > 60 }) return Problem("Keep the treat and the category to 60 characters or fewer.");
        if (request.Points is < 0 or > 100) return Problem("Points must be 100 or fewer.");
        if (request.Points == 0 && treat is null) return Problem("Give the chore some points or a treat.");
        if (!OrganiserService.ChoreRepeats.Contains(request.Repeat)) return Problem("Choose how often it's done.");
        var days = request.Days?.Distinct().ToList();
        if (request.Times is { } times && OrganiserService.MostTimes.TryGetValue(request.Repeat!, out var most) && (times < 1 || times > most)) return Problem($"Choose from 1 to {most} times.");
        if (request.Repeat == "weekly" && request.Times is null && (days is not { Count: > 0 } || days.Any(d => d is < 0 or > 6))) return Problem("Choose the days of the week.");
        if (ParseDayOrToday(request.Day) is not { } due) return Problem("Choose the day.");
        if (request.For is not (null or "child" or "adult")) return Problem("Choose who it's for.");
        if (request.Share is not (null or "each" or "split" or "choose")) return Problem("Choose how the points are shared.");
        var rota = request.Rota?.Distinct().ToList();
        if (rota is { Count: > 12 }) return Problem("Choose who takes turns from the family.");
        var people = request.People?.Distinct().ToList();
        if (people is { Count: > 12 }) return Problem("Choose whose job it is from the family.");
        if (WhoProblem(people ?? [], request.For, store) is { } wrong) return wrong;
        if (WhoProblem([.. rota ?? [], .. request.MemberId is { } one ? new[] { one } : []], request.For, store) is { } problem) return problem;
        return Results.Ok(o.SaveChore(new Chore(id, request.Title.Trim(), request.Points, request.Repeat!, request.MemberId, days,
            due.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), rota, treat, category, request.For, request.Share, request.Times, people)));
    }

    private static IResult SaveRoutine(string id, RoutineRequest request, OrganiserService o, HomeStore store, CalendarService calendar)
    {
        if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Trim().Length > 80) return Problem("Give the routine a short name.");
        if (request.Points is < 0 or > 100) return Problem("Points must be 100 or fewer.");
        if (request.Repeat is not ("daily" or "weekly" or "fortnightly" or "monthly" or "yearly")) return Problem("Choose how often it's done.");
        var days = request.Days?.Distinct().Order().ToList() ?? [];
        if (request.Repeat == "weekly" && (days.Count == 0 || days.Any(d => d is < 0 or > 6))) return Problem("Choose the days of the week.");
        if (ParseDayOrToday(request.Day) is not { } due) return Problem("Choose the day.");
        var people = request.People?.Distinct().ToList() ?? [];
        if (WhoProblem(people, null, store) is { } problem) return problem;
        var steps = request.Steps?.Select(s => s.Trim()).Where(s => s.Length > 0).ToList() ?? [];
        if (steps.Count > 30 || steps.Any(s => s.Length > 80)) return Problem("Use 30 steps or fewer, with short names.");
        if (request.Emoji is { Length: > 16 }) return Problem("Choose a picture.");
        if (request.Time is not null && !TimeOnly.TryParseExact(request.Time, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) return Problem("Choose the time.");
        if (request.Minutes is < 5 or > 720) return Problem("It can last up to 12 hours.");
        var streaks = request.Streaks?.Select(s => s with { Treat = string.IsNullOrWhiteSpace(s.Treat) ? null : s.Treat.Trim() }).OrderBy(s => s.Times).ToList() ?? [];
        if (streaks.Count > 10 || streaks.Any(s => s.Times is < 2 or > 365 || s.Points is < 0 or > 1000 || s.Treat is { Length: > 60 })) return Problem("A streak is 2 to 365 in a row, for up to 1000 points.");
        if (streaks.Any(s => s.Points == 0 && s.Treat is null)) return Problem("Give each streak some points or a treat.");

        var saved = o.SaveChore(new Chore(id, request.Title.Trim(), request.Points, request.Repeat, people.Count == 1 ? people[0] : null, days,
            due.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), People: people.Count > 1 ? people : null,
            Routine: new Routine(steps, request.Emoji, request.Time, request.Minutes, request.Calendar, streaks)));
        var old = calendar.GetLocalEvent(saved.Id);
        if (!request.Calendar)
        {
            if (old is not null) calendar.DeleteLocalEvent(saved.Id);
            return Results.Ok(saved);
        }
        // On the calendar from when it was first put there, so the days before stay.
        var first = old is null ? DateOnly.FromDateTime(DateTime.Now) : DateOnly.FromDateTime(old.AllDay ? old.Start : old.Start.ToLocalTime());
        if (saved.DueDay is not null) first = due;
        else if (saved.Days is { } on) while (!on.Contains((int)first.DayOfWeek)) first = first.AddDays(1);
        var allDay = request.Time is null;
        var start = first.ToDateTime(allDay ? TimeOnly.MinValue : TimeOnly.ParseExact(request.Time!, "HH:mm", CultureInfo.InvariantCulture));
        if (!allDay) start = DateTime.SpecifyKind(start, DateTimeKind.Local).ToUniversalTime();
        calendar.SaveLocalEvent((old ?? new LocalEvent(saved.Id, "", false, start, start, null, null, null, null)) with
        {
            Title = saved.Title, AllDay = allDay, Start = start, End = allDay ? start.AddDays(1) : start.AddMinutes(request.Minutes), MemberId = saved.MemberId,
            Repeat = saved.Days is { } each ? "days:" + string.Join(',', each) : saved.Repeat,
            Details = (old?.Details ?? new EventDetails()) with { Kind = "chore", People = saved.People?.ToList(), Points = saved.Points },
        });
        return Results.Ok(saved);
    }

    /// <summary>Whether these members are in the family, and a chore that's only for children or adults is for them.</summary>
    private static IResult? WhoProblem(IReadOnlyList<string> who, string? only, HomeStore store)
    {
        foreach (var id in who)
        {
            if (store.GetMember(id) is not { } member) return Problem("That family member was not found.");
            if (only is not null && (member.Role == "child") != (only == "child")) return Problem(only == "child" ? "That chore is only for children." : "That chore is only for adults.");
        }
        return who.Distinct().Count() == who.Count ? null : Problem("Choose each person once.");
    }

    private static IResult? MemberProblem(string? memberId, HomeStore store) =>
        memberId is not null && store.GetMember(memberId) is null ? Problem("That family member was not found.") : null;

    private static DateOnly? ParseDayOrToday(string? value) =>
        string.IsNullOrWhiteSpace(value) ? DateOnly.FromDateTime(DateTime.Now)
        : DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}

public sealed record NewListRequest(string? Name, string? Icon, bool Private = false);
public sealed record NewItemRequest(string? Text, string? MemberId);
public sealed record MemberAction(string? MemberId);
public sealed record NewChoreRequest(string? Title, string? MemberId, int Points, string? Repeat, List<int>? Days, string? Day, List<string>? Rota = null, string? Treat = null,
    string? Category = null, string? For = null, string? Share = null, int? Times = null, List<string>? People = null);
/// <param name="Members">Everyone who did it, when that's more than one.</param>
public sealed record ChoreToggleRequest(string? Day, string? MemberId, List<string>? Members = null, List<int>? Points = null);
/// <param name="People">Who it's for; none for everyone.</param>
/// <param name="Day">The first day of one every two weeks, month or year.</param>
public sealed record RoutineRequest(string? Title, int Points, string? Repeat, List<int>? Days, string? Day, List<string>? People, List<string>? Steps, string? Emoji, string? Time,
    int Minutes = 30, bool Calendar = false, List<StreakReward>? Streaks = null);
public sealed record MealRequest(string? Day, string? Slot, string? Text);
