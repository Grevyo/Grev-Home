using System.Globalization;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

public sealed record HeatEvent(DateTimeOffset At, string Text);

/// <param name="Processor">The processor's own temperature (x86_pkg_temp).</param>
/// <param name="TopMhz">The processor's own top speed.</param>
/// <param name="LimitMhz">The top speed allowed now.</param>
public sealed record HeatStatus(bool Available, bool On, double? Processor, double HotCelsius, int TopMhz, int LimitMhz, int FloorMhz, string State, IReadOnlyList<HeatEvent> Recent);

/// <summary>
/// Keeps the processor from overheating without making Grev Home feel slow: it does nothing until the processor itself
/// stays above <see cref="Hot"/> for a few minutes, then lowers the processor's top speed a step at a time (never below
/// <see cref="FloorMhz"/>), and gives it back as it cools. 0.3.32 watched the case sensors (SEN1…), but on the Surface
/// some sit beside the processor and read over 45°C while the case feels cool, which held it at 2 GHz. It reads files the kernel already keeps, every
/// <see cref="Every"/>, which costs next to nothing. The grevos-agent package lets the agent's group write the speed
/// limit (tmpfiles.d/grevos-power.conf).
/// </summary>
public sealed class HeatService(AgentOptions options, HomeStore store, ILogger<HeatService> logger)
{
    public static readonly TimeSpan Every = TimeSpan.FromSeconds(10);
    public const double Hot = 90, Cool = 80;
    public const int FloorMhz = 2000, StepMhz = 300;
    private static readonly TimeSpan HotFor = TimeSpan.FromMinutes(3), Between = TimeSpan.FromMinutes(1);
    private const string Setting = "device.heat";
    private readonly object _gate = new();
    private readonly List<HeatEvent> _recent = [];
    private DateTimeOffset? _hotSince, _coolSince, _lastStep;
    private double? _heat;
    private int _limit;

    public HeatStatus Get()
    {
        lock (_gate)
        {
            var top = TopMhz();
            var limit = _limit > 0 ? _limit : top;
            var on = IsOn();
            var available = top > 0 && Limits().Count > 0 && Processor() is not null;
            var state = !available ? "This device can't be managed."
                : !on ? "Off: the processor can always run at full speed."
                : limit < top ? $"Cooling down: top speed held at {limit / 1000.0:0.0} GHz until the processor cools."
                : "Not needed: running at full speed.";
            return new HeatStatus(available, on, _heat ?? Processor(), Hot, top, limit, FloorMhz, state, [.. _recent.AsEnumerable().Reverse()]);
        }
    }

    public HeatStatus Set(bool on)
    {
        store.SetSetting(Setting, on ? "on" : "off");
        lock (_gate)
        {
            _hotSince = _coolSince = null;
            if (!on && _limit > 0 && _limit < TopMhz()) { Write(TopMhz()); Note("Turned off: back to full speed."); }
        }
        return Get();
    }

    private bool IsOn() => store.GetSetting(Setting) is not "off";

    /// <summary>At start and stop: full speed (a limit left by a crash or an update isn't kept).</summary>
    public void Restore()
    {
        lock (_gate)
        {
            _hotSince = _coolSince = _lastStep = null;
            if (TopMhz() is > 0 and var top) Write(top);
        }
    }

    /// <summary>One look at the case temperature, every <see cref="Every"/>.</summary>
    public void Tick(DateTimeOffset now)
    {
        lock (_gate)
        {
            var top = TopMhz();
            _heat = Processor();
            if (top <= 0 || _heat is not { } heat || !IsOn()) return;
            if (_limit <= 0) _limit = top;
            var ready = _lastStep is not { } last || now - last >= Between;
            if (heat >= Hot)
            {
                _coolSince = null;
                _hotSince ??= now;
                if (now - _hotSince >= HotFor && ready && _limit > FloorMhz)
                {
                    Write(Math.Max(FloorMhz, _limit - StepMhz));
                    _lastStep = now;
                    Note($"The processor was {heat:0}°C, so the top speed is now {_limit / 1000.0:0.0} GHz.");
                }
            }
            else if (heat <= Cool)
            {
                _hotSince = null;
                _coolSince ??= now;
                if (_limit < top && now - _coolSince >= Between && ready)
                {
                    Write(Math.Min(top, _limit + StepMhz));
                    _lastStep = now;
                    Note(_limit >= top ? $"The processor cooled to {heat:0}°C: back to full speed." : $"The processor cooled to {heat:0}°C, so the top speed is now {_limit / 1000.0:0.0} GHz.");
                }
            }
            else _hotSince = _coolSince = null; // between the two: hold
        }
    }

    private void Note(string text)
    {
        _recent.Add(new HeatEvent(DateTimeOffset.UtcNow, text));
        if (_recent.Count > 12) _recent.RemoveAt(0);
        logger.LogInformation("Heat: {Text}", text);
    }

    private void Write(int mhz)
    {
        _limit = mhz;
        try { foreach (var file in Limits()) File.WriteAllText(file, (mhz * 1000).ToString(CultureInfo.InvariantCulture)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { logger.LogWarning("The processor's top speed can't be changed: {Message}", ex.Message); }
    }

    /// <summary>The processor's temperature, or null when it has no sensor.</summary>
    internal double? Processor()
    {
        var root = options.SystemPath("/sys/class/thermal");
        if (!Directory.Exists(root)) return null;
        double? warmest = null;
        foreach (var zone in Directory.GetDirectories(root, "thermal_zone*"))
        {
            if (Read(Path.Combine(zone, "type")) is not "x86_pkg_temp") continue;
            if (long.TryParse(Read(Path.Combine(zone, "temp")), CultureInfo.InvariantCulture, out var milli) && milli is > 0 and < 150_000)
                warmest = Math.Max(warmest ?? 0, milli / 1000.0);
        }
        return warmest;
    }

    private int TopMhz()
    {
        var root = options.SystemPath("/sys/devices/system/cpu/cpufreq");
        if (!Directory.Exists(root)) return 0;
        return Directory.GetDirectories(root, "policy*")
            .Select(p => long.TryParse(Read(Path.Combine(p, "cpuinfo_max_freq")), CultureInfo.InvariantCulture, out var khz) ? (int)(khz / 1000) : 0)
            .DefaultIfEmpty(0).Max();
    }

    private List<string> Limits()
    {
        var root = options.SystemPath("/sys/devices/system/cpu/cpufreq");
        if (!Directory.Exists(root)) return [];
        return [.. Directory.GetDirectories(root, "policy*").Select(p => Path.Combine(p, "scaling_max_freq")).Where(File.Exists).Order(StringComparer.Ordinal)];
    }

    private static string? Read(string path)
    {
        try { return File.Exists(path) ? File.ReadAllText(path).Trim() : null; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }
}

/// <summary>Looks at the processor's temperature, and the battery for Performance mode, every 10 seconds.</summary>
public sealed class HeatWorker(HeatService heat, CoolingService cooling, ILogger<HeatWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        heat.Restore();
        using var timer = new PeriodicTimer(HeatService.Every);
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
        {
            try { heat.Tick(DateTimeOffset.UtcNow); } catch (Exception e) { log.LogWarning(e, "Heat: reading failed"); }
            try { cooling.Tick(); } catch (Exception e) { log.LogWarning(e, "Processor mode: reading failed"); }
        }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        heat.Restore();
        await base.StopAsync(cancellationToken);
    }
}
