using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;

public static partial class AgentHost
{
    private static void MapAssistantApi(RouteGroupBuilder api)
    {
        // ---- GrevMind: the family's AI agent ---------------------------------------------------------

        // The connection, without the key (only whether there is one).
        api.MapGet("/ai", (AiAgentService ai) => Results.Ok(new { connection = ai.Connection, hasKey = ai.HasKey, types = AiAgentService.Types }));

        api.MapPut("/ai", (AiSaveRequest request, HomeStore store, AiAgentService ai) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (request.Connection is null) return Problem("Fill in the connection.");
            var error = ai.Save(request.Connection, request.Key);
            return error is null ? Results.Ok(new { connection = ai.Connection, hasKey = ai.HasKey }) : Problem(error);
        });

        api.MapPost("/ai/remove", (AdminApproval request, HomeStore store, AiAgentService ai) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            ai.Save(null, null);
            return Results.Ok(new { connection = (AiConnection?)null, hasKey = false });
        });

        api.MapPut("/ai/button", (AiButtonRequest request, AiAgentService ai) =>
        {
            ai.Button = request.Text ?? "";
            return Results.Ok(new { text = ai.Button });
        });

        api.MapPost("/ai/find", async (AiFindRequest request, AiAgentService ai, GrevOS.Agent.Servers.ZimaService zima, CancellationToken ct) =>
            await ai.FindAsync(request.Address ?? "", request.Key, ct, zima.Connected ? (await zima.AppsAsync(ct)).Apps : []) is { } found ? Results.Ok(found) : Problem("Enter the address you open it with, like 192.168.1.50."));

        // Tries a connection (before or after saving it) and lists the models it offers.
        api.MapPost("/ai/test", async (AiTestRequest request, AiAgentService ai, CancellationToken ct) =>
        {
            var connection = request.Connection ?? ai.Connection;
            if (connection is null) return Problem("Fill in the connection.");
            if (!Uri.TryCreate(connection.Url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")) return Problem("Enter the agent's address, starting with http:// or https://.");
            var (models, error) = await ai.ModelsAsync(connection, string.IsNullOrEmpty(request.Key) ? null : request.Key, ct);
            return Results.Ok(new { ok = error is null, error, models });
        });

        // The day at a glance, for the Today screen; ?tomorrow=true for tomorrow.
        api.MapGet("/briefing", async (string? memberId, bool? tomorrow, HttpRequest http, BriefingService briefing, MemberSessions sessions, CancellationToken ct) =>
            Results.Ok(await briefing.GetAsync(memberId, tomorrow, ct, sessions.Who(http))));

        // Anything in Grev Home, by the words in it.
        api.MapGet("/search", (string? q, HttpRequest http, SearchService search, MemberSessions sessions) =>
            q is { Length: > 80 } ? Problem("Use fewer words.") : Results.Ok(search.Find(q ?? "", sessions.Who(http), DateTime.Now)));

        // The week ahead, for its page and the Dots; and when the screen offers it.
        api.MapGet("/briefing/week", (WeekSummaryService week) => Results.Ok(week.Build(DateTime.Now)));
        api.MapPut("/briefing/week", (WeekSummaryTime request, HomeStore store) =>
        {
            if (request.Day is < 0 or > 6 || !GrevOS.Agent.Family.Bedtime.IsTime(request.Time)) return Problem("Choose a day, and a time like 18:00.");
            WeekSummaryTime.Save(store, request);
            return Results.Ok(request);
        });

        api.MapPost("/ai/ask", async (AiAskRequest request, HttpRequest http, AiAgentService ai, BriefingService briefing, WeekSummaryService week, NewsReader news, MemberSessions sessions, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request.Message) || request.Message.Length > 2000) return Problem("Type a question.");
            if (BriefingService.IsAsk(request.Message))
            {
                var askedTomorrow = request.Message.Contains("tomorrow", StringComparison.OrdinalIgnoreCase) ? true : (bool?)null;
                var day = await briefing.GetAsync(request.MemberId, askedTomorrow, ct);
                return Results.Ok(new AiReply(day.Spoken, "grevos", []));
            }
            if (WeekSummaryService.IsAsk(request.Message)) return Results.Ok(new AiReply(week.Build(DateTime.Now).Spoken, "grevos", []));
            // Their own daily news: it opens on the page, which reads it out.
            if (news.Answer(request.Message, sessions.Who(http)) is { } read) return Results.Ok(new AiReply(read.Say, "grevos", [], read.Page is { } page ? new AiShow("news", $"{page}:read:{read.Edition}", "Daily news") : null));
            return Results.Ok(await ai.AskAsync(request.Message.Trim(), request.History ?? [], request.MemberId, sessions.Who(http), ct));
        });
    }
}

public sealed record AiSaveRequest(AiConnection? Connection, string? Key, string? AdminGrevId, string? AdminPin);
public sealed record AiButtonRequest(string? Text);
public sealed record AiFindRequest(string? Address, string? Key);
public sealed record AiTestRequest(AiConnection? Connection, string? Key);
public sealed record AiAskRequest(string? Message, List<AiMessage>? History, string? MemberId);
