using GrevOS.Agent.Data;
using GrevOS.Agent.Servers;

public static partial class AgentHost
{
    private static void MapServerApi(RouteGroupBuilder api)
    {
        // ---- connections: the family's ZimaOS server ------------------------------------------------------

        api.MapGet("/server", async (ZimaService zima, CancellationToken ct) =>
        {
            if (!zima.Connected) return Results.Ok(new { connected = false, url = zima.Url, problem = (string?)null, apps = Array.Empty<ServerApp>(), drives = Array.Empty<ServerDrive>() });
            var apps = zima.AppsAsync(ct);
            var drives = await zima.DrivesAsync(ct);
            return Results.Ok(new { connected = true, url = zima.Url, problem = (await apps).Error, apps = (await apps).Apps, drives });
        });

        api.MapPut("/server", async (ServerSignIn request, HomeStore store, ZimaService zima, CancellationToken ct) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (string.IsNullOrWhiteSpace(request.Url) || string.IsNullOrWhiteSpace(request.Username)) return Problem("Enter the address, and your ZimaOS username and password.");
            return await zima.SignInAsync(request.Url, request.Username.Trim(), request.Password ?? "", ct) is { } refused ? Problem(refused) : Results.Ok(new { connected = true });
        });

        api.MapPost("/server/remove", (AdminApproval request, HomeStore store, ZimaService zima) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin)) return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            zima.Forget();
            return Results.Ok(new { connected = false });
        });
    }

    /// <summary>Passes on a file from a server, with the part of it that was asked for.</summary>
    private static async Task PassOn(HttpResponseMessage? response, string type, HttpContext http, CancellationToken ct)
    {
        using var _ = response;
        if (response is null) { http.Response.StatusCode = StatusCodes.Status404NotFound; return; }
        http.Response.StatusCode = (int)response.StatusCode;
        http.Response.ContentType = type;
        if (response.Content.Headers.ContentLength is { } length) http.Response.ContentLength = length;
        if (response.Content.Headers.ContentRange is { } contentRange) http.Response.Headers.ContentRange = contentRange.ToString();
        http.Response.Headers.AcceptRanges = "bytes";
        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        try { await stream.CopyToAsync(http.Response.Body, ct); }
        catch (Exception ex) when (ex is OperationCanceledException or IOException) { /* the screen moved on */ }
    }
}

public sealed record ServerSignIn(string? Url, string? Username, string? Password, string? AdminGrevId, string? AdminPin);
