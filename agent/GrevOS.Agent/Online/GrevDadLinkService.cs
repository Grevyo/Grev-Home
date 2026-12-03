using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using GrevOS.Agent.Data;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.SystemServices;

namespace GrevOS.Agent.Online;

/// <summary>The grev.dad account this screen is linked to, and a link in progress.</summary>
public sealed record GrevDadLinkInfo(bool Linked, string? Username, string? DisplayName, DateTimeOffset? LastSync,
    PendingLinkInfo? Pending, string? Message);

public sealed record PendingLinkInfo(string UserCode, string VerificationUri, string VerificationUriComplete, DateTimeOffset ExpiresAt);

/// <summary>
/// Links this screen, or one person on it, to a grev.dad account and collects what is sent from there.
/// Linking is a device-code flow: grev.dad gives a code, a member approves it at grev.dad/link, and this
/// screen collects a device token once. The token is kept in the household database and is only sent to
/// grev.dad. Removing the link on either side stops it working.
/// </summary>
public sealed class GrevDadLinkService(AgentOptions options, HomeStore store, VideoService videos, Organiser.OrganiserService organiser, SystemInfoService system,
    IHttpClientFactory httpClients, ILogger<GrevDadLinkService> log, string? member = null)
{
    public const string HttpClientName = "grevdad";
    private const string ScreenUsernameKey = "grevdad.username";
    private readonly string TokenKey = Key(member, "token");
    private readonly string DeviceKey = Key(member, "deviceId");
    private readonly string UsernameKey = Key(member, "username");
    private readonly string DisplayNameKey = Key(member, "displayName");
    private readonly string LastSyncKey = Key(member, "lastSync");
    private readonly string AppliedKey = Key(member, "applied"); // done here, but not confirmed to grev.dad yet

    private static string Key(string? member, string name) => member is null ? $"grevdad.{name}" : $"grevdad.{member}.{name}";

    private readonly SemaphoreSlim _gate = new(1, 1);
    private PendingLink? _pending;
    private string? _message;
    private string? _sentLists;

    private sealed record PendingLink(string LinkId, string DeviceCode, PendingLinkInfo Info);

    public bool IsLinked => store.GetSetting(TokenKey) is { Length: > 0 };
    public bool IsPending => _pending is { } p && p.Info.ExpiresAt > DateTimeOffset.UtcNow;

    public GrevDadLinkInfo GetInfo()
    {
        var pending = IsPending ? _pending!.Info : null;
        var lastSync = DateTimeOffset.TryParse(store.GetSetting(LastSyncKey), System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AssumeUniversal, out var at) ? at : (DateTimeOffset?)null;
        return new GrevDadLinkInfo(IsLinked, store.GetSetting(UsernameKey), store.GetSetting(DisplayNameKey), lastSync, pending, _message);
    }

    /// <summary>Asks grev.dad for a new code to show on the screen.</summary>
    public async Task<string?> StartAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (IsLinked) return "Already linked. Remove the link first.";
            var household = store.HouseholdName ?? "";
            var screen = household.Length > 0 ? $"{household} screen" : "Grev Home screen";
            if (member is not null && store.GetMember(member) is { } person) screen = $"{person.Name} on {screen}";
            using var response = await Client().PostAsJsonAsync(Url("/api/grevos/link/start"), new { deviceName = screen, household }, ct);
            if (!response.IsSuccessStatusCode) return "grev.dad didn't answer. Check the Wi-Fi and try again.";
            var data = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
            var info = new PendingLinkInfo(Str(data, "userCode"), Str(data, "verificationUri"), Str(data, "verificationUriComplete"),
                DateTimeOffset.FromUnixTimeSeconds(data.TryGetProperty("expiresAt", out var e) && e.TryGetInt64(out var s) ? s : 0));
            var linkId = Str(data, "linkId");
            var deviceCode = Str(data, "deviceCode");
            if (linkId.Length == 0 || deviceCode.Length == 0 || info.UserCode.Length == 0) return "grev.dad sent an answer this screen doesn't understand.";
            _pending = new PendingLink(linkId, deviceCode, info);
            _message = null;
            return null;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return "grev.dad couldn't be reached. Check the Wi-Fi and try again.";
        }
        finally { _gate.Release(); }
    }

    public void CancelPending() => _pending = null;

    /// <summary>Asks grev.dad whether the code shown has been approved, and collects the device token if so.</summary>
    public async Task PollPendingAsync(CancellationToken ct)
    {
        if (_pending is not { } pending) return;
        await _gate.WaitAsync(ct);
        try
        {
            if (_pending != pending) return;
            using var response = await Client().PostAsJsonAsync(Url("/api/grevos/link/status"), new { linkId = pending.LinkId, deviceCode = pending.DeviceCode }, ct);
            if (response.StatusCode == HttpStatusCode.NotFound) { _pending = null; _message = "The code ran out. Start again for a new one."; return; }
            if (!response.IsSuccessStatusCode) return;
            var data = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
            switch (Str(data, "status"))
            {
                case "approved":
                    var token = Str(data, "deviceToken");
                    if (token.Length == 0) return;
                    store.SetSetting(TokenKey, token);
                    store.SetSetting(DeviceKey, Str(data, "deviceId"));
                    var account = data.TryGetProperty("account", out var a) && a.ValueKind == JsonValueKind.Object ? a : default;
                    store.SetSetting(UsernameKey, account.ValueKind == JsonValueKind.Object ? Str(account, "username") : "");
                    store.SetSetting(DisplayNameKey, account.ValueKind == JsonValueKind.Object ? Str(account, "displayName") : "");
                    _pending = null;
                    _message = null;
                    log.LogInformation("Linked to grev.dad");
                    break;
                case "denied": _pending = null; _message = "The link was refused on grev.dad."; break;
                case "expired": _pending = null; _message = "The code ran out. Start again for a new one."; break;
                case "used": _pending = null; _message = "That code has already been used. Start again for a new one."; break;
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { /* try again next time */ }
        finally { _gate.Release(); }
    }

    /// <summary>Unlinks on grev.dad (if it can be reached) and forgets the token here.</summary>
    public async Task RemoveAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (store.GetSetting(TokenKey) is { Length: > 0 })
            {
                try
                {
                    using var request = DeviceRequest(HttpMethod.Post, "/api/grevos/device/unlink");
                    request.Content = JsonContent.Create(new { });
                    using var _ = await Client().SendAsync(request, ct);
                }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { /* removed here anyway */ }
            }
            Forget(null);
        }
        finally { _gate.Release(); }
    }

    /// <summary>Says hello to grev.dad (with the GrevOS version) and collects anything sent to this screen.</summary>
    public async Task<int> SyncAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (store.GetSetting(TokenKey) is not { Length: > 0 }) return 0;
            using (var hello = DeviceRequest(HttpMethod.Get, "/api/grevos/device"))
            using (var response = await Client().SendAsync(hello, ct))
            {
                if (response.StatusCode == HttpStatusCode.Unauthorized) { Forget("This screen was removed from grev.dad. Link it again to receive videos."); return 0; }
                if (!response.IsSuccessStatusCode) return 0;
                var data = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
                if (data.TryGetProperty("account", out var account) && account.ValueKind == JsonValueKind.Object)
                {
                    store.SetSetting(UsernameKey, Str(account, "username"));
                    store.SetSetting(DisplayNameKey, Str(account, "displayName"));
                }
            }

            JsonElement inbox;
            using (var request = DeviceRequest(HttpMethod.Get, "/api/grevos/device/inbox"))
            using (var response = await Client().SendAsync(request, ct))
            {
                if (!response.IsSuccessStatusCode) return 0;
                inbox = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
            }

            var done = new List<string>();
            var applied = (store.GetSetting(AppliedKey) ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
            var added = 0;
            if (inbox.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in items.EnumerateArray())
                {
                    var id = Str(item, "id");
                    if (id.Length == 0) continue;
                    if (applied.Contains(id)) { done.Add(id); continue; } // sent again: things may have changed here since
                    if (Str(item, "kind") == "video")
                    {
                        var (video, error) = await videos.AddAsync(Str(item, "link"), ct);
                        if (video is not null) added++;
                        else log.LogWarning("A video sent from grev.dad was not added: {Error}", error);
                    }
                    if (Str(item, "kind") == "list") ChangeList(item);
                    done.Add(id); // confirmed even if it couldn't be used, so it isn't sent again and again
                    applied.Add(id);
                    store.SetSetting(AppliedKey, string.Join(',', applied));
                }
            }
            await SendListsAsync(ct); // before confirming, so the phone never sees a list without what was just done to it
            if (done.Count > 0)
            {
                using var ack = DeviceRequest(HttpMethod.Post, "/api/grevos/device/inbox/ack");
                ack.Content = JsonContent.Create(new { ids = done });
                using var confirmed = await Client().SendAsync(ack, ct);
                if (confirmed.IsSuccessStatusCode) store.SetSetting(AppliedKey, null);
            }
            store.SetSetting(LastSyncKey, DateTimeOffset.UtcNow.ToString("O"));
            _message = null;
            return added;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException) { return 0; }
        finally { _gate.Release(); }
    }

    /// <summary>Something added to or ticked on a shared list from a phone.</summary>
    private void ChangeList(JsonElement change)
    {
        var list = Str(change, "list");
        if (!organiser.ListExists(list)) return; // removed or made private since
        var items = organiser.GetItems(list);
        var text = Str(change, "text").Trim();
        if (text.Length is > 0 and <= 120)
        {
            if (!items.Any(i => !i.Done && string.Equals(i.Text, text, StringComparison.OrdinalIgnoreCase))) organiser.AddItem(list, text, member);
        }
        else if (change.TryGetProperty("done", out var done) && items.FirstOrDefault(i => i.Id == Str(change, "item")) is { } item
            && item.Done != (done.ValueKind == JsonValueKind.True)) organiser.ToggleItem(list, item.Id, member);
    }

    /// <summary>Puts the shared lists (never private ones) on grev.dad for the family's phones, when they have changed.</summary>
    private async Task SendListsAsync(CancellationToken ct)
    {
        // Someone whose account the whole screen is linked to as well already has the lists from that.
        var twice = member is not null && store.GetSetting(UsernameKey) is { Length: > 0 } me && me == store.GetSetting(ScreenUsernameKey);
        var lists = organiser.GetLists().Take(twice ? 0 : 30).Select(l => new
        {
            id = l.Id, name = l.Name, icon = l.Icon,
            items = organiser.GetItems(l.Id).Take(200).Select(i => new { id = i.Id, text = i.Text, done = i.Done }),
        });
        var body = JsonSerializer.Serialize(new { lists });
        if (body == _sentLists) return;
        using var request = DeviceRequest(HttpMethod.Post, "/api/grevos/device/lists");
        request.Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
        using var response = await Client().SendAsync(request, ct);
        if (response.IsSuccessStatusCode) _sentLists = body;
    }

    private void Forget(string? message)
    {
        _sentLists = null;
        foreach (var key in new[] { TokenKey, DeviceKey, UsernameKey, DisplayNameKey, LastSyncKey, AppliedKey }) store.SetSetting(key, null);
        _message = message;
    }

    private HttpRequestMessage DeviceRequest(HttpMethod method, string path)
    {
        var request = new HttpRequestMessage(method, Url(path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", store.GetSetting(TokenKey));
        request.Headers.TryAddWithoutValidation("X-GrevOS-Version", system.ReadGrevOSVersion());
        return request;
    }

    private HttpClient Client() => httpClients.CreateClient(HttpClientName);
    private string Url(string path) => options.GrevDadUrl.TrimEnd('/') + path;

    private static string Str(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? "" : "";
}

/// <summary>The whole screen's grev.dad link, and each person's own.</summary>
public sealed class GrevDadLinks(GrevDadLinkService screen, HomeStore store, IServiceProvider services)
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, GrevDadLinkService> _people = new();

    public GrevDadLinkService For(string? member) =>
        member is null ? screen : _people.GetOrAdd(member, id => ActivatorUtilities.CreateInstance<GrevDadLinkService>(services, id));

    public IReadOnlyList<GrevDadLinkService> All() => [screen, .. store.GetMembers().Select(m => For(m.GrevId))];
}

/// <summary>Checks grev.dad every minute for things sent to this screen (every few seconds while a code is shown).</summary>
public sealed class GrevDadSyncWorker(GrevDadLinks links, ILogger<GrevDadSyncWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);
            var lastSync = DateTimeOffset.MinValue;
            while (!stoppingToken.IsCancellationRequested)
            {
                var all = links.All();
                var due = DateTimeOffset.UtcNow - lastSync >= TimeSpan.FromSeconds(60);
                if (due) lastSync = DateTimeOffset.UtcNow;
                foreach (var link in all)
                {
                    try
                    {
                        if (link.IsPending) await link.PollPendingAsync(stoppingToken);
                        if (due && link.IsLinked) await link.SyncAsync(stoppingToken);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "grev.dad sync failed"); }
                }
                await Task.Delay(TimeSpan.FromSeconds(all.Any(l => l.IsPending) ? 3 : 10), stoppingToken);
            }
        }
        catch (OperationCanceledException) { }
    }
}
