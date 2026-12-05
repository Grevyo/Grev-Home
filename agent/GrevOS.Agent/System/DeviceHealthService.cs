using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.SystemServices;

/// <param name="HealthPercent">How much charge the battery holds now compared with new (worn batteries hold less).</param>
/// <param name="OnCharger">Plugged in. A Surface with Battery Limit on stops charging at about 50% and says "Not charging".</param>
public sealed record BatteryHealth(int Percent, string Status, bool? OnCharger, int? HealthPercent, int? Cycles);

public sealed record Temperature(string Name, double Celsius);

/// <summary>A reading taken while the screen was running: the newest before each stop is kept.</summary>
public sealed record HealthSample(DateTimeOffset At, double? Processor, int? Battery, bool? OnCharger);

/// <summary>How Grev Home last stopped: shut down properly, or lost power / crashed (no clean stop recorded).</summary>
/// <param name="Clean">The agent was stopped properly (a restart, shutdown or update).</param>
/// <param name="Last">The last reading before it stopped.</param>
public sealed record StopRecord(DateTimeOffset At, bool Clean, HealthSample Last);

/// <summary>How hard it's working right now.</summary>
/// <param name="Case">The warmest case sensor: what a hand feels.</param>
/// <param name="Watts">What the battery reports flowing in or out.</param>
public sealed record DeviceNow(double? Case, int? ProcessorMhz, int? ProcessorTopMhz, int? ProcessorLimitMhz, double? ProcessorUse,
    int? GraphicsMhz, int? GraphicsTopMhz, double? Watts, double? Load, int Cores);

public sealed record DeviceHealth(
    DeviceNow Now,
    BatteryHealth? Battery,
    IReadOnlyList<Temperature> Temperatures,
    double? Processor,
    double? ProcessorMax24h,
    long? StorageTotal,
    long? StorageFree,
    long? MemoryTotal,
    long? MemoryAvailable,
    long UptimeSeconds,
    IReadOnlyList<StopRecord> Stops,
    IReadOnlyList<string> Warnings);

/// <summary>
/// The device's health for Settings → Device health: battery wear and charge, temperatures, storage, memory, and
/// how Grev Home last stopped. A heartbeat file written every minute (with the temperature and battery) tells a
/// proper shutdown from a power cut or crash, and what the device was like just before.
/// </summary>
public sealed class DeviceHealthService
{
    public const double HotCelsius = 85;
    private readonly AgentOptions _options;
    private readonly string _heartbeat;
    private readonly string _connectionString;

    private readonly TaskService? _tasks;

