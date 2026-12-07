using System.Diagnostics;

namespace GrevOS.Agent.SystemServices;

public sealed record WifiNetwork(string Ssid, int Signal, string Security, bool InUse);

/// <param name="State">The Wi-Fi device: connected, connecting, disconnected or unavailable.</param>
/// <param name="Address">The Wi-Fi IPv4 address, when it has one.</param>
/// <param name="Internet">NetworkManager's connectivity: full, limited, portal, none or unknown.</param>
/// <param name="Wired">A network cable (or USB network adapter) is connected.</param>
public sealed record WifiStatus(bool Available, bool Connected, string? Ssid, string State = "unavailable", string? Address = null,
    string Internet = "unknown", bool Wired = false);

public sealed record CommandResult(int ExitCode, string Output, string Error);

/// <summary>Runs a program without a shell. Swappable so tests never run real commands.</summary>
public interface ICommandRunner
{
    Task<CommandResult> RunAsync(string fileName, IReadOnlyList<string> arguments, CancellationToken cancellationToken);
}

public sealed class ProcessCommandRunner(AgentOptions options) : ICommandRunner
{
    public async Task<CommandResult> RunAsync(string fileName, IReadOnlyList<string> arguments, CancellationToken cancellationToken)
    {
        if (!options.RunCommands) return new CommandResult(127, string.Empty, "Commands are turned off.");
        var start = new ProcessStartInfo(fileName)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        try
        {
            using var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {fileName}.");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(45));
            var output = process.StandardOutput.ReadToEndAsync(timeout.Token);
            var error = process.StandardError.ReadToEndAsync(timeout.Token);
            await process.WaitForExitAsync(timeout.Token);
            return new CommandResult(process.ExitCode, await output, await error);
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            return new CommandResult(127, string.Empty, ex.Message);
        }
    }
}

/// <summary>
/// Wi-Fi through NetworkManager's nmcli. The grevos-agent package adds a polkit rule that lets the agent's
/// user manage NetworkManager, and nothing else.
/// </summary>
public sealed class WifiService(ICommandRunner runner)
{
    // The status bar asks every half a minute and each answer runs nmcli up to three times, so a settled answer is kept
    // for a little while. Joining, leaving or forgetting a network asks again straight away.
    private (WifiStatus Status, DateTime Until)? _kept;

    /// <param name="fresh">Ask NetworkManager now (just after joining, leaving or forgetting a network).</param>
    public async Task<WifiStatus> GetStatusAsync(CancellationToken cancellationToken, bool fresh = false)
    {
        if (!fresh && _kept is { } kept && DateTime.UtcNow < kept.Until) return kept.Status;
        var status = await ReadStatusAsync(cancellationToken);
        _kept = (status, DateTime.UtcNow + (status.State == "connecting" ? TimeSpan.FromSeconds(2) : TimeSpan.FromSeconds(20)));
        return status;
    }

    private async Task<WifiStatus> ReadStatusAsync(CancellationToken cancellationToken)
    {
        var devices = await runner.RunAsync("nmcli", ["-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device"], cancellationToken);
        if (devices.ExitCode != 0) return new WifiStatus(false, false, null);
        var rows = ParseTerse(devices.Output).Where(f => f.Count >= 4).ToList();
        var wifi = rows.FirstOrDefault(f => f[1] == "wifi");
        var wired = rows.Any(f => f[1] == "ethernet" && f[2] == "connected");
        var connectivity = await runner.RunAsync("nmcli", ["-t", "-f", "CONNECTIVITY", "general"], cancellationToken);
        var internet = connectivity.ExitCode == 0 && connectivity.Output.Trim() is { Length: > 0 } c ? c : "unknown";
        if (wifi is null) return new WifiStatus(false, false, null, "unavailable", null, internet, wired);

        var state = wifi[2].StartsWith("connected", StringComparison.Ordinal) ? "connected"
            : wifi[2].StartsWith("connecting", StringComparison.Ordinal) ? "connecting"
            : wifi[2] is "unavailable" or "unmanaged" ? "unavailable"
            : "disconnected";
        string? address = null;
        if (state == "connected")
        {
            var ip = await runner.RunAsync("nmcli", ["-g", "IP4.ADDRESS", "device", "show", wifi[0]], cancellationToken);
            address = ip.ExitCode == 0 ? ip.Output.Split(['\n', '|']).Select(a => a.Trim().Split('/')[0]).FirstOrDefault(a => a.Length > 0) : null;
        }
        var ssid = state is "connected" or "connecting" && wifi[3] is { Length: > 0 } name && name != "--" ? name : null;
        return new WifiStatus(state != "unavailable", state == "connected", ssid, state, address, internet, wired);
    }

