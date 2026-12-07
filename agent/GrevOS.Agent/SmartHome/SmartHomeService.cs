using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using GrevOS.Agent.Data;

namespace GrevOS.Agent.SmartHome;

/// <summary>A device or control from Home Assistant, as Grev Home shows it.</summary>
public sealed record Device(string EntityId, string Domain, string Name, string State, double? Brightness, double? Temperature,
    double? Target, string? Unit, bool Favourite, IReadOnlyList<string> Actions);

/// <summary>
/// Smart home control through Home Assistant's REST API. Home Assistant already talks to Zigbee, Z-Wave, MQTT,
/// Matter, Hue, Tuya, Sonos and hundreds more, so Grev Home only needs to talk to Home Assistant. An admin signs in
/// with their Home Assistant username and password (which aren't kept), or pastes a long-lived access token.
/// </summary>
public sealed partial class SmartHomeService(HomeStore store, IHttpClientFactory http)
{
    public const string HttpClientName = "smarthome";

    /// <summary>What can be done to each kind of device. Locks can only be unlocked with an admin's PIN.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> DomainActions = new Dictionary<string, string[]>
    {
        ["light"] = ["toggle", "turn_on", "turn_off", "brightness"],
        ["switch"] = ["toggle", "turn_on", "turn_off"],
        ["fan"] = ["toggle", "turn_on", "turn_off"],
        ["input_boolean"] = ["toggle", "turn_on", "turn_off"],
        ["cover"] = ["open_cover", "close_cover", "stop_cover"],
        ["climate"] = ["temperature"],
        ["scene"] = ["turn_on"],
        ["script"] = ["turn_on"],
        ["button"] = ["press"],
        ["media_player"] = ["media_play_pause", "volume_up", "volume_down", "turn_off"],
        ["lock"] = ["lock", "unlock"],
        ["sensor"] = [],
        ["binary_sensor"] = [],
    };

    public string? Url => store.GetSetting("smarthome.url");
    public bool HasToken => !string.IsNullOrEmpty(store.GetSetting("smarthome.token")) || SignedIn;
    private bool SignedIn => !string.IsNullOrEmpty(store.GetSetting("smarthome.refresh"));
    public bool Connected => Url is not null && HasToken;

    public IReadOnlyList<string> Favourites =>
        JsonSerializer.Deserialize<List<string>>(store.GetSetting("smarthome.favourites") ?? "[]") ?? [];

    public static bool ValidEntity(string? id) => id is not null && EntityPattern().IsMatch(id);

    public string? Save(string? url, string? token)
    {
        if (url is null)
        {
            foreach (var key in new[] { "url", "token", "favourites", "refresh", "client", "lists" }) store.SetSetting("smarthome." + key, null);
            _access = null;
            return null;
        }
        if (Address(url) is not { } address) return "Enter Home Assistant's address, e.g. http://homeassistant.local:8123.";
        if (string.IsNullOrEmpty(token) && !HasToken) return "Sign in with your Home Assistant username and password.";
        store.SetSetting("smarthome.url", address);
        if (!string.IsNullOrEmpty(token))
        {
            store.SetSetting("smarthome.token", token.Trim());
            store.SetSetting("smarthome.refresh", null);
            _access = null;
        }
        return null;
    }

