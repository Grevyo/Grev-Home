using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Globalization;
using System.Runtime.InteropServices;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace GrevOS.Agent.SystemServices;

/// <summary>
/// The way back to Grev Home from a GrevStore app: a swipe up from the bottom edge of the screen. The kiosk's
/// compositor (cage) shows one app at a time and can't draw a button over it, so the agent watches the
/// touchscreen itself (its service is in group "input"). It only reads; touches still reach the app.
/// </summary>
public sealed class TouchGestureService(AgentOptions options, ILogger<TouchGestureService> logger) : BackgroundService
{
    private const ushort AbsY = 0x01;
    private const ushort AbsMtPositionY = 0x36;
    private const int InputPropDirect = 0x01;
    private const int EventSize = 24;

    /// <summary>Raised when someone swipes up from the bottom edge.</summary>
    public event Action? Swiped;

    /// <summary>A touchscreen: its event device, and whether it reports several fingers (multi-touch).</summary>
    public sealed record Touchscreen(string Device, bool MultiTouch);

    private readonly ConcurrentDictionary<string, string> lastNote = new();

    protected override Task ExecuteAsync(CancellationToken stoppingToken) => WatchAsync(ReadAsync, TimeSpan.FromSeconds(3), stoppingToken);

    /// <summary>
    /// Reads every touchscreen, and keeps looking for new ones. On a Surface the touchscreen is made by a separate
    /// program (iptsd), so it can appear after the agent starts, and go and come back when the device sleeps.
    /// </summary>
    public async Task WatchAsync(Func<Touchscreen, CancellationToken, Task> read, TimeSpan rescan, CancellationToken stoppingToken)
    {
        var readers = new Dictionary<string, Task>();
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                foreach (var screen in FindTouchscreens())
                {
                    if (readers.TryGetValue(screen.Device, out var reader) && !reader.IsCompleted) continue;
                    readers[screen.Device] = Task.Run(() => read(screen, stoppingToken), stoppingToken);
                }
                await Task.Delay(rescan, stoppingToken);
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Logs something about a touchscreen, once: it is tried again every few seconds.</summary>
    private void Note(string device, string message)
    {
        if (lastNote.TryGetValue(device, out var last) && last == message) return;
        lastNote[device] = message;
        logger.LogInformation("Touchscreen {Device}: {Message}", device, message);
    }

    /// <summary>Touchscreens from /proc/bus/input/devices: direct input devices (the screen itself) with a Y axis.</summary>
    public IReadOnlyList<Touchscreen> FindTouchscreens()
    {
        string text;
        try { text = File.ReadAllText(options.SystemPath("/proc/bus/input/devices")); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return []; }

        var found = new List<Touchscreen>();
        foreach (var block in text.Replace("\r", "").Split("\n\n", StringSplitOptions.RemoveEmptyEntries))
        {
            string? handler = null, props = null, abs = null;
            foreach (var line in block.Split('\n'))
            {
                if (line.StartsWith("H: Handlers=", StringComparison.Ordinal))
                    handler = line[12..].Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault(h => h.StartsWith("event", StringComparison.Ordinal));
                else if (line.StartsWith("B: PROP=", StringComparison.Ordinal)) props = line[8..].Trim();
                else if (line.StartsWith("B: ABS=", StringComparison.Ordinal)) abs = line[7..].Trim();
            }
            if (handler is null || props is null || abs is null || !PowerButtonService.HasKey(props, InputPropDirect)) continue;
            var multiTouch = PowerButtonService.HasKey(abs, AbsMtPositionY);
            if (multiTouch || PowerButtonService.HasKey(abs, AbsY)) found.Add(new Touchscreen(options.SystemPath($"/dev/input/{handler}"), multiTouch));
        }
        return found;
    }

    private async Task ReadAsync(Touchscreen screen, CancellationToken stoppingToken)
    {
        try
        {
            await using var stream = new FileStream(screen.Device, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, bufferSize: 1, useAsync: false);
            var axis = screen.MultiTouch ? AbsMtPositionY : AbsY;
            if (ReadAxisRange(stream, axis) is not var (min, max) || max <= min)
            {
                Note(screen.Device, "doesn't say how tall it is; swipe to go home is off for it.");
                return;
            }
            Note(screen.Device, "watching for a swipe up from the bottom edge.");
            var detector = new EdgeSwipeDetector(min, max, screen.MultiTouch);
            var buffer = new byte[EventSize];
            while (!stoppingToken.IsCancellationRequested)
            {
                var read = 0;
                while (read < EventSize)
                {
                    var n = await stream.ReadAsync(buffer.AsMemory(read, EventSize - read), stoppingToken);
                    if (n == 0) return; // device removed
                    read += n;
                }
                var time = TimeSpan.FromSeconds(BinaryPrimitives.ReadInt64LittleEndian(buffer)) +
                           TimeSpan.FromMicroseconds(BinaryPrimitives.ReadInt64LittleEndian(buffer.AsSpan(8)));
                var type = BinaryPrimitives.ReadUInt16LittleEndian(buffer.AsSpan(16));
                var code = BinaryPrimitives.ReadUInt16LittleEndian(buffer.AsSpan(18));
                var value = BinaryPrimitives.ReadInt32LittleEndian(buffer.AsSpan(20));
                if (detector.Feed(time, type, code, value)) Raise();
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            Note(screen.Device, $"can't be read: {ex.Message}");
        }
    }

    private void Raise()
    {
        try { Swiped?.Invoke(); }
        catch (Exception ex) { logger.LogWarning("Swipe handler failed: {Message}", ex.Message); }
    }

    /// <summary>The axis's lowest and highest value, from the EVIOCGABS ioctl (struct input_absinfo).</summary>
    private static (int Min, int Max)? ReadAxisRange(FileStream stream, ushort axis)
    {
        if (!OperatingSystem.IsLinux()) return null;
        var info = new int[6]; // value, minimum, maximum, fuzz, flat, resolution
        // _IOR('E', 0x40 + axis, struct input_absinfo): read, 24 bytes, type 'E'.
        var request = (nuint)((2u << 30) | (24u << 16) | ((uint)'E' << 8) | (0x40u + axis));
        var fd = (int)stream.SafeFileHandle.DangerousGetHandle();
        return Ioctl(fd, request, info) == 0 ? (info[1], info[2]) : null;
    }

    [DllImport("libc.so.6", EntryPoint = "ioctl", SetLastError = true)]
    private static extern int Ioctl(int fd, nuint request, [Out] int[] data);
}

/// <summary>
/// Spots a swipe up from the bottom edge in raw touchscreen events: a finger that lands in the bottom few
/// percent of the screen and moves up by at least a sixth of its height within a second.
/// </summary>
public sealed class EdgeSwipeDetector
{
    private const ushort EvSyn = 0x00, EvKey = 0x01, EvAbs = 0x03;
    private const ushort BtnTouch = 0x14a;
    private const ushort AbsY = 0x01, AbsMtSlot = 0x2f, AbsMtPositionY = 0x36, AbsMtTrackingId = 0x39;
    private static readonly TimeSpan Limit = TimeSpan.FromSeconds(1);

    private readonly bool multiTouch;
    private readonly int edgeLine;
    private readonly int distance;
    private readonly Dictionary<int, Finger> fingers = [];
    private int slot;

    private sealed class Finger
    {
        public bool Down;
        public int? StartY;
        public int? LastY;
        public bool FromEdge;
        public bool Done;
        public TimeSpan Since;
    }

    public EdgeSwipeDetector(int minY, int maxY, bool multiTouch)
    {
        this.multiTouch = multiTouch;
        var height = maxY - minY;
        edgeLine = maxY - height * 8 / 100;
        distance = Math.Max(1, height / 6);
    }

    /// <summary>Feeds one input event. Returns true once per finger, when its swipe is complete.</summary>
    public bool Feed(TimeSpan time, ushort type, ushort code, int value)
    {
        if (type == EvSyn)
        {
            // Linux leaves out a height that hasn't changed, so a finger landing where the last one left has none.
            foreach (var landed in fingers.Values)
                if (landed is { Down: true, StartY: null, LastY: int y }) Start(landed, y);
            return false;
        }
        if (multiTouch && type == EvAbs && code == AbsMtSlot) { slot = value; return false; }
        if (multiTouch && type == EvAbs && code == AbsMtTrackingId)
        {
            if (value < 0) return Lift();
            Begin(time);
            return false;
        }
        if (!multiTouch && type == EvKey && code == BtnTouch)
        {
            slot = 0;
            if (value == 0) return Lift();
            if (value == 1) Begin(time);
            return false;
        }
        if (type != EvAbs || code != (multiTouch ? AbsMtPositionY : AbsY)) return false;

        var finger = Current();
        finger.LastY = value;
        if (!finger.Down) return false;
        if (finger.StartY is null)
        {
            Start(finger, value);
            return false;
        }
        if (!finger.FromEdge || finger.Done || time - finger.Since > Limit) return false;
        finger.Done = finger.StartY.Value - value >= distance;
        return false;
    }

    /// <summary>A swipe counts when the finger lifts: an app minimised under a finger never hears that it lifted, and ignores the next tap.</summary>
    private bool Lift()
    {
        var finger = Current();
        var swiped = finger.Down && finger.Done;
        finger.Down = false;
        return swiped;
    }

    private void Start(Finger finger, int y)
    {
        finger.StartY = y;
        finger.FromEdge = y >= edgeLine;
    }

    private void Begin(TimeSpan time)
    {
        var finger = Current();
        finger.Down = true;
        finger.StartY = null;
        finger.FromEdge = false;
        finger.Done = false;
        finger.Since = time;
    }

    private Finger Current()
    {
        if (!fingers.TryGetValue(slot, out var finger)) fingers[slot] = finger = new Finger();
        return finger;
    }
}
