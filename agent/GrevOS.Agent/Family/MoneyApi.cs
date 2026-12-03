using GrevOS.Agent.Data;
using GrevOS.Agent.Family;

public static partial class AgentHost
{
    private static void MapMoneyApi(RouteGroupBuilder api)
    {
        // ---- pocket money and savings goals (amounts in pence) -----------------------------------------

        api.MapGet("/money", (HomeStore store, MoneyService money) => Results.Ok(new
        {
            accounts = money.Accounts(store.GetMembers().Select(m => m.GrevId)),
            goals = money.Goals(null),
        }));

        api.MapGet("/money/{memberId}/history", (string memberId, HomeStore store, MoneyService money) =>
            store.GetMember(memberId) is null ? Results.NotFound() : Results.Ok(money.History(memberId)));

        // Grown-ups set pocket money and add or take out money (it mirrors real coins).
        api.MapPut("/money/{memberId}/pocket-money", (string memberId, PocketMoneyRequest request, HomeStore store, MoneyService money) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (store.GetMember(memberId) is null) return Results.NotFound();
            if (request.Weekly is < 0 or > 10000) return Problem("Weekly pocket money must be between £0 and £100.");
            if (request.PayDay is < 0 or > 6) return Problem("Choose the day it's paid.");
            money.SetPocketMoney(memberId, request.Weekly, request.PayDay);
            return Results.Ok(money.Accounts([memberId])[0]);
        });

        api.MapPost("/money/{memberId}/change", (string memberId, MoneyChangeRequest request, HomeStore store, MoneyService money) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (store.GetMember(memberId) is null) return Results.NotFound();
            if (request.Amount == 0 || Math.Abs(request.Amount) > 100000) return Problem("Enter an amount up to £1000.");
            if (request.Kind is null || !MoneyService.Kinds.Contains(request.Kind)) return Problem("Say what the money is for.");
            if (request.Note is { Length: > 80 }) return Problem("Keep the note short (80 letters at most).");
            var (move, error) = money.Change(memberId, request.Amount, request.Kind, request.Note);
            return error is not null ? Problem(error) : Results.Ok(move);
        });

        // Children make goals and move their own money in and out of them.
        api.MapPost("/money/goals", (GoalRequest request, HomeStore store, MoneyService money) =>
        {
            if (request.MemberId is null || store.GetMember(request.MemberId) is null) return Problem("Choose who is saving.");
            if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Trim().Length > 60) return Problem("Give the goal a short name.");
            if (request.Target is < 1 or > 1000000) return Problem("Enter how much it costs (up to £10,000).");
            var emoji = string.IsNullOrWhiteSpace(request.Emoji) || request.Emoji.Length > 16 ? "🎯" : request.Emoji.Trim();
            return Results.Ok(money.AddGoal(request.MemberId, request.Title.Trim(), emoji, request.Target));
        });

        api.MapPost("/money/goals/{id}/move", (string id, GoalMoveRequest request, MoneyService money) =>
        {
            if (request.Amount == 0 || Math.Abs(request.Amount) > 1000000) return Problem("Enter an amount.");
            var (goal, error) = money.MoveToGoal(id, request.Amount);
            return error is not null ? Problem(error) : Results.Ok(goal);
        });

        api.MapPost("/money/goals/{id}/reached", (string id, AdminApproval request, HomeStore store, MoneyService money) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var (goal, error) = money.Reach(id);
            return error is not null ? Problem(error) : Results.Ok(goal);
        });

        api.MapDelete("/money/goals/{id}", (string id, MoneyService money) => money.RemoveGoal(id) ? Results.Ok(new { removed = true }) : Results.NotFound());
    }
}

public sealed record PocketMoneyRequest(int Weekly, int PayDay, string? AdminGrevId, string? AdminPin);
public sealed record MoneyChangeRequest(int Amount, string? Kind, string? Note, string? AdminGrevId, string? AdminPin);
public sealed record GoalRequest(string? MemberId, string? Title, string? Emoji, int Target);
public sealed record GoalMoveRequest(int Amount);
