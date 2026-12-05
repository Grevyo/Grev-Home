using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace GrevOS.Agent.Entertainment;

/// <summary>
/// Passes live TV and radio on to the screen. The browser won't play most streams straight from another website, so it
/// asks here: playlists are rewritten so that everything in them comes this way too.
/// </summary>
public sealed partial class StreamRelay(IHttpClientFactory http)
{
    public const string HttpClientName = "streams";
    private const int LongestPlaylist = 4 * 1024 * 1024;

    public async Task SendAsync(string url, HttpContext context)
    {
        var ct = context.RequestAborted;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var address) || address.Scheme is not ("http" or "https")) { context.Response.StatusCode = 400; return; }
        using var request = new HttpRequestMessage(HttpMethod.Get, address);
        if (RangeHeaderValue.TryParse(context.Request.Headers.Range, out var range)) request.Headers.Range = range;
        try
        {
            using var response = await http.CreateClient(HttpClientName).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            context.Response.StatusCode = (int)response.StatusCode;
            if (!response.IsSuccessStatusCode) return;
            var from = response.RequestMessage?.RequestUri ?? address; // after any redirect
            var type = response.Content.Headers.ContentType?.ToString() ?? "application/octet-stream";
            if (type.Contains("mpegurl", StringComparison.OrdinalIgnoreCase) || from.AbsolutePath.EndsWith(".m3u8", StringComparison.OrdinalIgnoreCase))
            {
                if (response.Content.Headers.ContentLength > LongestPlaylist) { context.Response.StatusCode = 502; return; }
                context.Response.StatusCode = 200;
                context.Response.ContentType = "application/vnd.apple.mpegurl";
                context.Response.Headers.CacheControl = "no-store";
                await context.Response.WriteAsync(Rewrite(await response.Content.ReadAsStringAsync(ct), from, context.Request.Query["t"].ToString()), ct);
                return;
            }
            context.Response.ContentType = type;
            context.Response.ContentLength = response.Content.Headers.ContentLength;
            if (response.Content.Headers.ContentRange is { } part) context.Response.Headers.ContentRange = part.ToString();
            await (await response.Content.ReadAsStreamAsync(ct)).CopyToAsync(context.Response.Body, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or SocketException)
        {
            if (!context.Response.HasStarted) context.Response.StatusCode = 502;
            else context.Abort();
        }
    }

    public static string Rewrite(string playlist, Uri from, string token)
    {
        string Here(string address) => Uri.TryCreate(from, address, out var full) ? $"/api/stream?t={token}&u={Uri.EscapeDataString(full.AbsoluteUri)}" : address;
        return string.Join('\n', playlist.Split('\n').Select(line => line.Trim()).Select(line =>
            line.Length == 0 ? line : line[0] == '#' ? Inside().Replace(line, m => $"URI=\"{Here(m.Groups[1].Value)}\"") : Here(line)));
    }

    /// <summary>Only connects to the internet: a playlist must not reach the router or anything else at home.</summary>
    public static HttpMessageHandler Handler() => new SocketsHttpHandler
    {
        AutomaticDecompression = DecompressionMethods.All,
        ConnectTimeout = TimeSpan.FromSeconds(10),
        ConnectCallback = async (context, ct) =>
        {
            var found = await Dns.GetHostAddressesAsync(context.DnsEndPoint.Host, ct);
            var outside = found.Where(IsOutside).ToArray();
            if (outside.Length == 0) throw new HttpRequestException("That address isn't on the internet.");
            var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try { await socket.ConnectAsync(outside, context.DnsEndPoint.Port, ct); return new NetworkStream(socket, ownsSocket: true); }
            catch { socket.Dispose(); throw; }
        },
    };

    public static bool IsOutside(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IPAddress.IsLoopback(address) || address.IsIPv6LinkLocal || address.IsIPv6SiteLocal || address.IsIPv6UniqueLocal || address.IsIPv6Multicast) return false;
        if (address.AddressFamily == AddressFamily.InterNetworkV6) return !address.Equals(IPAddress.IPv6Any);
        var b = address.GetAddressBytes();
        return !(b[0] is 0 or 10 or >= 224 || (b[0] == 172 && b[1] is >= 16 and < 32) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254) || (b[0] == 100 && b[1] is >= 64 and < 128));
    }

    [GeneratedRegex("URI=\"([^\"]+)\"")]
    private static partial Regex Inside();
}
