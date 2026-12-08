using System.Collections.Concurrent;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.RegularExpressions;
using GrevOS.Agent.Assistant;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

/// <summary>A device on the home Wi-Fi: its hardware address, its address now, and when it was last there.</summary>
public sealed record SeenDevice(string Mac, string Ip, DateTimeOffset FirstSeen, DateTimeOffset LastSeen);

/// <summary>Someone's phone, and whether it's home.</summary>
public sealed record MemberPresence(string GrevId, string? Mac, bool Home, DateTimeOffset? LastSeen);

/// <summary>What to do when the last person goes out, and when the first gets home (as it would be asked).</summary>
public sealed record PresenceActions(string? AllOut, string? FirstHome);

/// <summary>
/// Who's home, from the family's phones on the Wi-Fi: no app, nothing to buy. Each minute it sends a tiny packet to every
/// address on the home network, which makes each device there (a sleeping phone too) answer with its hardware address,
/// then reads the tablet's table of who answered. A phone seen in the last ten minutes is home. When the last one leaves, or the first one comes back, it can do something ("turn the heating down").
/// </summary>
public sealed partial class PresenceService(HomeStore store, AgentOptions options, AiAgentService ai, ILogger<PresenceService> logger)
{
    private const string PhonesKey = "presence.phones";
    private const string ActionsKey = "presence.actions";
    public static readonly TimeSpan HomeFor = TimeSpan.FromMinutes(10);

    private readonly ConcurrentDictionary<string, SeenDevice> _seen = new();
    private bool? _anyoneHome;

    /// <summary>Devices seen on the Wi-Fi in the last hour, newest first: to pick someone's phone from.</summary>
    public IReadOnlyList<SeenDevice> Devices() => _seen.Values.Where(d => d.LastSeen > DateTimeOffset.UtcNow.AddHours(-1)).OrderByDescending(d => d.FirstSeen).ToList();

    public IReadOnlyDictionary<string, string> Phones()
    {
        try { return store.GetSetting(PhonesKey) is { } json ? JsonSerializer.Deserialize<Dictionary<string, string>>(json) ?? [] : []; }
        catch (JsonException) { return new Dictionary<string, string>(); }
    }

    /// <summary>Links someone's phone (or unlinks it, with null).</summary>
    public void SetPhone(string grevId, string? mac)
    {
        var phones = new Dictionary<string, string>(Phones());
        if (mac is null) phones.Remove(grevId); else phones[grevId] = mac.ToLowerInvariant();
        store.SetSetting(PhonesKey, phones.Count == 0 ? null : JsonSerializer.Serialize(phones));
    }

    public PresenceActions Actions()
    {
        try { return store.GetSetting(ActionsKey) is { } json ? JsonSerializer.Deserialize<PresenceActions>(json, JsonOptions.Default) ?? new(null, null) : new(null, null); }
        catch (JsonException) { return new(null, null); }
    }

    public void SetActions(PresenceActions actions) => store.SetSetting(ActionsKey, JsonSerializer.Serialize(actions, JsonOptions.Default));

    /// <summary>Everyone with a phone linked, and whether they're home.</summary>
    public IReadOnlyList<MemberPresence> WhoIsHome()
    {
        var phones = Phones();
        var now = DateTimeOffset.UtcNow;
        return store.GetMembers().Select(m =>
        {
            var mac = phones.GetValueOrDefault(m.GrevId);
            var seen = mac is not null && _seen.TryGetValue(mac, out var d) ? d.LastSeen : (DateTimeOffset?)null;
            return new MemberPresence(m.GrevId, mac, seen is { } at && now - at < HomeFor, seen);
        }).ToList();
    }

    /// <summary>Looks at the network once: who's on it now, and does the going-out or coming-home action if that changed.</summary>
    /// <param name="settle">How long to give devices to answer before reading who did.</param>
    public async Task ScanAsync(CancellationToken ct, TimeSpan? settle = null)
    {
        // Only the real tablet knocks on the network (not tests, nor a copy running on a PC with GREVOS_SYSROOT set).
        if (string.IsNullOrEmpty(options.SystemRoot) && options.RunCommands && Knock()) await Task.Delay(settle ?? TimeSpan.FromSeconds(10), ct);
        var now = DateTimeOffset.UtcNow;
        var phones = Phones();
        foreach (var (ip, mac) in Answered())
            _seen.AddOrUpdate(mac, _ => new SeenDevice(mac, ip, now, now), (_, d) => d with { Ip = ip, LastSeen = now });

        if (phones.Count == 0) return;
        var anyone = WhoIsHome().Any(p => p.Home);
        var was = _anyoneHome;
        _anyoneHome = anyone;
        if (was is null || was == anyone) return; // the first look only learns who's in
        var actions = Actions();
        if ((anyone ? actions.FirstHome : actions.AllOut) is { Length: > 0 } todo)
        {
            logger.LogInformation("{Who}: {Todo}", anyone ? "First one home" : "Everyone's out", todo);
            try { await ai.AskAsync(todo, [], null, null, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException) { logger.LogWarning(ex, "Couldn't do the {Which} action", anyone ? "coming-home" : "going-out"); }
        }
    }

    /// <summary>
    /// Sends one empty packet to each address on the home network (the /24 around the tablet's own). Sending makes the
    /// tablet ask each address for its hardware address, and anything there answers, whatever it is. False with no network.
    /// </summary>
    private static bool Knock()
    {
        var own = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType is not NetworkInterfaceType.Loopback)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses).Select(a => a.Address)
            .FirstOrDefault(a => a.AddressFamily == AddressFamily.InterNetwork && IsHome(a));
        if (own is null) return false;
        var b = own.GetAddressBytes();
        using var udp = new UdpClient(AddressFamily.InterNetwork);
        for (var last = 1; last < 255; last++)
        {
            if (last == b[3]) continue;
            try { udp.Send([0], 1, new IPEndPoint(new IPAddress([b[0], b[1], b[2], (byte)last]), 9)); } catch (SocketException) { }
        }
        return true;
    }

    /// <summary>A private home-network address (192.168.x.x, 10.x.x.x, 172.16-31.x.x).</summary>
    private static bool IsHome(IPAddress a) => a.GetAddressBytes() is var b && (b[0] == 10 || (b[0] == 192 && b[1] == 168) || (b[0] == 172 && b[1] is >= 16 and <= 31));

    /// <summary>The devices that answered: the kernel's table of addresses (/proc/net/arp), complete entries only.</summary>
    private IEnumerable<(string Ip, string Mac)> Answered()
    {
        var path = options.SystemPath("/proc/net/arp");
        if (!File.Exists(path)) yield break;
        foreach (var line in File.ReadLines(path).Skip(1))
        {
            var p = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            // IP address, HW type, Flags (0x2: it answered), HW address, Mask, Device
            if (p.Length >= 4 && p[2] == "0x2" && MacPattern().IsMatch(p[3]) && p[3] != "00:00:00:00:00:00") yield return (p[0], p[3].ToLowerInvariant());
        }
    }

    [GeneratedRegex(@"^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$")]
    private static partial Regex MacPattern();
}

/// <summary>Looks for the family's phones once a minute.</summary>
public sealed class PresenceWorker(PresenceService presence, AgentOptions options) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.RunCommands || !string.IsNullOrEmpty(options.SystemRoot)) return;
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await presence.ScanAsync(stoppingToken); } catch (Exception ex) when (ex is not OperationCanceledException) { }
            await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
        }
    }
}
