using GrevOS.Agent.Data;
using GrevOS.Agent.Family;

public static partial class AgentHost
{
    private static void MapPollApi(RouteGroupBuilder api)
    {
        // ---- family votes ---------------------------------------------------------------------------------

        api.MapGet("/polls", (PollService polls) => Results.Ok(polls.List()));

        api.MapPost("/polls", (PollRequest request, HomeStore store, PollService polls) =>
        {
            var question = request.Question?.Trim() ?? "";
            if (question.Length is 0 or > 100) return Problem("Ask a short question (100 letters at most).");
            var options = (request.Options ?? []).Select(o => o?.Trim() ?? "").Where(o => o.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (options.Count < 2) return Problem("Give at least two answers to choose from.");
            if (options.Count > 8 || options.Any(o => o.Length > 60)) return Problem("Up to 8 answers, each 60 letters at most.");
            if (request.MemberId is not null && store.GetMember(request.MemberId) is null) return Problem("That family member was not found.");
            var emoji = string.IsNullOrWhiteSpace(request.Emoji) || request.Emoji.Length > 16 ? "🗳️" : request.Emoji.Trim();
            return Results.Ok(polls.Add(question, emoji, options, request.MemberId));
        });

        api.MapPost("/polls/{id}/vote", (string id, VoteRequest request, HomeStore store, PollService polls) =>
        {
            if (request.MemberId is null || store.GetMember(request.MemberId) is null) return Problem("Choose who is voting.");
            var (poll, error) = polls.Vote(id, request.MemberId, request.Option);
            return error is not null ? Problem(error) : Results.Ok(poll);
        });

        api.MapPost("/polls/{id}/close", (string id, PollService polls) => polls.Close(id) is { } poll ? Results.Ok(poll) : Results.NotFound());
        api.MapDelete("/polls/{id}", (string id, PollService polls) => polls.Remove(id) ? Results.Ok(new { removed = true }) : Results.NotFound());
    }
}

public sealed record PollRequest(string? Question, string? Emoji, List<string?>? Options, string? MemberId);
public sealed record VoteRequest(string? MemberId, int Option);