    /// <summary>Leaves the current Wi-Fi network (it stays saved and is joined again after a restart).</summary>
    public async Task DisconnectAsync(CancellationToken cancellationToken)
    {
        var devices = await runner.RunAsync("nmcli", ["-t", "-f", "DEVICE,TYPE", "device"], cancellationToken);
        var device = ParseTerse(devices.Output).FirstOrDefault(f => f.Count >= 2 && f[1] == "wifi")?[0]
            ?? throw new InvalidOperationException("This device has no Wi-Fi.");
        var result = await runner.RunAsync("nmcli", ["device", "disconnect", device], cancellationToken);
        if (result.ExitCode != 0) throw new InvalidOperationException(FirstLine(result.Error) ?? "Could not disconnect.");
    }

    /// <summary>Forgets a saved network and its password.</summary>
    public async Task ForgetAsync(string ssid, CancellationToken cancellationToken)
    {
        var result = await runner.RunAsync("nmcli", ["connection", "delete", "id", ssid], cancellationToken);
        if (result.ExitCode != 0) throw new InvalidOperationException(FirstLine(result.Error) ?? $"{ssid} is not saved.");
    }

    public async Task<IReadOnlyList<WifiNetwork>> ScanAsync(CancellationToken cancellationToken)
    {
        var result = await runner.RunAsync("nmcli", ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "--rescan", "yes"], cancellationToken);
        if (result.ExitCode != 0) throw new InvalidOperationException(FirstLine(result.Error) ?? "Wi-Fi scan failed.");
        return ParseNetworks(result.Output);
    }

    public async Task ConnectAsync(string ssid, string? password, CancellationToken cancellationToken)
    {
        List<string> arguments = ["device", "wifi", "connect", ssid];
        if (!string.IsNullOrEmpty(password))
        {
            arguments.Add("password");
            arguments.Add(password);
        }
        var result = await runner.RunAsync("nmcli", arguments, cancellationToken);
        if (result.ExitCode != 0)
        {
            // Don't keep a profile that didn't work (a wrong password would otherwise be retried for ever).
            await runner.RunAsync("nmcli", ["connection", "delete", "id", ssid], cancellationToken);
            var error = FirstLine(result.Error) ?? "";
            throw new InvalidOperationException(
                error.Contains("Secrets were required", StringComparison.OrdinalIgnoreCase) || error.Contains("802-1x", StringComparison.OrdinalIgnoreCase)
                    ? $"Wrong password for {ssid}."
                    : error.Length > 0 ? error.Replace("Error: ", "") : $"Could not connect to {ssid}.");
        }
    }

    internal static IReadOnlyList<WifiNetwork> ParseNetworks(string output)
    {
        return ParseTerse(output)
            .Where(fields => fields.Count >= 4 && fields[1].Length > 0)
            .Select(fields => new WifiNetwork(
                fields[1],
                int.TryParse(fields[2], out var signal) ? signal : 0,
                fields[3].Length == 0 || fields[3] == "--" ? "Open" : fields[3],
                fields[0] == "*"))
            .GroupBy(network => network.Ssid)
            .Select(group => group.OrderByDescending(n => n.InUse).ThenByDescending(n => n.Signal).First())
            .OrderByDescending(network => network.InUse)
            .ThenByDescending(network => network.Signal)
            .ToList();
    }

    /// <summary>nmcli terse output separates fields with ':' and escapes literal colons as '\:'.</summary>
    internal static IEnumerable<List<string>> ParseTerse(string output)
    {
        foreach (var line in output.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = new List<string>();
            var current = new System.Text.StringBuilder();
            for (var i = 0; i < line.Length; i++)
            {
                var c = line[i];
                if (c == '\\' && i + 1 < line.Length) { current.Append(line[++i]); continue; }
                if (c == ':') { fields.Add(current.ToString()); current.Clear(); continue; }
                if (c != '\r') current.Append(c);
            }
            fields.Add(current.ToString());
            yield return fields;
        }
    }

    private static string? FirstLine(string text) =>
        text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
}
