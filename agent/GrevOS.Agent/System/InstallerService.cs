using System.Text.Json;

namespace GrevOS.Agent.SystemServices;

/// <summary>A disk GrevOS could be installed on.</summary>
public sealed record InstallDisk(string Path, string Name, long SizeBytes, string Model, string Kind, bool Removable);

/// <summary>What the root-side installer (grevos-install) last wrote to /run/grevos-install/status.json.</summary>
public sealed record InstallStatus(string State, string Message, int Percent, string? Time);

public sealed record InstallerInfo(
    bool Active,
    string Version,
    string Model,
    bool Surface,
    BatteryInfo? Battery,
    IReadOnlyList<InstallDisk> Disks,
    string? RecommendedDisk,
    InstallStatus? Status,
    bool Busy);

/// <summary>
/// The touch installer on the GrevOS USB stick. The USB stick boots GrevOS itself with "grevos.installer" on
/// the kernel command line, and Grev Home shows the installer instead of the first-run setup. The agent
/// (unprivileged) only lists disks and writes the request; grevos-install.service does the install as root,
/// which the installer's polkit rule allows.
/// </summary>
public sealed class InstallerService(AgentOptions options, ICommandRunner runner, SystemInfoService systemInfo)
{
    public const string RequestFile = "request.json";
    public const string StatusFile = "status.json";
    private static readonly string[] BusyStates = ["starting", "preparing", "copying", "configuring"];
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>True when this is the GrevOS installer USB stick rather than an installed system.</summary>
    public bool IsActive
    {
        get
        {
            try
            {
                var cmdline = File.ReadAllText(options.SystemPath("/proc/cmdline"));
                return cmdline.Split((char[])[' ', '\n', '\t'], StringSplitOptions.RemoveEmptyEntries).Contains("grevos.installer");
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
        }
    }

    public async Task<InstallerInfo> GetInfoAsync(CancellationToken cancellationToken)
    {
        if (!IsActive) return new InstallerInfo(false, "", "", false, null, [], null, null, false);
        var system = systemInfo.Read();
        var disks = await ListDisksAsync(cancellationToken);
        var status = ReadStatus();
        // Prefer the built-in drive: the biggest non-removable NVMe/SATA disk.
        var recommended = disks.Where(d => !d.Removable).OrderByDescending(d => d.Kind == "nvme").ThenByDescending(d => d.SizeBytes)
            .FirstOrDefault() ?? (disks.Count == 1 ? disks[0] : null);
        return new InstallerInfo(true, systemInfo.ReadGrevOSVersion(), system.Device, system.Device.Contains("Surface", StringComparison.OrdinalIgnoreCase),
            system.Battery, disks, recommended?.Path, status, status is not null && BusyStates.Contains(status.State));
    }

    /// <summary>Disks that can take GrevOS: whole disks of at least 16 GB, not read-only, not the USB stick it started from.</summary>
    public async Task<IReadOnlyList<InstallDisk>> ListDisksAsync(CancellationToken cancellationToken)
    {
        var result = await runner.RunAsync("lsblk", ["--json", "--bytes", "--output", "NAME,PATH,SIZE,MODEL,TRAN,RM,RO,TYPE,MOUNTPOINTS"], cancellationToken);
        if (result.ExitCode != 0) return [];
        var disks = new List<InstallDisk>();
        try
        {
            using var doc = JsonDocument.Parse(result.Output);
            if (!doc.RootElement.TryGetProperty("blockdevices", out var devices)) return [];
            foreach (var device in devices.EnumerateArray())
            {
                if (Str(device, "type") != "disk" || Bool(device, "ro") || ContainsLiveMedium(device)) continue;
                var size = device.TryGetProperty("size", out var s) && s.TryGetInt64(out var bytes) ? bytes : 0;
                if (size < 16L * 1000 * 1000 * 1000) continue;
                var name = Str(device, "name");
                if (name.StartsWith("zram", StringComparison.Ordinal) || name.StartsWith("loop", StringComparison.Ordinal)) continue;
                var transport = Str(device, "tran");
                var kind = name.StartsWith("nvme", StringComparison.Ordinal) ? "nvme" : transport is "usb" ? "usb" : transport is { Length: > 0 } ? transport : "disk";
                disks.Add(new InstallDisk(Str(device, "path") is { Length: > 0 } p ? p : $"/dev/{name}", name, size,
                    Str(device, "model").Trim(), kind, Bool(device, "rm") || transport == "usb"));
            }
        }
        catch (JsonException) { return []; }
        return disks;
    }

    /// <summary>Starts the install on <paramref name="disk"/>. Returns an error message, or null when it has started.</summary>
    public async Task<string?> StartAsync(string? disk, string? password, CancellationToken cancellationToken)
    {
        if (!IsActive) return "This is not the GrevOS installer.";
        if (ReadStatus() is { } status && BusyStates.Contains(status.State)) return "GrevOS is already being installed.";
        var disks = await ListDisksAsync(cancellationToken);
        if (disks.FirstOrDefault(d => d.Path == disk) is not { } target) return "Choose the disk to install GrevOS on.";
        if (password is { Length: > 0 } && (password.Length < 8 || password.Length > 64)) return "The admin password needs 8 to 64 characters.";
        if (password is not null && password.Any(char.IsControl)) return "The admin password can't contain that character.";

        var directory = options.SystemPath(options.InstallerRunDirectory);
        var requestPath = Path.Combine(directory, RequestFile);
        var request = JsonSerializer.Serialize(new { disk = target.Path, password = password ?? "" }, Json);
        try
        {
            Directory.CreateDirectory(directory);
            await using var stream = new FileStream(requestPath, FileMode.Create, FileAccess.Write, FileShare.None);
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(requestPath, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            await stream.WriteAsync(System.Text.Encoding.UTF8.GetBytes(request), cancellationToken);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return $"The installer could not be started ({ex.Message}). Nothing has been erased.";
        }
        var started = await runner.RunAsync("systemctl", ["start", "--no-block", "grevos-install.service"], cancellationToken);
        if (started.ExitCode != 0)
        {
            File.Delete(requestPath);
            return $"Could not start the installer: {started.Error.Split('\n')[0].Trim()}";
        }
        return null;
    }

    public async Task<string?> PowerAsync(bool restart, CancellationToken cancellationToken)
    {
        if (!IsActive) return "This is not the GrevOS installer.";
        var result = await runner.RunAsync("systemctl", [restart ? "reboot" : "poweroff"], cancellationToken);
        return result.ExitCode == 0 ? null : "Could not turn the device off. Hold the power button instead.";
    }

    private InstallStatus? ReadStatus()
    {
        var path = Path.Combine(options.SystemPath(options.InstallerRunDirectory), StatusFile);
        try
        {
            return File.Exists(path) && JsonSerializer.Deserialize<InstallStatus>(File.ReadAllText(path), Json) is { State.Length: > 0 } status ? status : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    private static bool ContainsLiveMedium(JsonElement device)
    {
        if (device.TryGetProperty("mountpoints", out var mounts) && mounts.ValueKind == JsonValueKind.Array &&
            mounts.EnumerateArray().Any(m => m.ValueKind == JsonValueKind.String && m.GetString() is "/run/live/medium" or "/lib/live/mount/medium"))
            return true;
        return device.TryGetProperty("children", out var children) && children.ValueKind == JsonValueKind.Array &&
               children.EnumerateArray().Any(ContainsLiveMedium);
    }

    private static string Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private static bool Bool(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && (v.ValueKind == JsonValueKind.True || (v.ValueKind == JsonValueKind.String && v.GetString() is "1" or "true"));
}
