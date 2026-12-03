using System.Text.Json;

namespace GrevOS.Agent.SystemServices;

public sealed record BluetoothDevice(string Address, string Name, string Icon, bool Paired, bool Connected);

public sealed record BluetoothStatus(bool Available, bool On, IReadOnlyList<BluetoothDevice> Devices);

/// <summary>
/// Bluetooth speakers, headphones and the like, through BlueZ's D-Bus service (busctl). There is no pairing agent, so
/// devices that need a PIN or code typed (many keyboards) can't be paired.
/// </summary>
public sealed class BluetoothService(ICommandRunner runner)
{
    private sealed record Found(string Adapter, bool On, Dictionary<string, (string Path, BluetoothDevice Device)> Devices);

    public async Task<BluetoothStatus> GetAsync(CancellationToken ct) => await FindAsync(ct) is { } found
        ? new BluetoothStatus(true, found.On, found.Devices.Values.Select(d => d.Device)
            .OrderByDescending(d => d.Connected).ThenByDescending(d => d.Paired).ThenBy(d => d.Name, StringComparer.OrdinalIgnoreCase).ToList())
        : new BluetoothStatus(false, false, []);

    /// <summary>Turns Bluetooth on if needed, looks for devices for a few seconds, and lists them.</summary>
    public async Task<BluetoothStatus> ScanAsync(CancellationToken ct)
    {
        if (await FindAsync(ct) is not { } found) return new BluetoothStatus(false, false, []);
        if (!found.On) await SetAsync(found.Adapter, "org.bluez.Adapter1", "Powered", true, "Bluetooth won't turn on.", ct);
        await RunAsync("bluetoothctl", ["--timeout", "8", "scan", "on"], ct); // ends by itself; the list says what it found
        return await GetAsync(ct);
    }

    public async Task<BluetoothStatus> PowerAsync(bool on, CancellationToken ct)
    {
        var found = await FindAsync(ct) ?? throw new InvalidOperationException("This device has no Bluetooth.");
        await SetAsync(found.Adapter, "org.bluez.Adapter1", "Powered", on, on ? "Bluetooth won't turn on." : "Bluetooth won't turn off.", ct);
        return await GetAsync(ct);
    }

    /// <summary>Connects a device, pairing it first if it is new. It then reconnects by itself.</summary>
    public async Task<BluetoothStatus> ConnectAsync(string address, CancellationToken ct)
    {
        var (path, device) = (await DeviceAsync(address, ct)).Device;
        if (!device.Paired) await CallAsync(path, "org.bluez.Device1", "Pair", [], $"{device.Name} didn't pair. Put it in pairing mode and try again. Devices that need a code can't be used.", ct);
        await SetAsync(path, "org.bluez.Device1", "Trusted", true, $"{device.Name} can't be remembered.", ct);
        await CallAsync(path, "org.bluez.Device1", "Connect", [], $"{device.Name} didn't connect. Check it is on and close by.", ct);
        return await GetAsync(ct);
    }

    public async Task<BluetoothStatus> DisconnectAsync(string address, CancellationToken ct)
    {
        var (path, device) = (await DeviceAsync(address, ct)).Device;
        await CallAsync(path, "org.bluez.Device1", "Disconnect", [], $"{device.Name} didn't disconnect.", ct);
        return await GetAsync(ct);
    }

    public async Task<BluetoothStatus> ForgetAsync(string address, CancellationToken ct)
    {
        var (adapter, (path, device)) = await DeviceAsync(address, ct);
        await CallAsync(adapter, "org.bluez.Adapter1", "RemoveDevice", ["o", path], $"{device.Name} can't be forgotten.", ct);
        return await GetAsync(ct);
    }

    private async Task<(string Adapter, (string Path, BluetoothDevice Device) Device)> DeviceAsync(string address, CancellationToken ct)
    {
        var found = await FindAsync(ct) ?? throw new InvalidOperationException("This device has no Bluetooth.");
        return found.Devices.TryGetValue(address, out var device) ? (found.Adapter, device) : throw new InvalidOperationException("That device isn't there any more. Scan again.");
    }

    private async Task<Found?> FindAsync(CancellationToken ct)
    {
        var result = await RunAsync("busctl", ["--system", "--json=short", "--timeout=5", "call", "org.bluez", "/",
            "org.freedesktop.DBus.ObjectManager", "GetManagedObjects"], ct);
        if (result.ExitCode != 0) return null;
        try
        {
            using var json = JsonDocument.Parse(result.Output);
            string? adapter = null;
            var on = false;
            var devices = new Dictionary<string, (string, BluetoothDevice)>();
            foreach (var item in json.RootElement.GetProperty("data")[0].EnumerateObject())
            {
                if (adapter is null && item.Value.TryGetProperty("org.bluez.Adapter1", out var a)) (adapter, on) = (item.Name, Flag(a, "Powered"));
                if (!item.Value.TryGetProperty("org.bluez.Device1", out var d) || Text(d, "Address") is not { } address) continue;
                // A device without a name is a passing phone or beacon, not something to connect.
                if (Text(d, "Name") is not { } name) continue;
                var icon = Text(d, "Icon") ?? "";
                devices[address] = (item.Name, new BluetoothDevice(address, Text(d, "Alias") ?? name, icon, Flag(d, "Paired"), Flag(d, "Connected")));
            }
            return adapter is null ? null : new Found(adapter, on, devices);
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or IndexOutOfRangeException) { return null; }
    }

    private static string? Text(JsonElement properties, string name) =>
        properties.TryGetProperty(name, out var p) && p.GetProperty("data") is { ValueKind: JsonValueKind.String } v ? v.GetString() : null;

    private static bool Flag(JsonElement properties, string name) =>
        properties.TryGetProperty(name, out var p) && p.GetProperty("data").ValueKind == JsonValueKind.True;

    private async Task CallAsync(string path, string type, string method, string[] arguments, string problem, CancellationToken ct)
    {
        var result = await RunAsync("busctl", ["--system", "--timeout=35", "call", "org.bluez", path, type, method, .. arguments], ct);
        if (result.ExitCode != 0) throw new InvalidOperationException(problem);
    }

    private async Task SetAsync(string path, string type, string property, bool value, string problem, CancellationToken ct)
    {
        var result = await RunAsync("busctl", ["--system", "--timeout=10", "set-property", "org.bluez", path, type, property, "b", value ? "true" : "false"], ct);
        if (result.ExitCode != 0) throw new InvalidOperationException(problem);
    }

    private async Task<CommandResult> RunAsync(string program, string[] arguments, CancellationToken ct)
    {
        try { return await runner.RunAsync(program, arguments, ct); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return new CommandResult(124, "", "Timed out."); }
    }
}
