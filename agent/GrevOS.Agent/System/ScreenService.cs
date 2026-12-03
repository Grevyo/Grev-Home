using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

public sealed record ScreenMode(int Width, int Height, double Refresh);

/// <param name="Modes">What can be chosen. Empty when the screen can't be changed here.</param>
/// <param name="Trying">A new mode is showing, and goes back by itself unless it is kept.</param>
public sealed record ScreenInfo(ScreenMode? Current, IReadOnlyList<ScreenMode> Modes, bool Trying);

/// <summary>
/// The screen's resolution and refresh rate. Like the volume, the kiosk's screen-mode program does the work, through
/// /run/grevos-apps/screen.json and /run/grevos-kiosk/screen.json. A new mode has to be kept within
/// <see cref="TryFor"/>, or the old one comes back: with only a touchscreen, nobody could undo one that shows nothing.
/// </summary>
public sealed class ScreenService : IDisposable
{
    private sealed record Wanted(ScreenMode? Mode);
    private sealed record KioskMode(int Width, int Height, double Refresh, bool Preferred);
    private sealed record Kiosk(bool BuiltIn, ScreenMode? Current, KioskMode[] Modes);
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private readonly AgentOptions options;
    private readonly HomeStore store;
    private readonly ILogger<ScreenService> logger;
    private readonly Lock gate = new();
    private readonly Timer goBack;
    private ScreenMode? trying;

    public TimeSpan TryFor { get; set; } = TimeSpan.FromSeconds(20);

    public ScreenService(AgentOptions options, HomeStore store, ILogger<ScreenService> logger)
    {
        (this.options, this.store, this.logger) = (options, store, logger);
        goBack = new Timer(_ => GoBack());
    }

    public ScreenInfo Get()
    {
        var kiosk = Read();
        lock (gate) return new ScreenInfo(kiosk?.Current, kiosk is null ? [] : Choices(kiosk), trying is not null);
    }

    /// <summary>The screen's modes, and for a built-in screen with a single resolution, smaller ones that fit it exactly.</summary>
    private static List<ScreenMode> Choices(Kiosk kiosk)
    {
        var modes = kiosk.Modes.Select(m => new ScreenMode(m.Width, m.Height, m.Refresh)).Distinct().ToList();
        if (kiosk.BuiltIn && modes.Select(m => (m.Width, m.Height)).Distinct().Count() == 1)
        {
            var own = modes.MaxBy(m => m.Refresh)!;
            foreach (var part in new[] { 0.75, 0.5 })
            {
                var (width, height) = (own.Width * part, own.Height * part);
                if (height >= 720 && width % 1 == 0 && height % 1 == 0) modes.Add(new ScreenMode((int)width, (int)height, Math.Round(own.Refresh)));
            }
        }
        return modes.OrderByDescending(m => m.Width * m.Height).ThenByDescending(m => m.Refresh).ToList();
    }

    /// <summary>Shows a mode for a moment. False when the screen doesn't have it.</summary>
    public bool Try(ScreenMode mode)
    {
        if (Read() is not { } kiosk || !Choices(kiosk).Contains(mode)) return false;
        lock (gate)
        {
            trying = mode;
            Write(mode);
            goBack.Change(TryFor, Timeout.InfiniteTimeSpan);
        }
        return true;
    }

    /// <summary>Keeps the mode being tried. False when it has already gone back.</summary>
    public bool Keep()
    {
        lock (gate)
        {
            if (trying is null) return false;
            store.SetSetting("screen.mode", JsonSerializer.Serialize(trying, Json));
            trying = null;
            goBack.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            return true;
        }
    }

    public void GoBack()
    {
        lock (gate)
        {
            if (trying is null) return;
            trying = null;
            goBack.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            Write(Saved());
        }
    }

    /// <summary>Tells the kiosk the kept mode (/run is empty after a restart). Always, in case a try was cut short.</summary>
    public void Apply() { lock (gate) Write(Saved()); }

    private ScreenMode? Saved()
    {
        try { return store.GetSetting("screen.mode") is { } json ? JsonSerializer.Deserialize<ScreenMode>(json, Json) : null; }
        catch (JsonException) { return null; }
    }

    private void Write(ScreenMode? mode)
    {
        try
        {
            var path = Path.Combine(options.SystemPath(options.AppRequestDirectory), "screen.json");
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(new Wanted(mode), Json));
            File.Move(path + ".tmp", path, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { logger.LogWarning("The screen can't be changed: {Message}", ex.Message); }
    }

    private Kiosk? Read()
    {
        var path = Path.Combine(options.SystemPath(options.KioskStatusDirectory), "screen.json");
        try { return File.Exists(path) && JsonSerializer.Deserialize<Kiosk>(File.ReadAllText(path), Json) is { Modes: not null } kiosk ? kiosk : null; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    public void Dispose() => goBack.Dispose();
}