    public DeviceHealthService(AgentOptions options, TaskService? tasks = null)
    {
        _options = options;
        _tasks = tasks;
        Directory.CreateDirectory(options.DataDirectory);
        _heartbeat = Path.Combine(options.DataDirectory, "health-heartbeat.json");
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = false }.ToString();
        Execute("""
            CREATE TABLE IF NOT EXISTS health_samples (at TEXT PRIMARY KEY, processor REAL NULL, battery INTEGER NULL, charger INTEGER NULL);
            CREATE TABLE IF NOT EXISTS health_stops (at TEXT PRIMARY KEY, clean INTEGER NOT NULL, processor REAL NULL, battery INTEGER NULL, charger INTEGER NULL, sampled TEXT NOT NULL);
            """);
    }

    public DeviceHealth Read()
    {
        var battery = ReadBattery();
        var temperatures = ReadTemperatures();
        var processor = Processor(temperatures);
        var since = DateTimeOffset.UtcNow.AddHours(-24).ToString("O");
        var max = Query("SELECT MAX(processor) FROM health_samples WHERE at >= $since", r => r.IsDBNull(0) ? (double?)null : r.GetDouble(0), ("$since", since)).FirstOrDefault();
        if (processor is { } now && (max is null || now > max)) max = now;
        var (total, free) = ReadStorage();
        var meminfo = ReadMeminfo();
        meminfo.TryGetValue("MemTotal", out var memTotal);
        meminfo.TryGetValue("MemAvailable", out var memAvailable);
        var stops = Stops();

        var warnings = new List<string>();
        if (processor >= HotCelsius) warnings.Add($"The processor is very hot ({processor:0}°C). Give it some air and keep it out of the sun.");
        else if (max >= HotCelsius) warnings.Add($"It reached {max:0}°C in the last 24 hours. Very hot, so it may slow down or switch itself off.");
        if (battery?.HealthPercent is < 70 and var health) warnings.Add($"The battery is worn: it holds {health}% of the charge it held when new.");
        if (battery is { OnCharger: false, Status: "Discharging" }) warnings.Add("It isn't on the charger.");
        if (total > 0 && free * 10 < total) warnings.Add("Storage is nearly full.");
        if (memTotal > 0 && memAvailable * 10 < memTotal) warnings.Add("Memory is nearly full.");
        if (stops.FirstOrDefault(s => !s.Clean && s.At > DateTimeOffset.UtcNow.AddDays(-7)) is { } crash)
            warnings.Add(crash.Last.Processor >= HotCelsius
                ? $"Grev Home didn't shut down properly recently, and it was {crash.Last.Processor:0}°C just before: it probably overheated."
                : "Grev Home didn't shut down properly recently: it lost power or crashed.");

        return new DeviceHealth(ReadNow(), battery, temperatures, processor, max, total, free,
            memTotal > 0 ? memTotal : null, memTotal > 0 ? memAvailable : null, ReadUptime(), stops, warnings);
    }

    // ---- heartbeat ---------------------------------------------------------------------------------------

    /// <summary>
    /// At start: turns the last heartbeat into a stop record (clean if the agent was stopped properly), then
    /// starts a new one.
    /// </summary>
    public void Started()
    {
        if (ReadHeartbeat() is { } beat)
        {
            Execute("INSERT OR IGNORE INTO health_stops(at, clean, processor, battery, charger, sampled) VALUES ($at, $clean, $p, $b, $c, $sampled)",
                ("$at", beat.At.ToString("O")), ("$clean", beat.Clean ? 1 : 0), ("$p", beat.Processor), ("$b", beat.Battery),
                ("$c", beat.OnCharger is { } on ? (on ? 1 : 0) : null), ("$sampled", beat.At.ToString("O")));
            Execute("DELETE FROM health_stops WHERE at NOT IN (SELECT at FROM health_stops ORDER BY at DESC LIMIT 20)");
        }
        Beat(keep: true);
    }

    /// <summary>A reading every minute; every fifth one is kept (for a week) for the 24-hour high.</summary>
    public void Beat(bool keep)
    {
        var sample = Sample();
        WriteHeartbeat(sample, clean: false);
        if (!keep) return;
        Execute("INSERT OR REPLACE INTO health_samples(at, processor, battery, charger) VALUES ($at, $p, $b, $c)",
            ("$at", sample.At.ToString("O")), ("$p", sample.Processor), ("$b", sample.Battery), ("$c", sample.OnCharger is { } on ? (on ? 1 : 0) : null));
        Execute("DELETE FROM health_samples WHERE at < $old", ("$old", DateTimeOffset.UtcNow.AddDays(-7).ToString("O")));
    }

    /// <summary>The agent is being stopped properly (restart, shutdown, update).</summary>
    public void Stopping() => WriteHeartbeat(Sample(), clean: true);

    public HealthSample Sample()
    {
        var battery = ReadBattery();
        return new HealthSample(DateTimeOffset.UtcNow, Processor(ReadTemperatures()), battery?.Percent, battery?.OnCharger);
    }

    public IReadOnlyList<StopRecord> Stops() => Query(
        "SELECT at, clean, processor, battery, charger FROM health_stops ORDER BY at DESC LIMIT 5",
        r =>
        {
            var at = DateTimeOffset.Parse(r.GetString(0), CultureInfo.InvariantCulture);
            return new StopRecord(at, r.GetInt32(1) == 1, new HealthSample(at, r.IsDBNull(2) ? null : r.GetDouble(2),
                r.IsDBNull(3) ? null : r.GetInt32(3), r.IsDBNull(4) ? null : r.GetInt32(4) == 1));
        });

    private sealed record Heartbeat(DateTimeOffset At, bool Clean, double? Processor, int? Battery, bool? OnCharger);

    private void WriteHeartbeat(HealthSample sample, bool clean)
    {
        var json = JsonSerializer.Serialize(new Heartbeat(sample.At, clean, sample.Processor, sample.Battery, sample.OnCharger));
        var temp = _heartbeat + ".tmp";
        File.WriteAllText(temp, json);
        File.Move(temp, _heartbeat, overwrite: true);
    }

    private Heartbeat? ReadHeartbeat()
    {
        try { return File.Exists(_heartbeat) ? JsonSerializer.Deserialize<Heartbeat>(File.ReadAllText(_heartbeat)) : null; }
        catch (Exception e) when (e is IOException or JsonException) { return null; }
    }

    // ---- readings ----------------------------------------------------------------------------------------

    public BatteryHealth? ReadBattery()
    {
        var root = _options.SystemPath("/sys/class/power_supply");
        if (!Directory.Exists(root)) return null;
        var supplies = Directory.GetDirectories(root).OrderBy(p => p, StringComparer.Ordinal).ToList();
        var battery = supplies.FirstOrDefault(p => ReadText(Path.Combine(p, "type")) is "Battery" || Path.GetFileName(p).StartsWith("BAT", StringComparison.Ordinal));
        if (battery is null) return null;
        bool? charger = null;
        foreach (var supply in supplies.Where(p => ReadText(Path.Combine(p, "type")) is "Mains" or "USB" || Path.GetFileName(p) is var n && (n.StartsWith("AC", StringComparison.Ordinal) || n.StartsWith("ADP", StringComparison.Ordinal))))
            if (ReadInt(Path.Combine(supply, "online")) is { } online) charger = (charger ?? false) || online == 1;
        var full = ReadLong(Path.Combine(battery, "charge_full")) ?? ReadLong(Path.Combine(battery, "energy_full"));
        var design = ReadLong(Path.Combine(battery, "charge_full_design")) ?? ReadLong(Path.Combine(battery, "energy_full_design"));
        int? health = full > 0 && design > 0 ? (int)Math.Round(Math.Min(100.0, 100.0 * full.Value / design.Value)) : null;
        var cycles = ReadInt(Path.Combine(battery, "cycle_count"));
        return new BatteryHealth(ReadInt(Path.Combine(battery, "capacity")) ?? -1, ReadText(Path.Combine(battery, "status")) ?? "Unknown",
            charger, health, cycles > 0 ? cycles : null);
    }

    public IReadOnlyList<Temperature> ReadTemperatures()
    {
        var root = _options.SystemPath("/sys/class/thermal");
        if (!Directory.Exists(root)) return [];
        var list = new List<Temperature>();
        foreach (var zone in Directory.GetDirectories(root, "thermal_zone*").OrderBy(p => p.Length).ThenBy(p => p, StringComparer.Ordinal))
        {
            if (ReadLong(Path.Combine(zone, "temp")) is not { } milli || milli <= 0 || milli > 150_000) continue;
            var type = ReadText(Path.Combine(zone, "type")) ?? Path.GetFileName(zone);
            list.Add(new Temperature(FriendlyName(type), Math.Round(milli / 1000.0, 1)));
        }
        return list;
    }

    private static string FriendlyName(string type) => type switch
    {
        "x86_pkg_temp" => "Processor",
        "acpitz" => "Board",
        "pch_cannonlake" or "pch_icelake" or "pch_skylake" => "Chipset",
        "iwlwifi_1" or "iwlwifi" => "Wi-Fi",
        "B0D4" or "TCPU" => "Processor (heat sensor)",
        "INT3400 Thermal" => "Thermal control",
        _ => type,
    };

    /// <summary>The processor package temperature, or else the hottest sensor.</summary>
    private static double? Processor(IReadOnlyList<Temperature> temperatures) =>
        temperatures.FirstOrDefault(t => t.Name == "Processor")?.Celsius ?? (temperatures.Count > 0 ? temperatures.Max(t => t.Celsius) : null);

    private DeviceNow ReadNow()
    {
        var thermal = _options.SystemPath("/sys/class/thermal");
        double? warmest = null;
        if (Directory.Exists(thermal))
            foreach (var zone in Directory.GetDirectories(thermal, "thermal_zone*"))
                if (ReadText(Path.Combine(zone, "type")) is { } type && type.StartsWith("SEN", StringComparison.Ordinal) && ReadLong(Path.Combine(zone, "temp")) is > 0 and < 150_000 and var milli)
                    warmest = Math.Max(warmest ?? 0, Math.Round(milli / 1000.0, 1));

        var cpufreq = _options.SystemPath("/sys/devices/system/cpu/cpufreq");
        var policies = Directory.Exists(cpufreq) ? Directory.GetDirectories(cpufreq, "policy*") : [];
        int? Mhz(string file, Func<IEnumerable<long>, double> pick)
        {
            var values = policies.Select(p => ReadLong(Path.Combine(p, file))).OfType<long>().ToList();
            return values.Count > 0 ? (int)Math.Round(pick(values) / 1000) : null;
        }

        int? graphics = null, graphicsTop = null;
        var drm = _options.SystemPath("/sys/class/drm");
        if (Directory.Exists(drm) && Directory.GetDirectories(drm, "card*").OrderBy(p => p, StringComparer.Ordinal).FirstOrDefault(c => File.Exists(Path.Combine(c, "gt_act_freq_mhz"))) is { } card)
        {
            graphics = ReadInt(Path.Combine(card, "gt_act_freq_mhz"));
            graphicsTop = ReadInt(Path.Combine(card, "gt_RP0_freq_mhz")) ?? ReadInt(Path.Combine(card, "gt_max_freq_mhz"));
        }

        double? watts = null;
        var supplies = _options.SystemPath("/sys/class/power_supply");
        if (Directory.Exists(supplies) && Directory.GetDirectories(supplies).OrderBy(p => p, StringComparer.Ordinal).FirstOrDefault(p => Path.GetFileName(p).StartsWith("BAT", StringComparison.Ordinal)) is { } bat)
        {
            if (ReadLong(Path.Combine(bat, "power_now")) is { } micro) watts = Math.Round(Math.Abs(micro) / 1e6, 1);
            else if (ReadLong(Path.Combine(bat, "current_now")) is { } amps && ReadLong(Path.Combine(bat, "voltage_now")) is { } volts) watts = Math.Round(Math.Abs(amps / 1e6 * volts / 1e6), 1);
        }

        double? load = ReadText(_options.SystemPath("/proc/loadavg")) is { } text && double.TryParse(text.Split(' ')[0], CultureInfo.InvariantCulture, out var l) ? l : null;
        return new DeviceNow(warmest, Mhz("scaling_cur_freq", v => v.Average()), Mhz("cpuinfo_max_freq", v => v.Max()), Mhz("scaling_max_freq", v => v.Max()),
            _tasks?.ProcessorUse(), graphics, graphicsTop, watts, load, Environment.ProcessorCount);
    }

    private (long? Total, long? Free) ReadStorage()
    {
        try
        {
            var drive = new DriveInfo(_options.DataDirectory);
            return (drive.TotalSize, drive.AvailableFreeSpace);
        }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { return (null, null); }
    }

    /// <summary>/proc/meminfo in bytes.</summary>
    private Dictionary<string, long> ReadMeminfo()
    {
        var values = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var line in (ReadText(_options.SystemPath("/proc/meminfo"), whole: true) ?? "").Split('\n'))
        {
            var parts = line.Split(':', 2);
            if (parts.Length == 2 && long.TryParse(parts[1].Trim().Split(' ')[0], CultureInfo.InvariantCulture, out var kb)) values[parts[0].Trim()] = kb * 1024;
        }
        return values;
    }

    private long ReadUptime() =>
        ReadText(_options.SystemPath("/proc/uptime")) is { } text && double.TryParse(text.Split(' ')[0], CultureInfo.InvariantCulture, out var seconds)
            ? (long)seconds : Environment.TickCount64 / 1000;

    private static string? ReadText(string path, bool whole = false)
    {
        try { return File.Exists(path) ? (whole ? File.ReadAllText(path) : File.ReadAllText(path).Trim()) : null; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }

    private static long? ReadLong(string path) => long.TryParse(ReadText(path), CultureInfo.InvariantCulture, out var v) ? v : null;
    private static int? ReadInt(string path) => int.TryParse(ReadText(path), CultureInfo.InvariantCulture, out var v) ? v : null;

    private int Execute(string sql, params (string Name, object? Value)[] parameters)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        return command.ExecuteNonQuery();
    }

    private List<T> Query<T>(string sql, Func<SqliteDataReader, T> map, params (string Name, object? Value)[] parameters)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        using var reader = command.ExecuteReader();
        var rows = new List<T>();
        while (reader.Read()) rows.Add(map(reader));
        return rows;
    }
}

/// <summary>Takes a reading every minute, and marks a proper stop when the agent shuts down.</summary>
public sealed class DeviceHealthWorker(DeviceHealthService health, ILogger<DeviceHealthWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try { health.Started(); } catch (Exception e) { log.LogWarning(e, "Device health: could not start the heartbeat"); }
        var minute = 0;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
        {
            try { health.Beat(keep: ++minute % 5 == 0); } catch (Exception e) { log.LogWarning(e, "Device health: reading failed"); }
        }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        try { health.Stopping(); } catch (Exception e) { log.LogWarning(e, "Device health: could not record the stop"); }
        await base.StopAsync(cancellationToken);
    }
}