    /// <summary>An address as typed: "zimaos.local" means http://zimaos.local:8123, where Home Assistant is.</summary>
    public static string? Address(string typed)
    {
        typed = typed.Trim();
        var plain = !typed.Contains("://");
        if (!Uri.TryCreate(plain ? "http://" + typed : typed, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")) return null;
        return plain && uri.IsDefaultPort ? $"http://{uri.Host}:8123" : uri.GetLeftPart(UriPartial.Authority);
    }

    /// <summary>
    /// Signs in as Home Assistant's own page does, and keeps only the token that gives (it can be taken away in Home
    /// Assistant under Profile → Security). Returns what went wrong.
    /// </summary>
    public async Task<string?> SignInAsync(string url, string username, string password, CancellationToken ct)
    {
        if (Address(url) is not { } address) return "Enter Home Assistant's address, e.g. http://homeassistant.local:8123.";
        var client = address + "/";
        try
        {
            using var web = http.CreateClient(HttpClientName);
            using var started = await web.PostAsJsonAsync(address + "/auth/login_flow",
                new { client_id = client, handler = new[] { "homeassistant", null }, redirect_uri = client }, ct);
            if (!started.IsSuccessStatusCode)
                return $"Home Assistant answered {(int)started.StatusCode}. If it's new, open {address} on your phone or computer and create your account first.";
            var flow = (await started.Content.ReadFromJsonAsync<JsonElement>(ct)).GetProperty("flow_id").GetString();
            using var answered = await web.PostAsJsonAsync($"{address}/auth/login_flow/{flow}", new { client_id = client, username, password }, ct);
            if (!answered.IsSuccessStatusCode) return $"Home Assistant didn't let you in ({(int)answered.StatusCode}).";
            var answer = await answered.Content.ReadFromJsonAsync<JsonElement>(ct);
            if (answer.GetProperty("type").GetString() != "create_entry")
                return answer.TryGetProperty("step_id", out var step) && step.GetString() == "init"
                    ? "That username or password is not right."
                    : "That account uses two-step sign-in. Use an access token instead.";
            using var given = await web.PostAsync(address + "/auth/token", new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code", ["code"] = answer.GetProperty("result").GetString()!, ["client_id"] = client,
            }), ct);
            if (!given.IsSuccessStatusCode) return $"Home Assistant didn't let you in ({(int)given.StatusCode}).";
            var tokens = await given.Content.ReadFromJsonAsync<JsonElement>(ct);
            store.SetSetting("smarthome.refresh", tokens.GetProperty("refresh_token").GetString());
            store.SetSetting("smarthome.client", client);
            store.SetSetting("smarthome.token", null);
            Keep(tokens);
            return null;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException or InvalidOperationException)
        {
            return $"Couldn't reach Home Assistant at {address}. Check the address, and that it's running.";
        }
    }

    /// <summary>Tells Home Assistant this screen no longer needs its sign-in, if it can be reached.</summary>
    public async Task SignOutAsync(CancellationToken ct)
    {
        if (!SignedIn) return;
        try
        {
            using var web = http.CreateClient(HttpClientName);
            using var _ = await web.PostAsync(Url + "/auth/revoke", new FormUrlEncodedContent(new Dictionary<string, string> { ["token"] = store.GetSetting("smarthome.refresh")! }), ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { /* forgotten here anyway */ }
    }

    private (string Token, DateTimeOffset Until)? _access;

    private void Keep(JsonElement tokens) => _access = (tokens.GetProperty("access_token").GetString()!,
        DateTimeOffset.UtcNow.AddSeconds(tokens.GetProperty("expires_in").GetInt32() - 60));

    /// <summary>The pasted token, or after signing in, one that Home Assistant renews every half hour.</summary>
    private async Task<string?> TokenAsync(CancellationToken ct)
    {
        if (!SignedIn) return store.GetSetting("smarthome.token");
        if (_access is { } access && access.Until > DateTimeOffset.UtcNow) return access.Token;
        using var web = http.CreateClient(HttpClientName);
        using var response = await web.PostAsync(Url + "/auth/token", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "refresh_token", ["refresh_token"] = store.GetSetting("smarthome.refresh")!, ["client_id"] = store.GetSetting("smarthome.client")!,
        }), ct);
        if (response.StatusCode is System.Net.HttpStatusCode.BadRequest or System.Net.HttpStatusCode.Forbidden)
            throw new HttpRequestException("this screen was signed out: sign in again in Settings → Smart home");
        response.EnsureSuccessStatusCode();
        Keep(await response.Content.ReadFromJsonAsync<JsonElement>(ct));
        return _access!.Value.Token;
    }

