using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

public sealed record CoolingInfo(bool Available, string Mode);

/// <summary>
/// How hard the processor works: "normal" is quick to speed up when Grev Home is touched; "cool" waits a little
/// longer and uses the Surface's low-power setting, so it runs cooler and feels a bit slower. The grevos-agent
/// package lets the agent's group write these files (tmpfiles.d/grevos-power.conf), so no root helper is needed.
/// </summary>
public sealed class CoolingService(AgentOptions options, HomeStore store, ILogger<CoolingService> logger)
{
    public static readonly string[] Modes = ["normal", "cool"];
    private const string Setting = "device.cooling";
    /// <summary>The Surface's own power mode before Cooler changed it, to give back. 0.3.30 to 0.3.32 set "balanced" at
    /// every start, which could be slower than what the Surface chose itself, so Normal leaves it alone.</summary>
    private string? _ownProfile;

    public CoolingInfo Get() => new(Preferences().Count > 0, store.GetSetting(Setting) is "cool" ? "cool" : "normal");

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
        var cool = Get().Mode == "cool";
        try
        {
            foreach (var file in Preferences()) File.WriteAllText(file, cool ? "balance_power" : "balance_performance");
            var profile = options.SystemPath("/sys/firmware/acpi/platform_profile");
            if (!File.Exists(profile)) return;
            var now = File.ReadAllText(profile).Trim();
            if (cool && now != "low-power") { _ownProfile = now; File.WriteAllText(profile, "low-power"); }
            else if (!cool && now == "low-power") { File.WriteAllText(profile, _ownProfile ?? "balanced"); _ownProfile = null; }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { logger.LogWarning("The processor's setting can't be changed: {Message}", ex.Message); }
    }

    private List<string> Preferences()
    {
        var root = options.SystemPath("/sys/devices/system/cpu/cpufreq");
        if (!Directory.Exists(root)) return [];
        return [.. Directory.GetDirectories(root, "policy*").Select(p => Path.Combine(p, "energy_performance_preference")).Where(File.Exists).Order(StringComparer.Ordinal)];
    }
}
