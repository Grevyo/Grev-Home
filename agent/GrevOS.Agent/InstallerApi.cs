using GrevOS.Agent.SystemServices;

public static partial class AgentHost
{
    private static void MapInstallerApi(RouteGroupBuilder api)
    {
        // Only answers on the GrevOS installer USB stick (kernel command line "grevos.installer").
        api.MapGet("/installer", async (InstallerService installer, CancellationToken ct) => Results.Ok(await installer.GetInfoAsync(ct)));

        api.MapPost("/installer/start", async (InstallRequest request, InstallerService installer, CancellationToken ct) =>
        {
            var error = await installer.StartAsync(request.Disk, request.Password, ct);
            return error is null
                ? Results.Json(await installer.GetInfoAsync(ct), statusCode: StatusCodes.Status202Accepted)
                : Problem(error);
        });

        api.MapPost("/installer/restart", async (InstallerService installer, CancellationToken ct) =>
            await installer.PowerAsync(restart: true, ct) is { } error ? Problem(error, StatusCodes.Status503ServiceUnavailable) : Results.Ok(new { ok = true }));

        api.MapPost("/installer/poweroff", async (InstallerService installer, CancellationToken ct) =>
            await installer.PowerAsync(restart: false, ct) is { } error ? Problem(error, StatusCodes.Status503ServiceUnavailable) : Results.Ok(new { ok = true }));
    }
}

public sealed record InstallRequest(string? Disk, string? Password);