    /// <summary>Asks Home Assistant for something (or with a body, to do something). Null if it refuses; throws if it failed.</summary>
    public async Task<JsonNode?> AskAsync(string path, JsonObject? body, CancellationToken ct)
    {
        if (!Connected) return null;
        using var client = await ClientAsync(ct);
        using var response = body is null ? await client.GetAsync(Url + path, ct)
            : await client.PostAsync(Url + path, new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json"), ct);
        if ((int)response.StatusCode >= 500) response.EnsureSuccessStatusCode();
        return response.IsSuccessStatusCode ? await response.Content.ReadFromJsonAsync<JsonNode>(ct) : null;
    }

    public void SetFavourites(IEnumerable<string> ids) =>
        store.SetSetting("smarthome.favourites", JsonSerializer.Serialize(ids.Where(ValidEntity).Distinct().Take(60).ToList()));

    /// <summary>Checks the address and token by asking Home Assistant for its configuration.</summary>
    public async Task<(string? Location, string? Error)> TestAsync(string url, string? token, CancellationToken ct)
    {
        try
        {
            using var client = Client(string.IsNullOrEmpty(token) ? await TokenAsync(ct) : token);
            using var response = await client.GetAsync(url.TrimEnd('/') + "/api/config", ct);
            if (response.StatusCode == System.Net.HttpStatusCode.Unauthorized) return (null, "Home Assistant refused the token.");
            if (!response.IsSuccessStatusCode) return (null, $"Home Assistant answered {(int)response.StatusCode}.");
            var config = await response.Content.ReadFromJsonAsync<JsonObject>(ct);
            return (config?["location_name"]?.GetValue<string>() ?? "Home Assistant", null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return (null, $"Couldn't reach Home Assistant at {url} ({ex.Message}).");
        }
    }

    /// <summary>All supported devices, favourites first.</summary>
    public async Task<(IReadOnlyList<Device> Devices, string? Error)> DevicesAsync(CancellationToken ct)
    {
        if (!Connected) return ([], "Smart home isn't set up. An admin can connect Home Assistant in Settings → Smart home.");
        try
        {
            using var client = await ClientAsync(ct);
            using var response = await client.GetAsync(Url + "/api/states", ct);
            if (!response.IsSuccessStatusCode) return ([], $"Home Assistant answered {(int)response.StatusCode}.");
            var states = await response.Content.ReadFromJsonAsync<JsonArray>(ct) ?? [];
            var favourites = Favourites.ToHashSet();
            var devices = states.OfType<JsonObject>().Select(s => ToDevice(s, favourites)).OfType<Device>()
                .OrderByDescending(d => d.Favourite).ThenBy(d => DomainOrder(d.Domain)).ThenBy(d => d.Name, StringComparer.OrdinalIgnoreCase).ToList();
            return (devices, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return ([], $"Couldn't reach Home Assistant ({ex.Message}).");
        }
    }

    /// <summary>Runs an action on a device. The value is a brightness (0-100) or a temperature.</summary>
    public async Task<string?> ActAsync(string entityId, string action, double? value, CancellationToken ct)
    {
        if (!Connected) return "Smart home isn't set up.";
        if (!ValidEntity(entityId)) return "That device was not found.";
        var domain = entityId[..entityId.IndexOf('.')];
        if (!DomainActions.TryGetValue(domain, out var allowed) || !allowed.Contains(action)) return "That can't be done to this device.";
        var data = new JsonObject { ["entity_id"] = entityId };
        var service = action;
        if (action == "brightness")
        {
            if (value is not (>= 0 and <= 100)) return "Brightness must be between 0 and 100.";
            service = value == 0 ? "turn_off" : "turn_on";
            if (value > 0) data["brightness_pct"] = Math.Round(value.Value);
        }
        else if (action == "temperature")
        {
            if (value is not (>= 5 and <= 35)) return "Choose a temperature between 5 and 35 degrees.";
            service = "set_temperature";
            data["temperature"] = value.Value;
        }
        try
        {
            using var client = await ClientAsync(ct);
            using var response = await client.PostAsync($"{Url}/api/services/{domain}/{service}",
                new StringContent(data.ToJsonString(), System.Text.Encoding.UTF8, "application/json"), ct);
            return response.IsSuccessStatusCode ? null : $"Home Assistant answered {(int)response.StatusCode}.";
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return $"Couldn't reach Home Assistant ({ex.Message}).";
        }
    }

    /// <summary>
    /// "Turn off the kitchen lights", "switch the fan on", "lights off in the lounge": a device found by name. Returns
    /// null when the words aren't a smart home command or no device matches (then the AI agent gets them).
    /// </summary>
    public async Task<(string Reply, string Change)?> CommandAsync(string text, CancellationToken ct)
    {
        if (!Connected) return null;
        var said = text.Trim().ToLowerInvariant().TrimEnd('.', '!', '?');
        said = WakePattern().Replace(said, "");
        string? onOff = null, target = null;
        if (OnOffFirst().Match(said) is { Success: true } a) { onOff = a.Groups["on"].Value; target = a.Groups["what"].Value; }
        else if (OnOffLast().Match(said) is { Success: true } b) { onOff = b.Groups["on"].Value; target = b.Groups["what"].Value; }
        if (onOff is null || target is null) return null;
        target = ArticlePattern().Replace(target, "").Trim();
        var (devices, error) = await DevicesAsync(ct);
        if (error is not null) return null;
        var switchable = devices.Where(d => d.Actions.Contains("turn_on")).ToList();
        var match = Best(switchable, target);
        if (match is null) return null;
        var problem = await ActAsync(match.EntityId, onOff == "on" ? "turn_on" : "turn_off", null, ct);
        return problem is null ? ($"OK, {match.Name} is {onOff}.", $"{match.Name} turned {onOff}") : ($"I couldn't do that: {problem}", "");
    }

    private static Device? Best(IReadOnlyList<Device> devices, string target)
    {
        static string Norm(string s) => Regex.Replace(s.ToLowerInvariant(), @"\b(lights|lamps)\b", "light").Replace("'s", "").Trim();
        var t = Norm(target);
        return devices.FirstOrDefault(d => Norm(d.Name) == t)
            ?? devices.FirstOrDefault(d => Norm(d.Name).Contains(t) || t.Contains(Norm(d.Name)))
            ?? devices.FirstOrDefault(d => t.Split(' ', StringSplitOptions.RemoveEmptyEntries).All(w => Norm(d.Name).Contains(w)));
    }

    private static Device? ToDevice(JsonObject s, HashSet<string> favourites)
    {
        var id = s["entity_id"]?.GetValue<string>();
        if (!ValidEntity(id)) return null;
        var domain = id![..id!.IndexOf('.')];
        if (!DomainActions.TryGetValue(domain, out var actions)) return null;
        var attributes = s["attributes"] as JsonObject;
        var state = s["state"]?.GetValue<string>() ?? "unknown";
        if (attributes?["hidden"]?.GetValue<bool>() == true) return null;
        double? Number(string key) => attributes?[key] is JsonValue v && v.TryGetValue<double>(out var n) ? n : null;
        var name = attributes?["friendly_name"]?.GetValue<string>() ?? id;
        var brightness = Number("brightness") is { } b ? Math.Round(b / 255 * 100) : (double?)null;
        double? temperature = domain == "climate" ? Number("current_temperature")
            : domain == "sensor" && double.TryParse(state, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var t) ? t : null;
        var unit = attributes?["unit_of_measurement"]?.GetValue<string>();
        if (domain == "sensor" && temperature is null && state is "unknown" or "unavailable") return null;
        return new Device(id, domain, name, state, brightness, temperature, Number("temperature") is { } target && domain == "climate" ? target : null,
            unit, favourites.Contains(id), actions);
    }

    private static int DomainOrder(string domain) => Array.IndexOf(
        ["light", "switch", "climate", "cover", "fan", "scene", "script", "media_player", "lock", "input_boolean", "button", "binary_sensor", "sensor"], domain);

    private async Task<HttpClient> ClientAsync(CancellationToken ct) => Client(await TokenAsync(ct));

    private HttpClient Client(string? token)
    {
        var client = http.CreateClient(HttpClientName);
        if (!string.IsNullOrEmpty(token)) client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    [GeneratedRegex(@"^[a-z_]+\.[a-z0-9_]+$")]
    private static partial Regex EntityPattern();

    [GeneratedRegex(@"^(?:(?:hey|hi|ok|okay|oi|oy|yo)[,!]?\s+)?(?:grev\s*mind|grev)[,!]?\s*|^please\s+|^can you\s+")]
    private static partial Regex WakePattern();

    [GeneratedRegex(@"^(?:turn|switch|put)\s+(?<on>on|off)\s+(?<what>.+)$")]
    private static partial Regex OnOffFirst();

    [GeneratedRegex(@"^(?:turn|switch|put)\s+(?<what>.+?)\s+(?<on>on|off)$")]
    private static partial Regex OnOffLast();

    [GeneratedRegex(@"^(?:the|my|our|all the|all)\s+")]
    private static partial Regex ArticlePattern();
}
