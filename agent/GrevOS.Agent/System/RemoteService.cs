using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text.Json;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SystemServices;

/// <param name="Address">This device's address at home, for the VNC viewer.</param>
/// <param name="Password">Only for an admin.</param>
public sealed record RemoteControl(bool On, string? Address, string Username, string? Password = null);

/// <summary>
/// Seeing and controlling the screen from a computer at home, with a VNC viewer. Off until an admin switches it on, which
/// makes a new password. The kiosk's remote-control program does the work, told through /run/grevos-apps/remote.json.
/// </summary>
public sealed class RemoteService(AgentOptions options, HomeStore store, ILogger<RemoteService> logger)
{
    private const string Username = "grev";
    private const string Setting = "remote.password";

    private string? Password => store.GetSetting(Setting) is { Length: > 0 } password ? password : null;

    public RemoteControl Get(bool admin = false) => new(Password is not null, Address(), Username, admin ? Password : null);

    public void Switch(bool on)
    {
        if (on == Password is not null) return;
        store.SetSetting(Setting, on ? RandomNumberGenerator.GetString("abcdefghjkmnpqrstuvwxyz23456789", 10) : "");
        Apply();
    }

    /// <summary>Tells the kiosk (/run is empty after a restart).</summary>
    public void Apply()
    {
        try
        {
            var path = Path.Combine(options.SystemPath(options.AppRequestDirectory), "remote.json");
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(Password is { } password ? new { username = Username, password } : null));
            File.Move(path + ".tmp", path, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { logger.LogWarning("Remote control can't be changed: {Message}", ex.Message); }
    }

    private static string? Address()
    {
        try
        {
            return NetworkInterface.GetAllNetworkInterfaces()
                .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                .Select(n => n.GetIPProperties()).OrderByDescending(p => p.GatewayAddresses.Count)
                .SelectMany(p => p.UnicastAddresses).FirstOrDefault(a => a.Address.AddressFamily == AddressFamily.InterNetwork)?.Address.ToString();
        }
        catch (NetworkInformationException) { return null; }
    }
}
