using GrevOS.Agent.Data;
using GrevOS.Agent.Dots;

using GrevOS.Agent;

public static partial class AgentHost
{
    /// <summary>The header a Dot sends its key in.</summary>
    public const string DotTokenHeader = "X-GrevDot-Key";

    /// <summary>The GrevDots panel on the screen.</summary>
    private static void MapDotsApi(RouteGroupBuilder api, AgentOptions options)
    {
        api.MapGet("/dots", (DotsService dots, GrevOS.Agent.SystemServices.RemoteService remote) => Results.Ok(new
        {
            dots = dots.List(),
            address = remote.Get().Address is { } at && options.DotsPort > 0 ? $"{at}:{options.DotsPort}" : null,
            wakeWords = DotsService.WakeWords,
            stopWords = DotsService.StopListeningWords,
        }));

        // Where the tablet's sound comes out: its own speaker (dot null) or a Dot.
        api.MapGet("/sound/out", (DotsService dots) => Results.Ok(dots.SoundOutNow()));
        api.MapPut("/sound/out", (SoundOutRequest request, DotsService dots) =>
            dots.UseSoundOut(string.IsNullOrWhiteSpace(request.Dot) ? null : request.Dot)
                ? Results.Ok(dots.SoundOutNow())
                : Results.BadRequest(new { error = "That Dot can't play the tablet's sound right now. Check it's on." }));

        api.MapPost("/dots/pair", (DotPairRequest request, HomeStore store, DotsService dots) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (string.IsNullOrWhiteSpace(request.Code)) return Problem("Enter the code the Dot shows.");
            try
            {
                return dots.Pair(request.Code, string.IsNullOrWhiteSpace(request.Name) ? "Dot" : request.Name, request.Room ?? "") is { } dot
                    ? Results.Ok(dot)
                    : Problem("No Dot is showing that code. Check it, or restart the Dot to get a new one.", StatusCodes.Status404NotFound);
            }
            catch (InvalidOperationException ex) { return Problem(ex.Message); }
        });

        api.MapPut("/dots/{id}", (string id, DotSettings settings, DotsService dots) =>
            dots.Save(id, settings) is { } dot ? Results.Ok(dot) : Results.NotFound());

