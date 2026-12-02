namespace GrevOS.Agent.SystemServices;

public sealed record BrightnessInfo(bool Available, int Percent);

/// <summary>
/// Screen brightness through /sys/class/backlight. The grevos-agent package installs a udev rule that lets
/// the agent's group write the brightness file, so no root helper is needed.
/// </summary>
public sealed class DisplayService(AgentOptions options)
{
    /// <summary>Never go fully dark through the slider; the screen schedule handles "off".</summary>
    private const int MinimumPercent = 5;

    public BrightnessInfo Get()
    {
        var device = FindBacklight();
        if (device is null) return new BrightnessInfo(false, 100);
        var (current, max) = Read(device);
        return new BrightnessInfo(true, max <= 0 ? 100 : (int)Math.Round(current * 100.0 / max));
    }

    public BrightnessInfo Set(int percent)
    {
        var device = FindBacklight() ?? throw new InvalidOperationException("No backlight device was found.");
        var (_, max) = Read(device);
        var clamped = Math.Clamp(percent, MinimumPercent, 100);
        var raw = (int)Math.Round(max * clamped / 100.0);
        File.WriteAllText(Path.Combine(device, "brightness"), raw.ToString(System.Globalization.CultureInfo.InvariantCulture));
        return new BrightnessInfo(true, clamped);
    }

    private string? FindBacklight()
    {
        var root = options.SystemPath("/sys/class/backlight");
        if (!Directory.Exists(root)) return null;
        return Directory.GetDirectories(root).Concat(Directory.GetFiles(root))
            .Where(path => File.Exists(Path.Combine(path, "max_brightness")))
            .OrderBy(path => path, StringComparer.Ordinal)
            .FirstOrDefault();
    }

    private static (int Current, int Max) Read(string device)
    {
        static int ReadInt(string path) =>
            int.TryParse(File.ReadAllText(path).Trim(), out var value) ? value : 0;
        return (ReadInt(Path.Combine(device, "brightness")), ReadInt(Path.Combine(device, "max_brightness")));
    }
}
