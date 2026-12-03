using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

/// <param name="Available">The kiosk has somewhere to play sound.</param>
/// <param name="Microphone">The kiosk has a microphone.</param>
/// <param name="Playing">Something is playing.</param>
/// <param name="Presses">How many times a volume button has been pressed since the agent started.</param>
public sealed record SoundLevel(bool Available, int Volume, bool Muted, bool Microphone, bool Playing, long Presses);

/// <summary>
/// The volume of everything (Grev Home, apps, radio). Sound belongs to the kiosk's user, so the agent leaves the wanted
/// level in /run/grevos-apps/sound.json and the kiosk's sound-level program sets it, and reports the real one in
/// /run/grevos-kiosk/sound.json.
/// </summary>
public sealed class SoundService
{
    private sealed record Level(int Volume, bool Muted);
    private sealed record Status(int? Volume, bool Muted, bool Microphone, bool Playing);
    private const int Step = 5;
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private readonly Lock gate = new();
    private readonly PressCounter presses = new();
    private readonly AgentOptions options;
    private readonly HomeStore store;
    private readonly ILogger<SoundService> logger;

    public SoundService(AgentOptions options, HomeStore store, PowerButtonService buttons, ILogger<SoundService> logger)
    {
        (this.options, this.store, this.logger) = (options, store, logger);
        buttons.VolumeKey += Press;
    }

    /// <summary>Waits for a volume button (see PressCounter).</summary>
    public async Task<SoundLevel> WaitAsync(long after, CancellationToken ct)
    {
        await presses.WaitAsync(after, TimeSpan.FromSeconds(25), ct);
        return Get();
    }

    internal void Press(int key)
    {
        var now = Get();
        if (key == PowerButtonService.KeyMute) Set(now.Volume, !now.Muted);
        else Set(now.Volume + (key == PowerButtonService.KeyVolumeUp ? Step : -Step), false);
        presses.Add();
    }

    public SoundLevel Get()
    {
        var actual = Read(Path.Combine(options.SystemPath(options.KioskStatusDirectory), "sound.json"));
        var level = Wanted() ?? (actual?.Volume is { } volume ? new Level(volume, actual.Muted) : new Level(50, false));
        return new SoundLevel(actual?.Volume is not null, level.Volume, level.Muted, actual?.Microphone == true, actual?.Playing == true, presses.Count);
    }

    public SoundLevel Set(int volume, bool muted)
    {
        store.SetSetting("sound.level", JsonSerializer.Serialize(new Level(Math.Clamp(volume, 0, 100), muted), Json));
        Apply();
        return Get();
    }

    /// <summary>Tells the kiosk the chosen level, if one was ever chosen (/run is empty after a restart).</summary>
    public void Apply()
    {
        if (Wanted() is not { } level) return;
        try
        {
            lock (gate)
            {
                var path = Path.Combine(options.SystemPath(options.AppRequestDirectory), "sound.json");
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(level, Json));
                File.Move(path + ".tmp", path, overwrite: true);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { logger.LogWarning("The volume can't be set: {Message}", ex.Message); }
    }

    private Level? Wanted()
    {
        try { return store.GetSetting("sound.level") is { } json ? JsonSerializer.Deserialize<Level>(json, Json) : null; }
        catch (JsonException) { return null; }
    }

    private static Status? Read(string path)
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<Status>(File.ReadAllText(path), Json) : null; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }
}
