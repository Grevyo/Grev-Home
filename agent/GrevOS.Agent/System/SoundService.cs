using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

/// <param name="Available">The kiosk has somewhere to play sound.</param>
public sealed record SoundLevel(bool Available, int Volume, bool Muted);

/// <summary>
/// The volume of everything (Grev Home, apps, radio). Sound belongs to the kiosk's user, so the agent leaves the wanted
/// level in /run/grevos-apps/sound.json and the kiosk's sound-level program sets it, and reports the real one in
/// /run/grevos-kiosk/sound.json.
/// </summary>
public sealed class SoundService(AgentOptions options, HomeStore store, ILogger<SoundService> logger)
{
    private sealed record Level(int Volume, bool Muted);
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private readonly Lock gate = new();

    public SoundLevel Get()
    {
        var actual = Read(Path.Combine(options.SystemPath(options.KioskStatusDirectory), "sound.json"));
        var level = Wanted() ?? actual ?? new Level(50, false);
        return new SoundLevel(actual is not null, level.Volume, level.Muted);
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

    private static Level? Read(string path)
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<Level>(File.ReadAllText(path), Json) : null; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }
}
