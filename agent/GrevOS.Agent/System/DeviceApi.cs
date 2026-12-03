using GrevOS.Agent.SystemServices;

/// <summary>Volume, Bluetooth, and restarting or shutting down the device.</summary>
public static partial class AgentHost
{
    private static void MapDeviceApi(RouteGroupBuilder api)
    {
        api.MapGet("/sound", (SoundService sound) => Results.Ok(sound.Get()));
        api.MapGet("/screen", (ScreenService screen) => Results.Ok(screen.Get()));
        api.MapPut("/screen", (ScreenMode mode, ScreenService screen) => screen.Try(mode) ? Results.Ok(screen.Get()) : Problem("This screen can't show that."));
        api.MapPost("/screen/keep", (ScreenService screen) => screen.Keep() ? Results.Ok(screen.Get()) : Problem("It already went back."));
        api.MapPost("/screen/back", (ScreenService screen) => { screen.GoBack(); return Results.Ok(screen.Get()); });
        api.MapPut("/sound", (SoundRequest request, SoundService sound) => Results.Ok(sound.Set(request.Volume, request.Muted)));

        api.MapGet("/bluetooth", async (BluetoothService bluetooth, CancellationToken ct) => Results.Ok(await bluetooth.GetAsync(ct)));
        api.MapPost("/bluetooth/{action}", async (string action, BluetoothRequest request, BluetoothService bluetooth, CancellationToken ct) =>
        {
            try
            {
                var address = request.Address ?? "";
                return action switch
                {
                    "on" or "off" => Results.Ok(await bluetooth.PowerAsync(action == "on", ct)),
                    "scan" => Results.Ok(await bluetooth.ScanAsync(ct)),
                    "connect" => Results.Ok(await bluetooth.ConnectAsync(address, ct)),
                    "disconnect" => Results.Ok(await bluetooth.DisconnectAsync(address, ct)),
                    "forget" => Results.Ok(await bluetooth.ForgetAsync(address, ct)),
                    _ => Results.NotFound(),
                };
            }
            catch (InvalidOperationException ex) { return Problem(ex.Message, StatusCodes.Status503ServiceUnavailable); }
        });

        // The polkit rule in grevos-agent lets the agent do these two.
        api.MapPost("/power/restart", (ICommandRunner runner, CancellationToken ct) => Power("reboot", runner, ct));
        api.MapPost("/power/off", (ICommandRunner runner, CancellationToken ct) => Power("poweroff", runner, ct));

        static async Task<IResult> Power(string verb, ICommandRunner runner, CancellationToken ct) =>
            (await runner.RunAsync("systemctl", [verb], ct)).ExitCode == 0
                ? Results.Ok(new { done = verb })
                : Problem("That didn't work. Hold the power button instead.", StatusCodes.Status503ServiceUnavailable);
    }
}

public sealed record SoundRequest(int Volume, bool Muted);
public sealed record BluetoothRequest(string? Address);
