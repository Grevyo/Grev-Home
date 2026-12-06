using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Dots;

/// <summary>A Dot the tablet's sound can come out of.</summary>
public sealed record SoundOutDot(string Id, string Name, string Room, bool Online);

/// <param name="Dot">The Dot the tablet's sound comes out of, or null for the tablet's own speaker.</param>
/// <param name="Auto">It moved there by itself (a song or video asked for on that Dot), so it comes back when the sound stops.</param>
/// <param name="Sending">The tablet is connected to that Dot and sending it the sound.</param>
/// <param name="Dots">The Dots that can be chosen (their program says it can be a speaker).</param>
public sealed record SoundOut(string? Dot, bool Auto, bool Sending, IReadOnlyList<SoundOutDot> Dots);

/// <summary>
/// Where the tablet's sound comes out: its own speaker, or a Dot. The kiosk's dot-speaker program does the sending: the
/// agent leaves the chosen Dot's address and a key for it in /run/grevos-apps/speaker.json, and the program reports in
/// /run/grevos-kiosk/speaker.json. The Dot hears the same key in /dots/me, and only takes sound sent with it.
/// </summary>
public sealed partial class DotsService
{
    /// <summary>The port a Dot takes the tablet's sound on.</summary>
    public const int SpeakerPort = 8472;
    /// <summary>After moving to a Dot by itself, how long with nothing playing before the sound comes back to the tablet.</summary>
    public static readonly TimeSpan SoundOutQuiet = TimeSpan.FromMinutes(10);

    private sealed record SoundOutChoice(string Dot, string Token, bool Auto, string Address);
    private sealed record SoundOutStatus(string? Dot, bool Sending, bool Playing);

    private readonly AgentOptions _options;
    private readonly Lock _outGate = new();
    private SoundOutChoice? _out;
    private DateTimeOffset _outHeard;
    private Timer? _outTimer;

    private string OutRequest => Path.Combine(_options.SystemPath(_options.AppRequestDirectory), "speaker.json");
    private string OutStatus => Path.Combine(_options.SystemPath(_options.KioskStatusDirectory), "speaker.json");

    /// <summary>After a restart the key is gone, so the sound starts on the tablet; then it's checked every half a minute.</summary>
    private void StartSoundOut()
    {
        try { File.Delete(OutRequest); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        _outTimer = new Timer(_ => { try { CheckSoundOut(DateTimeOffset.UtcNow); } catch (Exception e) { _logger.LogWarning("Checking the Dot speaker failed: {Message}", e.Message); } },
            null, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(30));
    }

    private static bool CanBeSpeaker(GrevDot dot) => dot.State.Can?.Contains("speaker") == true && Host(dot.State.Address) is not null;

    /// <summary>The Dot's address without a port, if it's one the kiosk can safely be given.</summary>
    private static string? Host(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;
        var host = address.Trim();
        if (host.Count(c => c == ':') == 1) host = host[..host.IndexOf(':')];
        return HostPattern().IsMatch(host) ? host : null;
    }

    public SoundOut SoundOutNow()
    {
        var status = ReadOutStatus();
        lock (_outGate)
            return new SoundOut(_out?.Dot, _out?.Auto ?? false, _out is { } o && status?.Dot == o.Dot && status.Sending,
                [.. List().Where(CanBeSpeaker).Select(d => new SoundOutDot(d.Id, d.Settings.Name, d.Settings.Room, d.Online))]);
    }

    /// <summary>Sends the tablet's sound to a Dot, or (null) back to the tablet. False if that Dot can't be a speaker now.</summary>
    public bool UseSoundOut(string? dotId, bool auto = false)
    {
        GrevDot? dot = null;
        if (dotId is not null && (Get(dotId) is not { } found || !found.Online || !CanBeSpeaker(found))) return false;
        if (dotId is not null) dot = Get(dotId);
        string? before;
        lock (_outGate)
        {
            before = _out?.Dot;
            if (dot is not null && before == dot.Id)
            {
                if (!auto) _out = _out! with { Auto = false };
                Follow(dot);
                return true;
            }
            _out = dot is null ? null : new SoundOutChoice(dot.Id, Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(), auto, Host(dot.State.Address)!);
            _outHeard = DateTimeOffset.UtcNow;
            WriteOutRequest(_out is null ? new { dot = (string?)null } : new { dot = (string?)_out.Dot, address = _out.Address, port = SpeakerPort, token = _out.Token });
        }
        // Both Dots hear straight away: the new one to expect the sound, the old one to stop taking it.
        if (before is not null) Send(before, new DotCommand("speaker"));
        if (dot is not null) Send(dot.Id, new DotCommand("speaker"));
        if (before != dot?.Id) _logger.LogInformation("The tablet's sound now comes out of {Where}", dot?.Settings.Name ?? "the tablet");
        return true;
    }

    /// <summary>The chosen Dot's address changed (it joined the network again): the sound follows it, with the same key.</summary>
    private void Follow(GrevDot dot)
    {
        lock (_outGate)
        {
            if (_out is not { } o || o.Dot != dot.Id || Host(dot.State.Address) is not { } host || host == o.Address) return;
            _out = o with { Address = host };
            WriteOutRequest(new { dot = (string?)o.Dot, address = host, port = SpeakerPort, token = o.Token });
        }
    }

    /// <summary>For /dots/me: the key a Dot takes the tablet's sound with, while it's the speaker.</summary>
    public object? SpeakerFor(string dotId)
    {
        lock (_outGate) return _out is { } o && o.Dot == dotId ? new { port = SpeakerPort, token = o.Token } : null;
    }

    /// <summary>
    /// The sound comes back to the tablet when its Dot goes offline (or can't be a speaker any more), and, if it moved there
    /// by itself, once nothing has played for a while.
    /// </summary>
    internal void CheckSoundOut(DateTimeOffset now)
    {
        SoundOutChoice? choice;
        lock (_outGate) choice = _out;
        if (choice is null) return;
        if (Get(choice.Dot) is not { Online: true } dot || !CanBeSpeaker(dot)) { UseSoundOut(null); return; }
        Follow(dot);
        if (ReadOutStatus() is { Playing: true }) { lock (_outGate) _outHeard = now; return; }
        DateTimeOffset heard;
        lock (_outGate) heard = _outHeard;
        if (choice.Auto && now - heard >= SoundOutQuiet) UseSoundOut(null);
    }

    /// <summary>A song or video asked for on this Dot plays on the tablet: its sound comes out of the Dot, if it can be a speaker.</summary>
    private void HearOn(GrevDot dot)
    {
        if (dot.Online && CanBeSpeaker(dot)) UseSoundOut(dot.Id, auto: true);
    }

    private void WriteOutRequest(object request)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(OutRequest)!);
            File.WriteAllText(OutRequest + ".tmp", JsonSerializer.Serialize(request, Json));
            File.Move(OutRequest + ".tmp", OutRequest, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _logger.LogWarning("The Dot speaker can't be set: {Message}", e.Message); }
    }

    private SoundOutStatus? ReadOutStatus()
    {
        try { return JsonSerializer.Deserialize<SoundOutStatus>(File.ReadAllText(OutStatus), Json); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$")]
    private static partial Regex HostPattern();
}
