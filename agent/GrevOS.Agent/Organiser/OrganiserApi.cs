using System.Globalization;
using GrevOS.Agent.Data;
using GrevOS.Agent.Organiser;

public static partial class AgentHost
{
    private static void MapOrganiserApi(RouteGroupBuilder api)
    {
        // ---- lists ----
        api.MapGet("/lists", (OrganiserService o) => Results.Ok(o.GetLists()));

        api.MapPost("/lists", (NewListRequest request, OrganiserService o) =>
        {
            var error = ValidateName(request.Name, "List name");
            if (error is not null) return Problem(error);
            var icon = string.IsNullOrWhiteSpace(request.Icon) || request.Icon.Length > 8 ? "📝" : request.Icon;
            return Results.Ok(o.AddList(request.Name!.Trim(), icon));
        });

        api.MapDelete("/lists/{id}", (string id, OrganiserService o) => o.RemoveList(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        api.MapGet("/lists/{id}/items", (string id, OrganiserService o) => o.ListExists(id) ? Results.Ok(o.GetItems(id)) : Results.NotFound());

        api.MapGet("/lists/{id}/usual", (string id, OrganiserService o) => o.ListExists(id) ? Results.Ok(o.Usual(id)) : Results.NotFound());

        api.MapPost("/lists/{id}/items", (string id, NewItemRequest request, OrganiserService o, HomeStore store) =>
        {
            if (!o.ListExists(id)) return Results.NotFound();
            if (string.IsNullOrWhiteSpace(request.Text)) return Problem("Type what to add.");
            if (request.Text.Trim().Length > 120) return Problem("Keep it to 120 characters or fewer.");
            if (MemberProblem(request.MemberId, store) is { } problem) return problem;
            return Results.Ok(o.AddItem(id, request.Text.Trim(), request.MemberId));
        });

        api.MapPost("/lists/{id}/items/{itemId}/toggle", (string id, string itemId, MemberAction request, OrganiserService o) =>
            o.ToggleItem(id, itemId, request.MemberId) is { } item ? Results.Ok(item) : Results.NotFound());

        api.MapDelete("/lists/{id}/items/{itemId}", (string id, string itemId, OrganiserService o) =>
            o.RemoveItem(id, itemId) ? Results.Ok(new { removed = true }) : Results.NotFound());

        api.MapPost("/lists/{id}/clear-done", (string id, OrganiserService o) =>
            o.ListExists(id) ? Results.Ok(new { removed = o.ClearDone(id) }) : Results.NotFound());

        // ---- chores ----
        api.MapGet("/chores", (string? day, OrganiserService o) =>
            ParseDayOrToday(day) is { } d ? Results.Ok(o.GetChoresFor(d)) : Problem("Day must look like 2026-12-02."));

        api.MapPost("/chores", (NewChoreRequest request, OrganiserService o, HomeStore store) =>
        {
            if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Trim().Length > 80) return Problem("Give the chore a short name.");
            if (MemberProblem(request.MemberId, store) is { } problem) return problem;
            if (request.Points is < 1 or > 20) return Problem("Points must be between 1 and 20.");
            if (!OrganiserService.ChoreRepeats.Contains(request.Repeat)) return Problem("Repeat must be once, daily or weekly.");
            if (request.Repeat == "weekly" && request.Weekday is not (>= 0 and <= 6)) return Problem("Choose the day of the week.");
            var due = ParseDayOrToday(request.Day);
            if (request.Repeat == "once" && due is null) return Problem("Choose the day.");
            var rota = request.Rota?.Distinct().ToList();
            if (rota is { Count: > 0 } && (rota.Count > 12 || rota.Any(m => store.GetMember(m) is null))) return Problem("Choose who takes turns from the family.");
            return Results.Ok(o.AddChore(request.Title.Trim(), request.MemberId, request.Points, request.Repeat!, request.Weekday,
                due?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), rota));
        });

        api.MapDelete("/chores/{id}", (string id, OrganiserService o) => o.RemoveChore(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        api.MapPost("/chores/{id}/toggle", (string id, ChoreToggleRequest request, OrganiserService o, HomeStore store) =>
        {
            if (!o.ChoreExists(id)) return Results.NotFound();
            if (MemberProblem(request.MemberId, store) is { } problem) return problem;
            if (ParseDayOrToday(request.Day) is not { } day) return Problem("Day must look like 2026-12-02.");
            return Results.Ok(new { done = o.ToggleChore(id, day, request.MemberId) });
        });

        // Points for the week (Monday to Sunday) containing the given day.
        api.MapGet("/chores/points", (string? day, OrganiserService o) =>
        {
            if (ParseDayOrToday(day) is not { } d) return Problem("Day must look like 2026-12-02.");
            var monday = d.AddDays(-(((int)d.DayOfWeek + 6) % 7));
            return Results.Ok(o.GetPoints(monday, monday.AddDays(6)));
        });

        // ---- rewards: chore points spent on treats a parent sets up. A parent approves setting them up and each claim. ----
        api.MapGet("/rewards", (OrganiserService o) => Results.Ok(new { rewards = o.GetRewards(), balances = o.GetBalances(), claims = o.GetClaims() }));

        api.MapPost("/rewards", (NewRewardRequest request, OrganiserService o, HomeStore store) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (ValidateName(request.Title, "Reward") is { } error) return Problem(error);
            if (request.Cost is < 1 or > 1000) return Problem("A reward costs 1 to 1000 points.");
            var emoji = string.IsNullOrWhiteSpace(request.Emoji) || request.Emoji.Length > 8 ? "🎁" : request.Emoji;
            return Results.Ok(o.AddReward(request.Title!.Trim(), emoji, request.Cost));
        });

        api.MapPost("/rewards/{id}/remove", (string id, AdminApproval request, OrganiserService o, HomeStore store) =>
            !IsAdminApproved(store, request.AdminGrevId, request.AdminPin) ? Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden)
            : o.RemoveReward(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        api.MapPost("/rewards/{id}/claim", (string id, ClaimRewardRequest request, OrganiserService o, HomeStore store) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("A grown-up needs to approve this.", StatusCodes.Status403Forbidden);
            if (request.MemberId is null || store.GetMember(request.MemberId) is null) return Problem("Choose who is spending their points.");
            if (!o.GetRewards().Any(r => r.Id == id)) return Results.NotFound();
            return o.Claim(id, request.MemberId) is { } claim ? Results.Ok(claim) : Problem("Not enough points for that yet.");
        });

        api.MapPost("/rewards/claims/{id}/undo", (string id, AdminApproval request, OrganiserService o, HomeStore store) =>
            !IsAdminApproved(store, request.AdminGrevId, request.AdminPin) ? Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden)
            : o.UndoClaim(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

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

    private static IResult? MemberProblem(string? memberId, HomeStore store) =>
        memberId is not null && store.GetMember(memberId) is null ? Problem("That family member was not found.") : null;

    private static DateOnly? ParseDayOrToday(string? value) =>
        string.IsNullOrWhiteSpace(value) ? DateOnly.FromDateTime(DateTime.Now)
        : DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}

public sealed record NewListRequest(string? Name, string? Icon);
public sealed record NewItemRequest(string? Text, string? MemberId);
public sealed record MemberAction(string? MemberId);
public sealed record NewChoreRequest(string? Title, string? MemberId, int Points, string? Repeat, int? Weekday, string? Day, List<string>? Rota = null);
public sealed record ChoreToggleRequest(string? Day, string? MemberId);
public sealed record NewRewardRequest(string? Title, string? Emoji, int Cost, string? AdminGrevId, string? AdminPin);
public sealed record ClaimRewardRequest(string? MemberId, string? AdminGrevId, string? AdminPin);
public sealed record MealRequest(string? Day, string? Slot, string? Text);
