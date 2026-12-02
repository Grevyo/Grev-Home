using System.Diagnostics;

namespace GrevOS.Agent.SystemServices;

public sealed record WifiNetwork(string Ssid, int Signal, string Security, bool InUse);

public sealed record WifiStatus(bool Available, bool Connected, string? Ssid);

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
    public async Task<WifiStatus> GetStatusAsync(CancellationToken cancellationToken)
    {
        var result = await runner.RunAsync("nmcli", ["-t", "-f", "ACTIVE,SSID", "device", "wifi", "list", "--rescan", "no"], cancellationToken);
        if (result.ExitCode != 0) return new WifiStatus(false, false, null);
        var active = ParseTerse(result.Output)
            .FirstOrDefault(fields => fields.Count >= 2 && fields[0] == "yes");
        return new WifiStatus(true, active is not null, active?[1]);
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
            throw new InvalidOperationException(FirstLine(result.Error) ?? $"Could not connect to {ssid}.");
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
