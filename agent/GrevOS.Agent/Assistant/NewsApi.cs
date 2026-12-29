using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;

public static partial class AgentHost
{
    /// <summary>Each person's daily news: only theirs, once they've unlocked.</summary>
    private static void MapNewsApi(RouteGroupBuilder api)
    {
        const string Whose = "Unlock with your own picture to see your news.";

        // The latest day's, week's or month's, or any one by its id.
        api.MapGet("/news", (string? id, string? kind, HttpRequest http, DailyNews news, GrevMindLink link, MemberSessions sessions) =>
        {
            if (sessions.Who(http) is not { } me) return Problem(Whose, StatusCodes.Status403Forbidden);
            var all = news.Editions(me);
            var edition = id is null ? all.FirstOrDefault(e => e.Kind == (kind ?? "day")) : all.FirstOrDefault(e => e.Id == id);
            var working = news.Working(me);
            return Results.Ok(new
            {
                settings = news.Settings(me), connected = link.Address() is not null, trouble = news.Trouble(me),
                working = working is { } w ? new { done = w.Done, of = w.Of, kind = news.WorkingOn(me) } : null,
                editions = all.Select(e => new { e.Id, e.At, e.Kind, e.About, headline = e.Topics.FirstOrDefault(t => t.Stories.Count > 0)?.Headline }),
                canLookBack = new { week = news.CanLookBack(me, "week"), month = news.CanLookBack(me, "month") },
                edition, pages = edition is null ? null : DailyNews.Pages(edition, DateTime.Now),
            });
        });

        api.MapGet("/news/picture/{id}", (string id, HttpContext http, DailyNews news) =>
        {
            if (news.Picture(id) is not { } picture) return Results.NotFound();
            http.Response.Headers.CacheControl = "private, max-age=604800, immutable";
            http.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.File(picture.Data, picture.Mime);
        });

        api.MapPut("/news/settings", (NewsSettings request, HttpRequest http, DailyNews news, MemberSessions sessions) =>
        {
            if (sessions.Who(http) is not { } me) return Problem(Whose, StatusCodes.Status403Forbidden);
            return news.Save(me, request) is { } wrong ? Problem(wrong) : Results.Ok(news.Settings(me));
        });

        api.MapPost("/news/run", async (NewsRun request, HttpRequest http, DailyNews news, MemberSessions sessions, CancellationToken ct) =>
        {
            if (sessions.Who(http) is not { } me) return Problem(Whose, StatusCodes.Status403Forbidden);
            if (!DailyNews.Kinds.Contains(request.Kind)) return Problem("Choose day, week or month.");
            return await news.StartAsync(me, ct, request.Kind) is { } wrong ? Problem(wrong) : Results.Ok(new { started = true });
        });

        // The article or video behind a story, on this screen. Only one from their own news, so this can't open just anything.
        api.MapPost("/news/open", (NewsOpen request, HttpRequest http, DailyNews news, GrevOS.Agent.Store.AppSessionService apps, MemberSessions sessions) =>
        {
            if (sessions.Who(http) is not { } me) return Problem(Whose, StatusCodes.Status403Forbidden);
            if (news.Editions(me).FirstOrDefault(e => e.Id == request.Edition) is not { } edition) return Problem("That news has gone.");
            var source = DailyNews.Pages(edition, DateTime.Now).ElementAtOrDefault(request.Page - 1)?.Stories.ElementAtOrDefault(request.Story)?.Sources.ElementAtOrDefault(request.Source);
            if (source is null) return Problem("That story has gone.");
            if (request.Side is { } side && !AgentHost.SideIsRight(side)) return Problem("That side bar doesn't look right.");
            var (opened, error) = apps.OpenArticle(source.Link ?? source.Url, me, request.Side);
            return error is null ? Results.Json(new { request = opened }, statusCode: StatusCodes.Status202Accepted) : Problem(error, StatusCodes.Status409Conflict);
        });

        // One piece of a page, said in the voice the Dots use: the screen plays them one after another.
        api.MapPost("/news/speak", async (NewsSpeak request, HttpRequest http, DailyNews news, NewsReader reader, GrevMindLink link, MemberSessions sessions, CancellationToken ct) =>
        {
            if (sessions.Who(http) is not { } me) return Problem(Whose, StatusCodes.Status403Forbidden);
            if (news.Editions(me).FirstOrDefault(e => e.Id == request.Edition) is not { } edition) return Problem("That news has gone.");
            var pages = DailyNews.Pages(edition, DateTime.Now);
            if (request.Page < 1 || request.Page > pages.Count) return Problem("That page has gone.");
            var page = pages[request.Page - 1];
            if (request.Story is { } s && (s < 0 || s >= page.Stories.Count)) return Problem("That story has gone.");
            var parts = NewsVoice.Parts(request.Story is { } n ? request.Full ? DailyNews.SpokenInFull(page.Stories[n]) : DailyNews.Spoken(page.Stories[n]) : page.Spoken);
            if (request.Part < 0 || request.Part >= parts.Count) return Problem("That's the end.");
            if (request.Part == 0) reader.Heard(me, edition.Id, page.Number);
            var said = await link.SayAsync(parts[request.Part], ct);
            return said["error"]?.ToString() is { } wrong ? Problem(wrong) : Results.Ok(new { wav = said["wav"]?.ToString(), parts = parts.Count });
        });
    }
}

/// <param name="Source">Which of the story's sources, from 0.</param>
public sealed record NewsOpen(string? Edition, int Page, int Story, int Source, IReadOnlyList<GrevOS.Agent.Store.SideButton>? Side = null);
public sealed record NewsRun(string Kind = "day");
public sealed record NewsSpeak(string? Edition, int Page, int? Story = null, int Part = 0, bool Full = false);

public static class NewsVoice
{
    /// <summary>Text in pieces the voice service takes, split between sentences, or between words in a very long one.</summary>
    public static IReadOnlyList<string> Parts(string text, int most = 280)
    {
        var parts = new List<string>();
        foreach (var sentence in System.Text.RegularExpressions.Regex.Split(text.Trim(), @"(?<=[.!?])\s+"))
        {
            var rest = sentence;
            while (rest.Length > most)
            {
                var cut = rest.LastIndexOf(' ', most - 1) is var at and > 0 ? at : most;
                parts.Add(rest[..cut].Trim());
                rest = rest[cut..].Trim();
            }
            if (rest.Length == 0) continue;
            if (parts.Count > 0 && parts[^1].Length + rest.Length < most && parts[^1][^1] is '.' or '!' or '?') parts[^1] += " " + rest;
            else parts.Add(rest);
        }
        return parts;
    }
}
