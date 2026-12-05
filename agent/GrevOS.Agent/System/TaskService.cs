using System.Globalization;

namespace GrevOS.Agent.SystemServices;

/// <param name="Name">What it is, in words ("Screen: graphics").</param>
/// <param name="Command">The program's own name.</param>
/// <param name="Processor">Share of the whole processor (all cores) since the last look, 0 to 100.</param>
public sealed record TaskInfo(int Pid, string Name, string Command, string User, double Processor, long Memory);

/// <param name="Processor">The whole processor's use since the last look, 0 to 100.</param>
public sealed record TaskList(double? Processor, int Count, IReadOnlyList<TaskInfo> Tasks);

/// <summary>
/// Admin → Tasks: what's running and how hard it works, read from /proc (nothing is started to find out). The
/// processor's use is measured between one look and the next.
/// </summary>
public sealed class TaskService(AgentOptions options)
{
    private const double Ticks = 100; // USER_HZ on Linux
    private readonly object _gate = new();
    private Dictionary<int, long> _before = [];
    private (long Busy, long Total)? _cpuBefore;
    private double? _cpuUse;
    private DateTimeOffset _at = DateTimeOffset.MinValue, _cpuAt = DateTimeOffset.MinValue;
    private Dictionary<string, string>? _users;

    /// <summary>The whole processor's use since the last time it was asked (or the last answer, if that was moments ago).</summary>
    public double? ProcessorUse()
    {
        lock (_gate)
        {
            if (DateTimeOffset.UtcNow - _cpuAt < TimeSpan.FromSeconds(1)) return _cpuUse;
            var line = Read(options.SystemPath("/proc/stat"))?.Split('\n').FirstOrDefault(l => l.StartsWith("cpu ", StringComparison.Ordinal));
            if (line is null) return null;
            var n = line.Split(' ', StringSplitOptions.RemoveEmptyEntries).Skip(1).Select(v => long.TryParse(v, CultureInfo.InvariantCulture, out var x) ? x : 0).ToArray();
            if (n.Length < 5) return null;
            var idle = n[3] + n[4];
            var total = n.Take(Math.Min(8, n.Length)).Sum();
            if (_cpuBefore is { } b && total > b.Total) _cpuUse = Math.Round(100.0 * (total - idle - b.Busy) / (total - b.Total), 1);
            _cpuBefore = (total - idle, total);
            _cpuAt = DateTimeOffset.UtcNow;
            return _cpuUse;
        }
    }

    public TaskList List(int most = 40)
    {
        lock (_gate)
        {
            var proc = options.SystemPath("/proc");
            var now = DateTimeOffset.UtcNow;
            var seconds = Math.Max(0.5, (now - _at).TotalSeconds);
            var cores = Math.Max(1, Environment.ProcessorCount);
            var ticks = new Dictionary<int, long>();
            var tasks = new List<TaskInfo>();
            double kernel = 0;
            if (Directory.Exists(proc))
            {
                foreach (var dir in Directory.EnumerateDirectories(proc))
                {
                    if (!int.TryParse(Path.GetFileName(dir), CultureInfo.InvariantCulture, out var pid)) continue;
                    var stat = Read(Path.Combine(dir, "stat"));
                    if (stat is null) continue;
                    var close = stat.LastIndexOf(')');
                    if (close < 0) continue;
                    var fields = stat[(close + 2)..].Split(' ');
                    if (fields.Length < 13 || !long.TryParse(fields[11], CultureInfo.InvariantCulture, out var user) || !long.TryParse(fields[12], CultureInfo.InvariantCulture, out var system)) continue;
                    var used = user + system;
                    ticks[pid] = used;
                    var share = _before.TryGetValue(pid, out var was) && used >= was ? 100.0 * (used - was) / Ticks / seconds / cores : 0;
                    var command = stat[(stat.IndexOf('(') + 1)..close];
                    var line = (Read(Path.Combine(dir, "cmdline")) ?? "").Replace('\0', ' ').Trim();
                    if (line.Length == 0) { kernel += share; continue; } // kernel threads: one line for them all
                    var (memory, uid) = Status(Path.Combine(dir, "status"));
                    tasks.Add(new TaskInfo(pid, Friendly(command, line), command, UserName(uid), Math.Round(share, 1), memory));
                }
            }
            _before = ticks;
            _at = now;
            if (kernel >= 0.1) tasks.Add(new TaskInfo(0, "Linux itself (kernel)", "kernel", "root", Math.Round(kernel, 1), 0));
            return new TaskList(ProcessorUse(), tasks.Count, [.. tasks.OrderByDescending(t => t.Processor).ThenByDescending(t => t.Memory).Take(most)]);
        }
    }

    /// <summary>What each program is, for people.</summary>
    internal static string Friendly(string command, string line)
    {
        if (command.StartsWith("chrom", StringComparison.Ordinal))
            return line.Contains("--type=gpu-process", StringComparison.Ordinal) ? "Screen: graphics"
                : line.Contains("--type=renderer", StringComparison.Ordinal) ? "Screen: a page"
                : line.Contains("--type=utility", StringComparison.Ordinal) ? "Screen: helper"
                : line.Contains("--type=", StringComparison.Ordinal) ? "Screen: helper"
                : "Screen (Chromium)";
        return command switch
        {
            "GrevOS.Agent" => "GrevOS Agent (Grev Home's service)",
            "ffmpeg" => "Making a photo or video easy to show",
            "cage" => "Screen frame",
            "sway" => "App frame",
            "Xwayland" => "App display (older apps)",
            "wayvnc" => "Remote control",
            "pipewire" or "pipewire-pulse" or "wireplumber" => "Sound",
            "NetworkManager" or "wpa_supplicant" or "dhclient" => "Wi-Fi and network",
            "bluetoothd" => "Bluetooth",
            "ollama" => "Local AI",
            "sshd" or "sshd-session" => "Remote login (SSH)",
            "iio-sensor-pro" => "Light and turn sensors",
            "thermald" => "thermald (heat control)",
            "systemd-journal" => "System log",
            "systemd-logind" => "Sign-ins and power keys",
            "systemd-udevd" => "Device detection",
            "systemd-timesyn" => "Clock",
            "systemd" => "System manager",
            "cron" => "Scheduled jobs",
            "dbus-daemon" or "dbus-broker" => "System messages",
            "polkitd" => "Permissions",
            "upowerd" => "Battery",
            "agetty" => "Text sign-in",
            _ => command,
        };
    }

    private static (long Memory, string Uid) Status(string path)
    {
        long memory = 0;
        var uid = "";
        foreach (var line in (Read(path) ?? "").Split('\n'))
        {
            if (line.StartsWith("VmRSS:", StringComparison.Ordinal) && long.TryParse(line[6..].Trim().Split(' ')[0], CultureInfo.InvariantCulture, out var kb)) memory = kb * 1024;
            else if (line.StartsWith("Uid:", StringComparison.Ordinal)) uid = line[4..].Trim().Split('\t', ' ')[0];
        }
        return (memory, uid);
    }

    private string UserName(string uid)
    {
        _users ??= (Read(options.SystemPath("/etc/passwd")) ?? "").Split('\n').Select(l => l.Split(':')).Where(p => p.Length > 2)
            .GroupBy(p => p[2]).ToDictionary(g => g.Key, g => g.First()[0]);
        return _users.TryGetValue(uid, out var name) ? name : uid;
    }

    private static string? Read(string path)
    {
        try { return File.Exists(path) ? File.ReadAllText(path) : null; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }
}
