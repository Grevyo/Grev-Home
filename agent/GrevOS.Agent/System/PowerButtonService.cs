using System.Buffers.Binary;
using System.Globalization;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace GrevOS.Agent.SystemServices;

/// <summary>
/// The power button. systemd-logind is set (grevos-agent's logind.conf.d/90-grevos.conf) to ignore a short press
/// and to turn the device off when the button is held for a few seconds. This service reads the button itself
/// (the agent's service is in group "input") and counts each short press, so Grev Home can lock and turn the
/// screen off, like a tablet does. It reads the volume buttons too (SoundService changes the volume).
/// </summary>
public sealed class PowerButtonService(AgentOptions options, ILogger<PowerButtonService> logger) : BackgroundService
{
    private const ushort EvKey = 1;
    public const int KeyMute = 113;
    public const int KeyVolumeDown = 114;
    public const int KeyVolumeUp = 115;
    private const ushort KeyPower = 116;
    private const int EventSize = 24; // struct input_event on 64-bit Linux: timeval (16), type, code, value
    /// <summary>Held at least this long is a "turn off" press (logind powers off), not a tap.</summary>
    private static readonly TimeSpan TapLimit = TimeSpan.FromSeconds(3);

    private readonly PressCounter _presses = new();

    /// <summary>Raised on every tap (GrevStore closes an open app, so nothing is left open behind the lock screen).</summary>
    public event Action? Tapped;

    /// <summary>Raised when a volume button is pressed, and again while it is held: KeyMute, KeyVolumeDown or KeyVolumeUp.</summary>
    public event Action<int>? VolumeKey;

    /// <summary>How many times the button has been tapped since the agent started.</summary>
    public long Presses => _presses.Count;

    public Task<long> WaitAsync(long after, TimeSpan timeout, CancellationToken cancellationToken) => _presses.WaitAsync(after, timeout, cancellationToken);

    internal void Pressed()
    {
        _presses.Add();
        try { Tapped?.Invoke(); }
        catch (Exception ex) { logger.LogWarning("Power button tap handler failed: {Message}", ex.Message); }
    }

    /// <summary>Reads every device with these buttons. Looks again now and then: a keyboard or headset can be connected later.</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        IReadOnlyList<string> reading = [];
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        try
        {
            do
            {
                var found = FindButtons();
                foreach (var device in found.Except(reading)) _ = Task.Run(() => ReadAsync(device, stoppingToken), stoppingToken);
                reading = found;
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>The /dev/input/eventN devices that have a power or volume key, from /proc/bus/input/devices.</summary>
    public IReadOnlyList<string> FindButtons()
    {
        string text;
        try { text = File.ReadAllText(options.SystemPath("/proc/bus/input/devices")); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return []; }

        var found = new List<string>();
        foreach (var block in text.Replace("\r", "").Split("\n\n", StringSplitOptions.RemoveEmptyEntries))
        {
            string? handler = null;
            string? keys = null;
            foreach (var line in block.Split('\n'))
            {
                if (line.StartsWith("H: Handlers=", StringComparison.Ordinal))
                    handler = line[12..].Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault(h => h.StartsWith("event", StringComparison.Ordinal));
                else if (line.StartsWith("B: KEY=", StringComparison.Ordinal))
                    keys = line[7..].Trim();
            }
            if (handler is not null && keys is not null && (HasKey(keys, KeyPower) || HasKey(keys, KeyVolumeUp))) found.Add(options.SystemPath($"/dev/input/{handler}"));
        }
        return found;
    }

    /// <summary>The KEY= bitmap lists 64-bit words in hex, most significant word first.</summary>
    public static bool HasKey(string bitmap, int key)
    {
        var words = bitmap.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var index = words.Length - 1 - key / 64;
        if (index < 0 || !ulong.TryParse(words[index], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var word)) return false;
        return (word >> (key % 64) & 1) == 1;
    }

    private async Task ReadAsync(string device, CancellationToken stoppingToken)
    {
        try
        {
            await using var stream = new FileStream(device, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, bufferSize: 1, useAsync: false);
            var buffer = new byte[EventSize];
            TimeSpan? downAt = null;
            while (!stoppingToken.IsCancellationRequested)
            {
                var read = 0;
                while (read < EventSize)
                {
                    var n = await stream.ReadAsync(buffer.AsMemory(read, EventSize - read), stoppingToken);
                    if (n == 0) return; // device removed
                    read += n;
                }
                var type = BinaryPrimitives.ReadUInt16LittleEndian(buffer.AsSpan(16));
                var code = BinaryPrimitives.ReadUInt16LittleEndian(buffer.AsSpan(18));
                var value = BinaryPrimitives.ReadInt32LittleEndian(buffer.AsSpan(20));
                if (type != EvKey) continue;
                if (code is KeyMute or KeyVolumeDown or KeyVolumeUp && value != 0)
                {
                    try { VolumeKey?.Invoke(code); }
                    catch (Exception ex) { logger.LogWarning("The volume button didn't work: {Message}", ex.Message); }
                }
                if (code != KeyPower) continue;
                var time = TimeSpan.FromSeconds(BinaryPrimitives.ReadInt64LittleEndian(buffer)) +
                           TimeSpan.FromMicroseconds(BinaryPrimitives.ReadInt64LittleEndian(buffer.AsSpan(8)));
                if (value == 1) downAt = time;
                else if (value == 0)
                {
                    // Some buttons only report the release (or press and release together): count those as taps.
                    if (downAt is null || time - downAt.Value < TapLimit) Pressed();
                    downAt = null;
                }
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            logger.LogWarning("Can't read the buttons of {Device}: {Message}", device, ex.Message);
        }
    }

    /// <summary>One input_event, as the kernel writes it (used by the tests).</summary>
    public static byte[] Event(TimeSpan time, ushort type, ushort code, int value)
    {
        var bytes = new byte[EventSize];
        BinaryPrimitives.WriteInt64LittleEndian(bytes, (long)time.TotalSeconds);
        BinaryPrimitives.WriteInt64LittleEndian(bytes.AsSpan(8), (long)(time.TotalMicroseconds % 1_000_000));
        BinaryPrimitives.WriteUInt16LittleEndian(bytes.AsSpan(16), type);
        BinaryPrimitives.WriteUInt16LittleEndian(bytes.AsSpan(18), code);
        BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(20), value);
        return bytes;
    }
}
