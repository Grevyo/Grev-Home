using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

/// <param name="Mode">The chosen mode.</param>
/// <param name="Resting">Performance was chosen, but the battery is low, so it runs as Normal until it's charged.</param>
public sealed record CoolingInfo(bool Available, string Mode, bool Resting = false);

/// <summary>
/// How hard the processor works. "normal" is quick to speed up when Grev Home is touched, and leaves the Surface's own
/// power mode alone. "cool" waits a little longer and uses the Surface's low-power mode, so it runs cooler and feels a
/// bit slower. "fast" always prefers speed and uses the Surface's best-performance mode, so it runs warmer and uses
/// more power; it goes back to Normal by itself while the battery is low and not charging. The grevos-agent package
/// lets the agent's group write these files (tmpfiles.d/grevos-power.conf), so no root helper is needed.
/// </summary>
public sealed class CoolingService(AgentOptions options, HomeStore store, DeviceHealthService health, ILogger<CoolingService> logger)
{
    public static readonly string[] Modes = ["normal", "cool", "fast"];
    /// <summary>Performance rests at or below this, unless the tablet is charging.</summary>
    public const int LowBattery = 20;
    private const string Setting = "device.cooling";
    private static readonly string[] Ours = ["low-power", "performance"];
    private readonly object _gate = new();
    /// <summary>The Surface's own power mode before Cooler or Performance changed it, to give back. 0.3.30 to 0.3.32
    /// set "balanced" at every start, which could be slower than what the Surface chose itself, so Normal leaves it alone.</summary>
    private string? _ownProfile;
    /// <summary>The mode last written, so a check every 10 seconds only writes when something changes.</summary>
    private string? _applied;

    public CoolingInfo Get()
    {
        var mode = Chosen();
        return new(Preferences().Count > 0, mode, mode == "fast" && Running() != "fast");
    }

    public CoolingInfo Set(string mode)
    {
        if (!Modes.Contains(mode)) throw new ArgumentException("That isn't a choice.");
        store.SetSetting(Setting, mode);
        Apply();
        return Get();
    }

    /// <summary>Puts the chosen mode back at start (the files go back to normal at every start).</summary>
    public void Apply()
    {
        lock (_gate)
        {
            _applied = null;
            Write(Running());
        }
    }

    /// <summary>Every 10 seconds (HeatWorker): Performance rests while the battery is low, and comes back when it's charged.</summary>
    public void Tick()
    {
        lock (_gate)
        {
            if (Running() is var mode && mode != _applied) Write(mode);
        }
    }

    private string Chosen() => store.GetSetting(Setting) is { } mode && Modes.Contains(mode) ? mode : "normal";

    /// <summary>The mode that runs now: Performance runs as Normal while the battery is low and not charging.</summary>
    private string Running()
    {
        var mode = Chosen();
        if (mode != "fast") return mode;
        var battery = health.ReadBattery();
        return battery is { Percent: >= 0 and var percent, OnCharger: not true } && percent <= LowBattery ? "normal" : mode;
    }

    private void Write(string mode)
    {
        try
        {
            foreach (var file in Preferences())
                File.WriteAllText(file, mode switch { "cool" => "balance_power", "fast" => "performance", _ => "balance_performance" });
            var profile = options.SystemPath("/sys/firmware/acpi/platform_profile");
            if (File.Exists(profile))
            {
                var now = File.ReadAllText(profile).Trim();
                var wanted = mode switch { "cool" => "low-power", "fast" => "performance", _ => null };
                if (wanted is not null && !Offers(wanted)) wanted = null;
                if (wanted is not null && now != wanted)
                {
                    if (!Ours.Contains(now)) _ownProfile = now;
                    File.WriteAllText(profile, wanted);
                }
                else if (wanted is null && Ours.Contains(now))
                {
                    File.WriteAllText(profile, _ownProfile ?? "balanced");
                    _ownProfile = null;
                }
            }
            if (_applied is not null && mode != _applied) logger.LogInformation("Processor: now {Mode}", mode);
            _applied = mode;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { logger.LogWarning("The processor's setting can't be changed: {Message}", ex.Message); }
    }

    /// <summary>Whether the Surface has that power mode (all of them, when it doesn't say).</summary>
    private bool Offers(string profile)
    {
        var choices = options.SystemPath("/sys/firmware/acpi/platform_profile_choices");
        return !File.Exists(choices) || File.ReadAllText(choices).Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Contains(profile);
    }

    private List<string> Preferences()
    {
        var root = options.SystemPath("/sys/devices/system/cpu/cpufreq");
        if (!Directory.Exists(root)) return [];
        return [.. Directory.GetDirectories(root, "policy*").Select(p => Path.Combine(p, "energy_performance_preference")).Where(File.Exists).Order(StringComparer.Ordinal)];
    }
}
