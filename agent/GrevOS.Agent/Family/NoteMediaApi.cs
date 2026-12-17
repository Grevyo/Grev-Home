using GrevOS.Agent.Data;
using GrevOS.Agent.Family;

public static partial class AgentHost
{
    private static void MapNoteMediaApi(RouteGroupBuilder api)
    {
        // ---- drawings, recorded messages and the whiteboard -----------------------------------------------

        api.MapPost("/notes/media", async (HttpRequest http, NoteMediaService media, CancellationToken ct) =>
        {
            if (!NoteMediaService.Takes(http.ContentType)) return Problem("That isn't a drawing or a recording.", StatusCodes.Status415UnsupportedMediaType);
            return await BodyAsync(http, ct) is { Length: > 0 } bytes ? Results.Ok(new { id = media.Save(bytes, http.ContentType!) }) : Problem("That's too big.", StatusCodes.Status413PayloadTooLarge);
        });

        api.MapGet("/notes/media/{id}", (string id, NoteMediaService media) =>
            media.Find(id) is { } file ? Results.File(file.Path, file.Type, enableRangeProcessing: true) : Results.NotFound());

        api.MapGet("/board", (NoteMediaService media) => Results.Text(media.Board(), "application/json"));
        api.MapPut("/board", async (HttpRequest http, NoteMediaService media, CancellationToken ct) =>
            await BodyAsync(http, ct) is not { } bytes ? Problem("The whiteboard is full. Rub it out to start again.", StatusCodes.Status413PayloadTooLarge)
                : media.SaveBoard(bytes) ? Results.Ok(new { saved = true }) : Problem("That isn't a whiteboard."));

        // ---- feelings -------------------------------------------------------------------------------------

        api.MapGet("/feelings", (int? days, HttpRequest http, FeelingsService feelings, MemberSessions sessions) =>
        {
            var (said, seen) = feelings.For(sessions.Who(http), DateOnly.FromDateTime(DateTime.Now), Math.Clamp(days ?? 14, 1, 92));
            return Results.Ok(new { said, seen, ask = feelings.Ask });
        });

        api.MapPost("/feelings", (FeelingRequest request, HomeStore store, FeelingsService feelings) =>
        {
            if (request.MemberId is null || store.GetMember(request.MemberId) is null) return Problem("Choose who's saying how they feel.");
            if (!FeelingsService.Moods.Contains(request.Mood)) return Problem("Choose a feeling.");
            var note = EmptyToNull(request.Note?.Trim());
            if (note is { Length: > 200 }) return Problem("Keep it to 200 letters.");
            feelings.Say(request.MemberId, DateOnly.FromDateTime(DateTime.Now), request.Mood!, note);
            return Results.Ok(new { saved = true });
        });

        api.MapPut("/feelings/ask", (FeelingsAskRequest request, FeelingsService feelings) => { feelings.Ask = request.On; return Results.Ok(new { ask = feelings.Ask }); });
    }

    /// <summary>What was sent, or null when it's too big.</summary>
    private static async Task<byte[]?> BodyAsync(HttpRequest request, CancellationToken ct)
    {
        if (request.ContentLength > NoteMediaService.MostBytes) return null;
        using var body = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await request.Body.ReadAsync(buffer, ct)) > 0)
        {
            body.Write(buffer, 0, read);
            if (body.Length > NoteMediaService.MostBytes) return null;
        }
        return body.ToArray();
    }
}

public sealed record FeelingRequest(string? MemberId, string? Mood, string? Note);
public sealed record FeelingsAskRequest(bool On);
