using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace GrevOS.Agent.SystemServices;

/// <summary>The newest GrevOS release, as grev.dad describes it (/api/grevos/latest).</summary>
public sealed record UpdateRelease(string Version, string? Published, string? Notes, string? Url);

/// <summary>What the root-side updater (grevos-update) last wrote to /var/lib/grevos-update/status.json.</summary>
public sealed record UpdaterStatus(string State, string Message, string? Version, string? Time);

public sealed record UpdateInfo(
    string Current,
    UpdateRelease? Latest,
    bool Available,
    DateTimeOffset? CheckedAt,
    string? CheckError,
    UpdaterStatus? Updater,
    bool Busy,
    bool Auto);

/// <summary>
/// Software updates. The agent itself cannot install anything (it runs unprivileged): it asks grev.dad
/// what the newest release is, and starts grevos-update.service, which the grevos-agent package's
/// polkit rule allows and which does the download and install as root.
/// </summary>
public sealed class UpdateService(AgentOptions options, IHttpClientFactory httpClients, ICommandRunner runner, SystemInfoService systemInfo)
{
    public const string HttpClientName = "updates";
    private static readonly string[] BusyStates = ["checking", "downloading", "installing"];
    private readonly object gate = new();
    private UpdateRelease? latest;
    private DateTimeOffset? checkedAt;
    private string? checkError;

    /// <summary>New releases install at night (grevos-update-nightly.service) unless this file exists.</summary>
    private readonly string manualFile = Path.Combine(options.DataDirectory, "manual-updates");

    public UpdateInfo SetAuto(bool on)
    {
        if (on) File.Delete(manualFile); else File.WriteAllText(manualFile, "");
        return GetInfo();
    }

    public string CurrentVersion => systemInfo.ReadGrevOSVersion();

    public UpdateInfo GetInfo()
    {
        var updater = ReadUpdaterStatus();
        lock (gate)
        {
            var current = CurrentVersion;
            return new UpdateInfo(current, latest,
                latest is not null && DebianVersion.Compare(latest.Version, current) > 0,
                checkedAt, checkError, updater, updater is not null && BusyStates.Contains(updater.State), !File.Exists(manualFile));
        }
    }

    public async Task<UpdateInfo> CheckAsync(CancellationToken cancellationToken)
    {
        UpdateRelease? release = null;
        string? error = null;
        try
        {
            var client = httpClients.CreateClient(HttpClientName);
            using var response = await client.GetAsync(options.UpdateFeedUrl, cancellationToken);
            if (response.StatusCode == System.Net.HttpStatusCode.NotFound) error = "No GrevOS release has been published yet.";
            else if (!response.IsSuccessStatusCode) error = $"The update server answered {(int)response.StatusCode}.";
            else
            {
                var feed = await response.Content.ReadFromJsonAsync<FeedResponse>(FeedJson, cancellationToken);
                if (feed?.Version is not { Length: > 0 } version) error = "The update server sent an incomplete answer.";
                else release = new UpdateRelease(version, feed.Published, feed.Notes, feed.Url);
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            error = "Could not reach the update server. Check the internet connection.";
        }

        lock (gate)
        {
            if (release is not null) latest = release;
            checkedAt = DateTimeOffset.UtcNow;
            checkError = error;
        }
        return GetInfo();
    }

    /// <summary>Starts the updater. It installs only if grev.dad has a newer release than this device.</summary>
    public async Task<string?> StartInstallAsync(CancellationToken cancellationToken)
    {
        if (GetInfo().Busy) return null; // already running
        var result = await runner.RunAsync("systemctl", ["start", "--no-block", "grevos-update.service"], cancellationToken);
        return result.ExitCode == 0 ? null : $"Could not start the updater: {FirstLine(result.Error) ?? "unknown error"}";
    }

    private UpdaterStatus? ReadUpdaterStatus()
    {
        var path = options.SystemPath(options.UpdateStatusPath);
        try
        {
            if (!File.Exists(path)) return null;
            var status = JsonSerializer.Deserialize<UpdaterStatus>(File.ReadAllText(path), FeedJson);
            if (status is null || string.IsNullOrEmpty(status.State)) return null;
            // A run that was cut off (power loss, restart) never writes its last state: don't show it as running forever.
            if (BusyStates.Contains(status.State) && DateTimeOffset.TryParse(status.Time, out var time) && DateTimeOffset.UtcNow - time > TimeSpan.FromHours(1))
            {
                return status with { State = "failed", Message = "The last update did not finish." };
            }
            return status;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    private static string? FirstLine(string text) =>
        text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();

    private static readonly JsonSerializerOptions FeedJson = new() { PropertyNameCaseInsensitive = true };

    private sealed record FeedResponse(
        [property: JsonPropertyName("version")] string? Version,
        [property: JsonPropertyName("published")] string? Published,
        [property: JsonPropertyName("notes")] string? Notes,
        [property: JsonPropertyName("url")] string? Url);
}

/// <summary>Debian version ordering (dpkg's rules), so "0.2.0~ci5" is older than "0.2.0".</summary>
public static class DebianVersion
{
    public static int Compare(string a, string b)
    {
        var (ea, va, ra) = Split(a);
        var (eb, vb, rb) = Split(b);
        if (ea != eb) return ea.CompareTo(eb);
        var upstream = ComparePart(va, vb);
        return upstream != 0 ? upstream : ComparePart(ra, rb);
    }

    private static (int Epoch, string Version, string Revision) Split(string value)
    {
        value = value.Trim();
        var epoch = 0;
        var colon = value.IndexOf(':');
        if (colon > 0 && int.TryParse(value[..colon], out var parsed)) { epoch = parsed; value = value[(colon + 1)..]; }
        var dash = value.LastIndexOf('-');
        return dash > 0 ? (epoch, value[..dash], value[(dash + 1)..]) : (epoch, value, "");
    }

    private static int Order(char c) =>
        c == '~' ? -1 : char.IsDigit(c) ? 0 : char.IsLetter(c) ? c : c + 256;

    private static int ComparePart(string a, string b)
    {
        int i = 0, j = 0;
        while (i < a.Length || j < b.Length)
        {
            // Non-digit run, compared character by character ('~' sorts before everything, even the end).
            while ((i < a.Length && !char.IsDigit(a[i])) || (j < b.Length && !char.IsDigit(b[j])))
            {
                var ca = i < a.Length && !char.IsDigit(a[i]) ? Order(a[i]) : 0;
                var cb = j < b.Length && !char.IsDigit(b[j]) ? Order(b[j]) : 0;
                if (ca != cb) return ca.CompareTo(cb);
                if (i < a.Length && !char.IsDigit(a[i])) i++;
                if (j < b.Length && !char.IsDigit(b[j])) j++;
            }
            // Digit run, compared as a number.
            long na = 0, nb = 0;
            while (i < a.Length && char.IsDigit(a[i])) na = na * 10 + (a[i++] - '0');
            while (j < b.Length && char.IsDigit(b[j])) nb = nb * 10 + (b[j++] - '0');
            if (na != nb) return na.CompareTo(nb);
        }
        return 0;
    }
}
