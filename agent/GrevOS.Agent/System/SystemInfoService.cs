namespace GrevOS.Agent.SystemServices;

public sealed record BatteryInfo(int Percent, string Status);

public sealed record SystemInfo(
    string OsName,
    string OsVersion,
    string AgentVersion,
    string Kernel,
    string Device,
    string Hostname,
    long UptimeSeconds,
    BatteryInfo? Battery);

/// <summary>Reads device facts from /etc and /sys. Missing files simply produce "unknown".</summary>
public sealed class SystemInfoService(AgentOptions options)
{
    public SystemInfo Read()
    {
        // /etc/grevos-release (from grevos-branding) names the product; /etc/os-release is the Debian base.
        var grevos = ParseOsRelease(ReadText("/etc/grevos-release"));
        var osRelease = ParseOsRelease(ReadText("/etc/os-release"));
        var baseName = osRelease.GetValueOrDefault("PRETTY_NAME", osRelease.GetValueOrDefault("NAME", "unknown"));
        return new SystemInfo(
            grevos.GetValueOrDefault("NAME", osRelease.GetValueOrDefault("NAME", "GrevOS")),
            grevos.TryGetValue("VERSION", out var grevosVersion)
                ? $"{grevosVersion} ({baseName})"
                : osRelease.GetValueOrDefault("VERSION", osRelease.GetValueOrDefault("VERSION_ID", "unknown")),
            typeof(SystemInfoService).Assembly.GetName().Version?.ToString(3) ?? "0.0.0",
            ReadText("/proc/sys/kernel/osrelease")?.Trim() ?? Environment.OSVersion.VersionString,
            ReadText("/sys/class/dmi/id/product_name")?.Trim() ?? "unknown",
            ReadText("/etc/hostname")?.Trim() ?? Environment.MachineName,
            ReadUptime(),
            ReadBattery());
    }

    /// <summary>The installed GrevOS version from /etc/grevos-release (e.g. 0.2.0), or the agent's own version.</summary>
    public string ReadGrevOSVersion() =>
        ParseOsRelease(ReadText("/etc/grevos-release")).TryGetValue("VERSION", out var version) && version.Length > 0
            ? version
            : typeof(SystemInfoService).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";

    public BatteryInfo? ReadBattery()
    {
        var root = options.SystemPath("/sys/class/power_supply");
        if (!Directory.Exists(root)) return null;
        var battery = Directory.GetDirectories(root, "BAT*").OrderBy(p => p, StringComparer.Ordinal).FirstOrDefault();
        if (battery is null) return null;
        var percent = int.TryParse(File.ReadAllText(Path.Combine(battery, "capacity")).Trim(), out var value) ? value : -1;
        var status = File.Exists(Path.Combine(battery, "status")) ? File.ReadAllText(Path.Combine(battery, "status")).Trim() : "Unknown";
        return new BatteryInfo(percent, status);
    }

    private long ReadUptime()
    {
        var text = ReadText("/proc/uptime");
        if (text is not null && double.TryParse(text.Split(' ')[0], System.Globalization.CultureInfo.InvariantCulture, out var seconds))
        {
            return (long)seconds;
        }
        return Environment.TickCount64 / 1000;
    }

    private string? ReadText(string absolutePath)
    {
        var path = options.SystemPath(absolutePath);
        try { return File.Exists(path) ? File.ReadAllText(path) : null; }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    internal static Dictionary<string, string> ParseOsRelease(string? text)
    {
        var values = new Dictionary<string, string>(StringComparer.Ordinal);
        if (text is null) return values;
        foreach (var line in text.Split('\n'))
        {
            var index = line.IndexOf('=');
            if (index <= 0) continue;
            values[line[..index].Trim()] = line[(index + 1)..].Trim().Trim('"');
        }
        return values;
    }
}
