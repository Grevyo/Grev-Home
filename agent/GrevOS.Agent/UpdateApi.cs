using GrevOS.Agent.SystemServices;

public static partial class AgentHost
{
    private static void MapUpdateApi(RouteGroupBuilder api)
    {
        // Current version, the newest release last seen on grev.dad, and the updater's progress.
        api.MapGet("/updates", (UpdateService updates) => Results.Ok(updates.GetInfo()));

        api.MapPost("/updates/check", async (UpdateService updates, CancellationToken ct) => Results.Ok(await updates.CheckAsync(ct)));

        api.MapPut("/updates/auto", (AutoUpdateRequest request, UpdateService updates) => Results.Ok(updates.SetAuto(request.On)));

        // Starts grevos-update.service. Installing restarts the agent and the screen, so the app polls /updates.
        api.MapPost("/updates/install", async (UpdateService updates, CancellationToken ct) =>
        {
            var error = await updates.StartInstallAsync(ct);
            return error is null
                ? Results.Json(updates.GetInfo(), statusCode: StatusCodes.Status202Accepted)
                : Problem(error, StatusCodes.Status503ServiceUnavailable);
        });
    }
}

public sealed record AutoUpdateRequest(bool On);
