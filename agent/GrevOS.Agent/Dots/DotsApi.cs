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
        }));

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

        // The screen waits here for things said to a Dot that open a page ("play ... on YouTube").
        api.MapGet("/dots/show", async (long? after, DotsService dots, CancellationToken ct) =>
            after is not { } a ? Results.Ok(new { id = dots.Shows, show = (DotShow?)null })
            : await dots.WaitShowAsync(a, TimeSpan.FromSeconds(25), ct) is { } shown ? Results.Ok(new { id = shown.Id, show = shown })
            : Results.Ok(new { id = dots.Shows, show = (DotShow?)null }));
    }

    /// <summary>
    /// What the Dots call, on the home network (options.DotsPort) as well as here. Adding needs a code typed on the
    /// screen; after that each call needs the Dot's own key.
    /// </summary>
    private static void MapDotDevices(WebApplication app)
    {
        var dot = app.MapGroup("/dots");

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

        dot.MapGet("/me", async (long? revision, int? wait, HttpRequest request, DotsService dots, CancellationToken ct) =>
        {
            if (dots.Who(request.Headers[DotTokenHeader]) is not { } id) return Results.Unauthorized();
            var found = await dots.WaitAsync(id, revision, TimeSpan.FromSeconds(Math.Clamp(wait ?? 0, 0, 50)), ct);
            if (found is not { } got) return Results.Unauthorized();
            return Results.Ok(new { id, revision = got.Dot.Revision, settings = got.Dot.Settings, commands = got.Commands });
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
            return Results.Ok(await dots.AskAsync(id, ask.Text ?? "", ct));
        });
    }
}

public sealed record DotPairRequest(string? Code, string? Name, string? Room, string? AdminGrevId, string? AdminPin);
public sealed record DotHello(string? Model, string? Version);
public sealed record DotPairCheck(string? Pairing);
public sealed record DotPress(string? Button, bool Hold);
public sealed record DotAsk(string? Text);
