using System.Globalization;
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

        one.MapDelete("/items/{itemId}", (string id, string itemId, OrganiserService o) =>
            o.RemoveItem(id, itemId) ? Results.Ok(new { removed = true }) : Results.NotFound());

        one.MapPost("/clear-done", (string id, OrganiserService o) => Results.Ok(new { removed = o.ClearDone(id) }));

        // ---- chores ----
        api.MapGet("/chores", (string? day, OrganiserService o) =>
            ParseDayOrToday(day) is { } d ? Results.Ok(o.GetChoresFor(d)) : Problem("Day must look like 2026-12-02."));

        api.MapPost("/chores", (NewChoreRequest request, OrganiserService o, HomeStore store) => SaveChore(null, request, o, store));

        // A chore added on the calendar changes there too.
        api.MapPut("/chores/{id}", (string id, NewChoreRequest request, OrganiserService o, HomeStore store, CalendarService calendar) =>
        {
            if (!o.ChoreExists(id)) return Results.NotFound();
            var saved = SaveChore(id, request, o, store);
            if (saved is IValueHttpResult { Value: Chore chore } && calendar.GetLocalEvent(id) is { Details: { } details } ev)
            {
                var start = ev.AllDay ? ev.Start : ev.Start.ToLocalTime();
                var day = chore.DueDay is not null ? ParseDayOrToday(chore.DueDay)!.Value.DayNumber - DateOnly.FromDateTime(start).DayNumber
                    : chore.Weekday is { } weekday ? (weekday - (int)start.DayOfWeek + 7) % 7 : 0;
                DateTime Move(DateTime time) => ev.AllDay ? time.AddDays(day) : time.ToLocalTime().AddDays(day).ToUniversalTime();
                calendar.SaveLocalEvent(ev with
                {
                    Title = chore.Title, MemberId = chore.MemberId, Start = Move(ev.Start), End = Move(ev.End),
                    Repeat = chore.Repeat == "once" ? null : chore.Repeat, Details = details with { Points = chore.Points, People = null },
                });
            }
            return saved;
        });

        api.MapDelete("/chores/{id}", (string id, OrganiserService o, CalendarService calendar) =>
        {
            if (!o.RemoveChore(id)) return Results.NotFound();
            calendar.DeleteLocalEvent(id); // one added on the calendar is there too
            return Results.Ok(new { removed = true });
        });

        api.MapPost("/chores/{id}/toggle", (string id, ChoreToggleRequest request, OrganiserService o, HomeStore store) =>
        {
            if (!o.ChoreExists(id)) return Results.NotFound();
            if (MemberProblem(request.MemberId, store) is { } problem) return problem;
            if (ParseDayOrToday(request.Day) is not { } day) return Problem("Day must look like 2026-12-02.");
            return Results.Ok(new { done = o.ToggleChore(id, day, request.MemberId) });
        });

        // Someone picks up a chore that's anyone's, or (with no member) puts it back.
        api.MapPost("/chores/{id}/pick", (string id, ChoreToggleRequest request, OrganiserService o, HomeStore store) =>
        {
            if (MemberProblem(request.MemberId, store) is { } problem) return problem;
            if (ParseDayOrToday(request.Day) is not { } day) return Problem("Day must look like 2026-12-02.");
            if (o.GetChoresFor(day).FirstOrDefault(c => c.Id == id) is not { } chore) return Results.NotFound();
            if (chore.MemberId is not null && !chore.Picked) return Problem("That chore is already someone's job.");
            o.PickChore(id, day, request.MemberId);
            return Results.Ok(new { picked = request.MemberId is not null });
        });

        // Points for the day, week (Monday to Sunday), month or year containing the given day, or for all time.
        api.MapGet("/chores/points", (string? day, string? period, OrganiserService o) =>
        {
            if (ParseDayOrToday(day) is not { } d) return Problem("Day must look like 2026-12-02.");
            var monday = d.AddDays(-(((int)d.DayOfWeek + 6) % 7));
            var month = new DateOnly(d.Year, d.Month, 1);
            return period switch
            {
                "day" => Results.Ok(o.GetPoints(d, d)),
                null or "week" => Results.Ok(o.GetPoints(monday, monday.AddDays(6))),
                "month" => Results.Ok(o.GetPoints(month, month.AddMonths(1).AddDays(-1))),
                "year" => Results.Ok(o.GetPoints(new DateOnly(d.Year, 1, 1), new DateOnly(d.Year, 12, 31))),
                "all" => Results.Ok(o.GetPoints(DateOnly.MinValue, DateOnly.MaxValue)),
                _ => Problem("Choose day, week, month, year or all."),
            };
        });

        // Treats earned and not had yet.
        api.MapGet("/chores/treats", (OrganiserService o) => Results.Ok(o.GetTreats()));

        api.MapPost("/chores/{id}/treat", (string id, ChoreToggleRequest request, OrganiserService o) =>
            ParseDayOrToday(request.Day) is { } day && o.GiveTreat(id, day) ? Results.Ok(new { given = true }) : Results.NotFound());

        // ---- meals ----
        api.MapGet("/meals", (string? from, int? days, OrganiserService o) =>
            ParseDayOrToday(from) is { } d ? Results.Ok(o.GetMeals(d, Math.Clamp(days ?? 7, 1, 31))) : Problem("Day must look like 2026-12-02."));

        api.MapPut("/meals", (MealRequest request, OrganiserService o) =>
        {
            if (ParseDayOrToday(request.Day) is not { } day || request.Day is null) return Problem("Choose the day.");
            if (!OrganiserService.MealSlots.Contains(request.Slot)) return Problem("Meal must be breakfast, lunch or dinner.");
            if (request.Text is { Length: > 120 }) return Problem("Keep it to 120 characters or fewer.");
            o.SetMeal(day, request.Slot!, request.Text);
            return Results.Ok(new { day = request.Day, slot = request.Slot, text = request.Text?.Trim() ?? "" });
        });
    }

    private static IResult SaveChore(string? id, NewChoreRequest request, OrganiserService o, HomeStore store)
    {
        if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Trim().Length > 80) return Problem("Give the chore a short name.");
        if (MemberProblem(request.MemberId, store) is { } problem) return problem;
        var treat = string.IsNullOrWhiteSpace(request.Treat) ? null : request.Treat.Trim();
        if (treat is { Length: > 60 }) return Problem("Keep the treat to 60 characters or fewer.");
        if (request.Points is < 0 or > 100) return Problem("Points must be 100 or fewer.");
        if (request.Points == 0 && treat is null) return Problem("Give the chore some points or a treat.");
        if (!OrganiserService.ChoreRepeats.Contains(request.Repeat)) return Problem("Repeat must be once, daily or weekly.");
        if (request.Repeat == "weekly" && request.Weekday is not (>= 0 and <= 6)) return Problem("Choose the day of the week.");
        var due = ParseDayOrToday(request.Day);
        if (request.Repeat == "once" && due is null) return Problem("Choose the day.");
        var rota = request.Rota?.Distinct().ToList();
        if (rota is { Count: > 0 } && (rota.Count > 12 || rota.Any(m => store.GetMember(m) is null))) return Problem("Choose who takes turns from the family.");
        return Results.Ok(o.AddChore(request.Title.Trim(), request.MemberId, request.Points, request.Repeat!, request.Weekday,
            due?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), rota, treat, id));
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
public sealed record NewChoreRequest(string? Title, string? MemberId, int Points, string? Repeat, int? Weekday, string? Day, List<string>? Rota = null, string? Treat = null);
public sealed record ChoreToggleRequest(string? Day, string? MemberId);
public sealed record MealRequest(string? Day, string? Slot, string? Text);