        api.MapPost("/dots/{id}/remove", (string id, AdminApproval request, HomeStore store, DotsService dots) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            return dots.Remove(id) ? Results.Ok(new { removed = true }) : Results.NotFound();
        });

        api.MapPost("/dots/{id}/test", (string id, DotCommand command, DotsService dots) =>
        {
            if (command.Kind is not ("flash" or "chime" or "say")) return Problem("Flash, chime or say.");
            if (command.Kind == "say" && string.IsNullOrWhiteSpace(command.Text)) return Problem("Type what to say.");
            var text = command.Kind == "say" ? command.Text!.Trim()[..Math.Min(200, command.Text.Trim().Length)] : null;
            return dots.Send(id, command with { Text = text }) ? Results.Ok(new { sent = true }) : Results.NotFound();
        });

        // How the Dots sound. GrevMind has the voices, so this only passes on what it says.
        api.MapGet("/dots/speech", (GrevOS.Agent.Assistant.GrevMindLink mind, CancellationToken ct) => Speech(mind, "", null, ct));
        foreach (var what in new[] { "try", "use", "get" })
            api.MapPost("/dots/speech/" + what, (DotSpeech request, GrevOS.Agent.Assistant.GrevMindLink mind, CancellationToken ct) => Speech(mind, what, request, ct));
        static async Task<IResult> Speech(GrevOS.Agent.Assistant.GrevMindLink mind, string what, DotSpeech? request, CancellationToken ct)
        {
            if (request is { Id: not { Length: > 0 and < 100 } }) return Problem("Choose a voice.");
            var text = request?.Text?.Trim() is { Length: > 0 } words ? words[..Math.Min(200, words.Length)] : null;
            var said = await mind.SpeechAsync(what, request?.Id, text, ct);
            return said["error"]?.ToString() is { } wrong ? Problem(wrong) : Results.Ok(said);
        }

        // Announcements: something for the Dots to say, on all of them or the ones chosen.
        api.MapPost("/dots/announce", (DotAnnounce request, DotsService dots) =>
        {
            if (string.IsNullOrWhiteSpace(request.Text)) return Problem("Type what to say.");
            var to = dots.Announce(request.Text, request.Dots);
            return to.Count > 0 ? Results.Ok(new { to }) : Problem("There are no Dots to say it.");
        });

        // Something read from a photo: one taken with the tablet's own camera is sent here; the address is for a phone instead
        // (none when the tablet isn't on the home Wi-Fi).
        api.MapPost("/import/photo", (string? kind, GrevOS.Agent.Calendar.PhotoImport import, GrevOS.Agent.SystemServices.RemoteService remote) =>
        {
            var (code, expires) = import.Start(kind ?? "events");
            return Results.Ok(new { code, expires, url = options.DotsPort > 0 && remote.Get().Address is { } at ? $"http://{at}:{options.DotsPort}/dots/phone/{code}" : null });
        });
        api.MapPost("/import/photo/{code}", (string code, HttpRequest http, GrevOS.Agent.Calendar.PhotoImport import, CancellationToken ct) => TakePhotoAsync(code, http, import, ct));
        api.MapGet("/import/photo/{code}", (string code, GrevOS.Agent.Calendar.PhotoImport import) =>
            import.Get(code) is { } state ? Results.Ok(state) : Results.NotFound(new { error = "That code has run out. Start again." }));

        // A barcode held up to a camera on the tablet: one frame at a time until one is read (204 while there isn't one),
        // or a code the browser read itself, to look up.
        api.MapPost("/barcode/scan", async (HttpRequest http, GrevOS.Agent.Calendar.PhotoImport import, CancellationToken ct) =>
        {
            using var body = new MemoryStream();
            await http.Body.CopyToAsync(body, ct);
            if (body.Length is 0 or > 4_000_000) return Problem("Send one camera frame.");
            return await import.ReadBarcodeAsync(body.ToArray(), ct) is { } code ? Results.Ok(await import.ProductAsync(code, ct)) : Results.NoContent();
        });
        api.MapGet("/barcode/{code}", async (string code, GrevOS.Agent.Calendar.PhotoImport import, CancellationToken ct) =>
            GrevOS.Agent.Calendar.PhotoImport.IsBarcode(code) ? Results.Ok(await import.ProductAsync(code, ct)) : Problem("That isn't a barcode."));

        // What the Dots heard and why they answered: one Dot's (dot=id), or all of them.
        api.MapGet("/dots/heard", (string? dot, HttpRequest http, MemberSessions sessions, DotsService dots) =>
            Results.Ok(dots.HeardLog(string.IsNullOrWhiteSpace(dot) ? null : dot, sessions.Who(http))));
        api.MapPost("/dots/heard/clear", (DotHeardClear request, DotsService dots) => { dots.ClearHeard(string.IsNullOrWhiteSpace(request.Dot) ? null : request.Dot); return Results.Ok(new { cleared = true }); });

        // Voices: who has taught a Dot their voice. Teaching and forgetting is for that person (unlocked) or an admin.
        api.MapGet("/voices", (VoiceService voices, DotsService dots) => Results.Ok(new { voices = voices.Counts(), heard = dots.Heard() }));

        api.MapPost("/dots/{id}/learn-voice", (string id, VoiceRequest request, HttpRequest http, HomeStore store, MemberSessions sessions, DotsService dots) =>
        {
            if (store.GetMember(request.GrevId ?? "") is not { } member) return Results.NotFound();
            if (sessions.Who(http) != member.GrevId && !IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("Unlock as yourself to teach a Dot your voice.", StatusCodes.Status403Forbidden);
            if (dots.Get(id) is not { Online: true }) return Problem("That Dot isn't online.", StatusCodes.Status409Conflict);
            return dots.StartLearning(id, member) ? Results.Ok(new { started = true }) : Results.NotFound();
        });

        api.MapPost("/voices/forget", (VoiceRequest request, HttpRequest http, HomeStore store, MemberSessions sessions, VoiceService voices) =>
        {
            if (store.GetMember(request.GrevId ?? "") is not { } member) return Results.NotFound();
            if (sessions.Who(http) != member.GrevId && !IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("Unlock as yourself to forget your voice.", StatusCodes.Status403Forbidden);
            voices.Forget(member.GrevId);
            return Results.Ok(new { forgotten = true });
        });

        // The screen waits here for things said to a Dot that open a page ("play ... on YouTube").
        api.MapGet("/dots/show", async (long? after, DotsService dots, CancellationToken ct) =>
            after is not { } a ? Results.Ok(new { id = dots.Shows, show = (DotShow?)null })
            : await dots.WaitShowAsync(a, TimeSpan.FromSeconds(25), ct) is { } shown ? Results.Ok(new { id = shown.Id, show = shown })
            : Results.Ok(new { id = dots.Shows, show = (DotShow?)null }));
    }

    /// <summary>A photo to read, from the tablet's camera or a phone.</summary>
    private static async Task<IResult> TakePhotoAsync(string code, HttpRequest request, GrevOS.Agent.Calendar.PhotoImport import, CancellationToken ct)
    {
        var type = request.ContentType ?? "";
        if (!type.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) return Results.Text("Send a photo.", statusCode: 415);
        if (request.ContentLength > GrevOS.Agent.Calendar.PhotoImport.MostBytes) return Results.Text("That photo is too big.", statusCode: 413);
        using var body = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await request.Body.ReadAsync(buffer, ct)) > 0)
        {
            body.Write(buffer, 0, read);
            if (body.Length > GrevOS.Agent.Calendar.PhotoImport.MostBytes) return Results.Text("That photo is too big.", statusCode: 413);
        }
        return import.Receive(code, body.ToArray(), type.Split(';')[0].Trim())
            ? Results.Ok() : Results.Text("That code has been used or has run out. Start again on the screen.", statusCode: 410);
    }

    /// <summary>
    /// What the Dots call, on the home network (options.DotsPort) as well as here. Adding needs a code typed on the
    /// screen; after that each call needs the Dot's own key.
    /// </summary>
    private static void MapDotDevices(WebApplication app)
    {
        var dot = app.MapGroup("/dots");

        // A phone sending a photo to read events from (PhotoImport): the code in the address is the key.
        dot.MapGet("/phone/{code}", (string code, GrevOS.Agent.Calendar.PhotoImport import) =>
            import.Get(code) is { State: "waiting" } waiting ? Results.Content(GrevOS.Agent.Calendar.PhotoImport.PhonePage(code, waiting.Kind), "text/html; charset=utf-8")
            : Results.Content("<!DOCTYPE html><meta name=viewport content=\"width=device-width\"><p style=\"font:20px system-ui;padding:24px\">That code has been used or has run out. Start again on the screen.</p>", "text/html; charset=utf-8"));
        dot.MapPost("/phone/{code}", (string code, HttpRequest request, GrevOS.Agent.Calendar.PhotoImport import, CancellationToken ct) => TakePhotoAsync(code, request, import, ct));

        // A list on a phone (PhoneLists): the code in the address is the key, and only opens that list.
        static IResult Over() => Results.Json(new { error = "That code has run out." }, statusCode: StatusCodes.Status410Gone);
        dot.MapGet("/list/{code}", () => Results.Content(GrevOS.Agent.Organiser.PhoneLists.Page, "text/html; charset=utf-8"));
        dot.MapGet("/list/{code}/items", (string code, GrevOS.Agent.Organiser.PhoneLists phones, GrevOS.Agent.Organiser.OrganiserService lists) =>
            phones.Get(code) is { } list ? Results.Ok(new { name = $"{list.Icon} {list.Name}", items = lists.GetItems(list.Id).Select(i => new { i.Id, i.Text, i.Done }) }) : Over());
        dot.MapPost("/list/{code}/items", (string code, GrevOS.Agent.Organiser.PhoneListChange change, GrevOS.Agent.Organiser.PhoneLists phones, GrevOS.Agent.Organiser.OrganiserService lists) =>
        {
            if (phones.Get(code) is not { } list) return Over();
            var text = (change.Text ?? "").Trim();
            if (text.Length is 0 or > 120) return Problem("Type what to add, in 120 characters or fewer.");
            if (lists.GetItems(list.Id).Count >= 500) return Problem("That list is full.");
            var item = lists.AddItem(list.Id, text, null);
            if (change.Done == true) lists.SetItemDone(list.Id, item.Id, true);
            return Results.Ok(new { item.Id });
        });
        dot.MapPut("/list/{code}/items/{itemId}", (string code, string itemId, GrevOS.Agent.Organiser.PhoneListChange change, GrevOS.Agent.Organiser.PhoneLists phones, GrevOS.Agent.Organiser.OrganiserService lists) =>
            phones.Get(code) is not { } list ? Over() : change.Done is not { } done ? Problem("Say whether it's ticked.")
            : lists.SetItemDone(list.Id, itemId, done) ? Results.Ok(new { saved = true }) : Results.NotFound());

        dot.MapPost("/pair", (DotHello hello, HttpContext http, DotsService dots) =>
        {
            try
            {
                var pairing = dots.StartPairing(hello.Model, hello.Version, http.Connection.RemoteIpAddress?.MapToIPv4().ToString());
                return Results.Ok(new { pairing = pairing.Id, code = pairing.Code, expires = pairing.Expires });
            }
            catch (InvalidOperationException ex) { return Problem(ex.Message, StatusCodes.Status429TooManyRequests); }
        });

        dot.MapPost("/pair/check", (DotPairCheck check, DotsService dots) =>
        {
            var (known, id, token) = dots.CheckPairing(check.Pairing ?? "");
            if (!known) return Results.NotFound(new { error = "Start again: ask for a new code." });
            return Results.Ok(new { added = id is not null, dot = id, key = token });
        });

        dot.MapGet("/me", async (long? revision, int? wait, HttpRequest request, DotsService dots, HomeStore store, CancellationToken ct) =>
        {
            if (dots.Who(request.Headers[DotTokenHeader]) is not { } id) return Results.Unauthorized();
            var found = await dots.WaitAsync(id, revision, TimeSpan.FromSeconds(Math.Clamp(wait ?? 0, 0, 50)), ct);
            if (found is not { } got) return Results.Unauthorized();
            // Away on holiday: quiet all day (the ring dims too), whatever its own quiet hours are.
            var settings = GrevOS.Agent.Family.Holiday.Days(store)(DateOnly.FromDateTime(DateTime.Now))
                ? got.Dot.Settings with { Sound = got.Dot.Settings.Sound with { QuietHours = true, QuietFrom = "00:00", QuietTo = "23:59" } }
                : got.Dot.Settings;
            return Results.Ok(new { id, revision = got.Dot.Revision, settings, commands = got.Commands, speaker = dots.SpeakerFor(id) });
        });

        dot.MapPost("/me/state", (DotState state, HttpRequest request, DotsService dots) =>
        {
            if (dots.Who(request.Headers[DotTokenHeader]) is not { } id) return Results.Unauthorized();
            dots.Report(id, state);
            return Results.Ok(new { ok = true });
        });

        dot.MapPost("/me/press", async (DotPress press, HttpRequest request, DotsService dots, CancellationToken ct) =>
        {
            if (dots.Who(request.Headers[DotTokenHeader]) is not { } id) return Results.Unauthorized();
            return Results.Ok(await dots.PressAsync(id, press.Button ?? "", press.Hold, ct));
        });

        dot.MapPost("/me/ask", async (DotAsk ask, HttpRequest request, DotsService dots, CancellationToken ct) =>
        {
            if (dots.Who(request.Headers[DotTokenHeader]) is not { } id) return Results.Unauthorized();
            return Results.Ok(await dots.AskAsync(id, ask.Text ?? "", ask.Voice, ct, string.IsNullOrWhiteSpace(ask.Wake) ? null : ask.Wake.Trim(), ask.Score));
        });

        // While learning someone's voice: one sentence's voiceprint at a time.
        dot.MapPost("/me/voice", (DotVoiceSample sample, HttpRequest request, DotsService dots) =>
        {
            if (dots.Who(request.Headers[DotTokenHeader]) is not { } id) return Results.Unauthorized();
            return dots.Learn(id, sample.Member, sample.Voice) ? Results.Ok(new { learned = true }) : Problem("This Dot wasn't asked to learn that voice, or it wasn't a voiceprint.");
        });
    }
}

public sealed record DotPairRequest(string? Code, string? Name, string? Room, string? AdminGrevId, string? AdminPin);
public sealed record DotHello(string? Model, string? Version);
public sealed record DotPairCheck(string? Pairing);
public sealed record DotPress(string? Button, bool Hold);
/// <summary>Voice: the voiceprint of what was said (256 numbers from the voice ID service), so it knows who's talking.
/// Wake and Score: the wake word that woke it ("grevmind", or "button") and how sure the wake service was (0 to 1), for the
/// log of what it heard. A Dot that woke but heard no words sends Text empty with Wake set.</summary>
public sealed record DotAsk(string? Text, float[]? Voice = null, string? Wake = null, double? Score = null);
public sealed record DotVoiceSample(string? Member, float[]? Voice);
public sealed record VoiceRequest(string? GrevId, string? AdminGrevId = null, string? AdminPin = null);

public sealed record SoundOutRequest(string? Dot);
public sealed record DotHeardClear(string? Dot);
public sealed record DotAnnounce(string? Text, IReadOnlyList<string>? Dots = null);
/// <summary>A voice for the Dots, and what to say when it's only being tried.</summary>
public sealed record DotSpeech(string? Id, string? Text = null);
