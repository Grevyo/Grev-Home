using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using GrevOS.Agent.Store;

namespace GrevOS.Agent.Calendar;

/// <summary>An event to save in someone's online calendar. Times: UTC instants, or whole days (end is the day after).</summary>
/// <param name="Notes">Only for new events: a change leaves the notes as they are.</param>
public sealed record RemoteEvent(string Title, bool AllDay, DateTime Start, DateTime End, string? Location, string? Repeat, string? Notes = null);

/// <summary>One calendar in an account: how the account knows it, its name, and whether its events can be changed.</summary>
public sealed record RemoteCalendar(string Remote, string Name, bool CanEdit, string? Colour = null);

/// <param name="State">none, waiting, done or failed.</param>
/// <param name="Code">Outlook: the code to type at <paramref name="Url"/> on a phone.</param>
public sealed record SignInStatus(string State, string? Message = null, string? Code = null, string? Url = null);

/// <summary>A problem to show the family as it is.</summary>
public sealed class CalendarAccountException(string message) : Exception(message);

/// <summary>A calendar source's place in its account.</summary>
public sealed record AccountCalendar(string AccountId, string Remote, bool CanEdit);

/// <summary>A signed-in account. The secret is an app-specific password (iCloud) or a refresh token.</summary>
public sealed record CalendarAccount(string Id, string Kind, string User, string Secret);

/// <summary>
/// Calendars that can be changed from the screen. iCloud uses CalDAV with an app-specific password (ICloudCalendar);
/// Google and Outlook use their own APIs after signing in. Each account's calendars are kept as calendar sources next
/// to the read-only links: they are downloaded the same way, and changes go straight to the account.
/// </summary>
public sealed class CalendarAccountService
{
    private const string ICloud = "icloud", Google = "google", Outlook = "outlook";
    private const string GoogleApi = "https://www.googleapis.com/calendar/v3/";
    private const string GoogleToken = "https://oauth2.googleapis.com/token";
    private const string GraphApi = "https://graph.microsoft.com/v1.0/me/";
    private const string OutlookLogin = "https://login.microsoftonline.com/common/oauth2/v2.0/";
    private const string OutlookScope = "offline_access Calendars.ReadWrite";
    private const string RunOut = "The calendar's sign-in has run out. Connect it again in Settings → Calendars.";

    private sealed record Clients(string? GoogleClientId = null, string? GoogleClientSecret = null, string? OutlookClientId = null);
    private sealed record GoogleSignIn(string State, string Verifier, string? MemberId);

    private readonly AgentOptions _options;
    private readonly CalendarService _calendar;
    private readonly AppSessionService _apps;
    private readonly IHttpClientFactory _http;
    private readonly ILogger<CalendarAccountService> _log;
    private readonly ConcurrentDictionary<string, (string Token, DateTime Expires)> _tokens = [];
    private GoogleSignIn? _google;
    private CancellationTokenSource? _outlook;

    public CalendarAccountService(AgentOptions options, CalendarService calendar, AppSessionService apps, IHttpClientFactory http, ILogger<CalendarAccountService> log)
    {
        (_options, _calendar, _apps, _http, _log) = (options, calendar, apps, http, log);
        calendar.DownloadAccount = DownloadAsync;
    }

    public SignInStatus Status { get; private set; } = new("none");

    /// <summary>Which kinds of account this version of Grevbian can sign in to.</summary>
    public object Available()
    {
        var clients = ReadClients();
        return new { icloud = true, google = !string.IsNullOrEmpty(clients.GoogleClientId), outlook = !string.IsNullOrEmpty(clients.OutlookClientId) };
    }

    // ---- signing in -------------------------------------------------------------------------------

    public Task<int> AddICloudAsync(string user, string password, string? memberId, CancellationToken ct) =>
        AddCalendarsAsync(new CalendarAccount(NewId(), ICloud, user, password), memberId, ct);

    /// <summary>Opens Google's sign-in page in Firefox on the screen. It comes back to <see cref="FinishGoogleAsync"/>.</summary>
    public void StartGoogle(string? memberId)
    {
        var client = ReadClients().GoogleClientId;
        if (string.IsNullOrEmpty(client)) throw new CalendarAccountException("Google sign-in isn't set up in this version of Grevbian.");
        var signIn = new GoogleSignIn(RandomText(), RandomText(), memberId);
        var url = "https://accounts.google.com/o/oauth2/v2/auth?" + string.Join("&", new (string Key, string Value)[]
        {
            ("client_id", client), ("redirect_uri", GoogleRedirect), ("response_type", "code"), ("scope", "https://www.googleapis.com/auth/calendar"),
            ("access_type", "offline"), ("prompt", "consent select_account"), ("state", signIn.State),
            ("code_challenge", Base64Url(SHA256.HashData(Encoding.ASCII.GetBytes(signIn.Verifier)))), ("code_challenge_method", "S256"),
        }.Select(f => $"{f.Key}={Uri.EscapeDataString(f.Value)}"));
        if (_apps.OpenSignIn(url) is { } error) throw new CalendarAccountException(error);
        _google = signIn;
        Status = new SignInStatus("waiting");
    }

    /// <summary>Google sent the browser back with a code. Returns what to show in it.</summary>
    public async Task<string> FinishGoogleAsync(string? state, string? code, CancellationToken ct)
    {
        if (_google is not { } signIn || state is null || !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(state), Encoding.UTF8.GetBytes(signIn.State)))
            return "This sign-in has expired. Go back to Grev Home and start again.";
        _google = null;
        try
        {
            if (string.IsNullOrEmpty(code)) throw new CalendarAccountException("Google wasn't given permission to share your calendar.");
            var clients = ReadClients();
            var answer = await TokenAsync(GoogleToken, ct, ("grant_type", "authorization_code"), ("code", code), ("client_id", clients.GoogleClientId ?? ""),
                ("client_secret", clients.GoogleClientSecret ?? ""), ("code_verifier", signIn.Verifier), ("redirect_uri", GoogleRedirect));
            await FinishAsync(Google, answer, signIn.MemberId, ct);
        }
        catch (Exception ex) { Fail(ex); }
        _apps.Close("sign-in"); // back to Grev Home, which says how it went
        return Status.Message ?? "Done.";
    }

    /// <summary>Asks Microsoft for a code to type on a phone, then waits in the background until it has been.</summary>
    public async Task<SignInStatus> StartOutlookAsync(string? memberId, CancellationToken ct)
    {
        var client = ReadClients().OutlookClientId;
        if (string.IsNullOrEmpty(client)) throw new CalendarAccountException("Outlook sign-in isn't set up in this version of Grevbian.");
        var start = await TokenAsync(OutlookLogin + "devicecode", ct, ("client_id", client), ("scope", OutlookScope));
        _outlook?.Cancel();
        _outlook = new CancellationTokenSource(TimeSpan.FromSeconds(Number(start, "expires_in", 900)));
        Status = new SignInStatus("waiting", null, Text(start, "user_code"), Text(start, "verification_uri"));
        _ = WaitForOutlookAsync(client, Text(start, "device_code") ?? "", TimeSpan.FromSeconds(Math.Max(1, Number(start, "interval", 5))), memberId, _outlook);
        return Status;
    }

    private async Task WaitForOutlookAsync(string client, string code, TimeSpan interval, string? memberId, CancellationTokenSource waiting)
    {
        try
        {
            while (true)
            {
                await Task.Delay(interval, waiting.Token);
                JsonElement answer;
                try
                {
                    answer = await TokenAsync(OutlookLogin + "token", waiting.Token, ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"), ("client_id", client), ("device_code", code));
                }
                catch (CalendarAccountException ex) when (ex.Message is "authorization_pending" or "slow_down")
                {
                    if (ex.Message == "slow_down") interval += TimeSpan.FromSeconds(5);
                    continue;
                }
                await FinishAsync(Outlook, answer, memberId, waiting.Token);
                return;
            }
        }
        catch (OperationCanceledException) { if (_outlook == waiting) Status = new SignInStatus("failed", "The code ran out. Start again."); }
        catch (Exception ex) { Fail(ex); }
    }

    private async Task FinishAsync(string kind, JsonElement answer, string? memberId, CancellationToken ct)
    {
        var refresh = Text(answer, "refresh_token") ?? throw new CalendarAccountException("The sign-in worked, but it can't be remembered. Try again.");
        var account = new CalendarAccount(NewId(), kind, "", refresh);
        Remember(account.Id, answer);
        var added = await AddCalendarsAsync(account, memberId, ct);
        Status = new SignInStatus("done", $"Connected: {added} calendar{(added == 1 ? "" : "s")}.");
    }

    private void Fail(Exception ex)
    {
        _log.LogInformation("Calendar sign-in failed: {Message}", ex.Message);
        Status = new SignInStatus("failed", Explain(ex));
    }

    /// <summary>What to tell the family. (Sign-in errors can be just a short name, like invalid_client.)</summary>
    public static string Explain(Exception ex) => ex switch
    {
        CalendarAccountException when ex.Message.Contains(' ') => ex.Message,
        CalendarAccountException => "Signing in didn't work. Try again.",
        _ => "Couldn't reach the calendar. Check the internet and try again.",
    };

    /// <summary>Saves the account and adds its calendars. Calendars connected before stay, and use the new sign-in.</summary>
    private async Task<int> AddCalendarsAsync(CalendarAccount account, string? memberId, CancellationToken ct)
    {
        List<RemoteCalendar> calendars = account.Kind switch
        {
            ICloud => await Cloud(account).CalendarsAsync(ct),
            Google => Items(await SendAsync(account, HttpMethod.Get, GoogleApi + "users/me/calendarList?maxResults=250", null, ct), "items")
                .Select(c => new RemoteCalendar(Text(c, "id") ?? "", Text(c, "summaryOverride") ?? Text(c, "summary") ?? "Google", Text(c, "accessRole") is "owner" or "writer", Text(c, "backgroundColor"))).ToList(),
            _ => Items(await SendAsync(account, HttpMethod.Get, GraphApi + "calendars?$top=100", null, ct), "value")
                .Select(c => new RemoteCalendar(Text(c, "id") ?? "", Text(c, "name") ?? "Outlook", IsTrue(c, "canEdit"), Text(c, "hexColor"))).ToList(),
        };
        if (calendars.Count == 0) throw new CalendarAccountException("No calendars were found in that account.");
        _calendar.SaveAccount(account);
        foreach (var calendar in calendars)
            await _calendar.SyncAsync(_calendar.AddAccountSource(calendar, account.Id, $"https://{account.Kind}.com/", memberId), ct);
        return calendars.Count;
    }

    // ---- the events -------------------------------------------------------------------------------

    /// <summary>An account's calendar as iCal text, from two months ago to a year ahead.</summary>
    private async Task<string> DownloadAsync(string accountId, string remote, CancellationToken ct)
    {
        var account = GetAccount(accountId);
        if (account.Kind == ICloud) return await Cloud(account).DownloadAsync(remote, ct);

        var google = account.Kind == Google;
        var from = DateTime.UtcNow.AddDays(-60).ToString("yyyy-MM-dd'T'00:00:00'Z'", CultureInfo.InvariantCulture);
        var to = DateTime.UtcNow.AddDays(400).ToString("yyyy-MM-dd'T'00:00:00'Z'", CultureInfo.InvariantCulture);
        var first = google
            ? $"{GoogleApi}calendars/{Uri.EscapeDataString(remote)}/events?singleEvents=true&maxResults=2500&timeMin={from}&timeMax={to}"
            : $"{GraphApi}calendars/{Uri.EscapeDataString(remote)}/calendarView?$top=500&$select=id,subject,start,end,isAllDay,isCancelled,location,bodyPreview,showAs,categories,organizer,attendees,onlineMeeting,isReminderOn,reminderMinutesBeforeStart&startDateTime={from}&endDateTime={to}";
        var ics = new StringBuilder("BEGIN:VCALENDAR\n");
        var url = first;
        for (var page = 0; url is not null && page < 20; page++)
        {
            var answer = await SendAsync(account, HttpMethod.Get, url, null, ct);
            foreach (var e in Items(answer, google ? "items" : "value")) Append(ics, e, google);
            url = google
                ? Text(answer, "nextPageToken") is { } next ? $"{first}&pageToken={Uri.EscapeDataString(next)}" : null
                : Text(answer, "@odata.nextLink") is { } link && link.StartsWith("https://graph.microsoft.com/", StringComparison.Ordinal) ? link : null;
        }
        return ics.Append("END:VCALENDAR\n").ToString();
    }

    private static void Append(StringBuilder ics, JsonElement e, bool google)
    {
        if (Text(e, "id") is not { } id || !e.TryGetProperty("start", out var start) || !e.TryGetProperty("end", out var end)) return;
        if (Text(e, "status") == "cancelled" || IsTrue(e, "isCancelled")) return;
        var allDay = Text(start, "date") is not null || IsTrue(e, "isAllDay");
        string? When(JsonElement t)
        {
            if (!DateTimeOffset.TryParse(Text(t, "date") ?? Text(t, "dateTime"), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at)) return null;
            // Outlook can give a whole day's midnight in UTC, which is 23:00 the day before in summer: its midday is always on the right day.
            return allDay
                ? ";VALUE=DATE:" + at.UtcDateTime.AddHours(12).ToString("yyyyMMdd", CultureInfo.InvariantCulture)
                : ":" + at.UtcDateTime.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
        }
        if (When(start) is not { } s || When(end) is not { } f) return;
        var place = google ? Text(e, "location") : e.TryGetProperty("location", out var l) ? Text(l, "displayName") : null;
        ics.Append("BEGIN:VEVENT\nUID:").Append(id).Append("\nDTSTART").Append(s).Append("\nDTEND").Append(f)
            .Append("\nSUMMARY:").Append(Ics.Escape(Text(e, google ? "summary" : "subject") ?? ""));
        if (!string.IsNullOrEmpty(place)) ics.Append("\nLOCATION:").Append(Ics.Escape(place));
        if (Text(e, google ? "description" : "bodyPreview") is { Length: > 0 } notes) ics.Append("\nDESCRIPTION:").Append(Ics.Escape(notes));
        AppendDetails(ics, e, google);
        ics.Append("\nEND:VEVENT\n");
    }

    /// <summary>Google's colours for events, by the number it gives them.</summary>
    private static readonly string[] GoogleColours = ["#7986cb", "#33b679", "#8e24aa", "#e67c73", "#f6bf26", "#f4511e", "#039be5", "#616161", "#3f51b5", "#0b8043", "#d50000"];

    private static void AppendDetails(StringBuilder ics, JsonElement e, bool google)
    {
        static string Plain(string? text) => (text ?? "").ReplaceLineEndings(" ").Replace("\"", "");
        static JsonElement Part(JsonElement from, string name) => from.ValueKind == JsonValueKind.Object && from.TryGetProperty(name, out var part) ? part : default;
        void Person(string kind, JsonElement person, string? answer)
        {
            var who = google ? person : Part(person, "emailAddress");
            var (name, email) = (Plain(Text(who, google ? "displayName" : "name")), Plain(Text(who, google ? "email" : "address")));
            if (name.Length + email.Length == 0) return;
            var status = answer switch { "accepted" or "organizer" => "ACCEPTED", "declined" => "DECLINED", "tentative" or "tentativelyAccepted" => "TENTATIVE", _ => "NEEDS-ACTION" };
            ics.Append('\n').Append(kind).Append(";CN=\"").Append(name.Length > 0 ? name : email).Append("\";PARTSTAT=").Append(status).Append(":mailto:").Append(email);
        }

        if (Part(e, "organizer") is { ValueKind: JsonValueKind.Object } organiser) Person("ORGANIZER", organiser, null);
        foreach (var guest in Items(e, "attendees")) Person("ATTENDEE", guest, google ? Text(guest, "responseStatus") : Text(Part(guest, "status"), "response"));
        if ((google ? Text(e, "hangoutLink") : Text(Part(e, "onlineMeeting"), "joinUrl")) is { Length: > 0 } link) ics.Append("\nURL:").Append(Plain(link));
        if (Text(e, google ? "status" : "showAs") == "tentative") ics.Append("\nSTATUS:TENTATIVE");
        if (google && int.TryParse(Text(e, "colorId"), out var colour) && colour >= 1 && colour <= GoogleColours.Length) ics.Append("\nCOLOR:").Append(GoogleColours[colour - 1]);
        var categories = Items(e, "categories").Where(c => c.ValueKind == JsonValueKind.String).Select(c => Ics.Escape(c.GetString()!)).ToList();
        if (categories.Count > 0) ics.Append("\nCATEGORIES:").AppendJoin(',', categories);
        var alerts = google ? Items(Part(e, "reminders"), "overrides").Select(r => Number(r, "minutes", -1))
            : IsTrue(e, "isReminderOn") ? [Number(e, "reminderMinutesBeforeStart", -1)] : [];
        foreach (var minutes in alerts.Where(m => m >= 0)) ics.Append("\nBEGIN:VALARM\nTRIGGER:-PT").Append(minutes).Append("M\nEND:VALARM");
    }

    public async Task CreateAsync(string sourceId, RemoteEvent ev, CancellationToken ct)
    {
        var (account, remote) = Editable(sourceId);
        if (account.Kind == ICloud) await Cloud(account).CreateAsync(remote, ev, ct);
        else if (account.Kind == Google) await SendAsync(account, HttpMethod.Post, $"{GoogleApi}calendars/{Uri.EscapeDataString(remote)}/events", GoogleBody(ev), ct);
        else await SendAsync(account, HttpMethod.Post, $"{GraphApi}calendars/{Uri.EscapeDataString(remote)}/events", OutlookBody(ev), ct);
        await _calendar.SyncAsync(sourceId, ct);
    }

    /// <summary>Changes one event (or one time a repeating one happens).</summary>
    public async Task UpdateAsync(string sourceId, string uid, RemoteEvent ev, CancellationToken ct)
    {
        var (account, remote) = Editable(sourceId);
        ev = ev with { Repeat = null, Notes = null };
        if (account.Kind == ICloud) await Cloud(account).UpdateAsync(remote, uid, ev, ct);
        else await SendAsync(account, HttpMethod.Patch, EventUrl(account, remote, uid), account.Kind == Google ? GoogleBody(ev) : OutlookBody(ev), ct);
        await _calendar.SyncAsync(sourceId, ct);
    }

    public async Task DeleteAsync(string sourceId, string uid, CancellationToken ct)
    {
        var (account, remote) = Editable(sourceId);
        if (account.Kind == ICloud) await Cloud(account).DeleteAsync(remote, uid, ct);
        else await SendAsync(account, HttpMethod.Delete, EventUrl(account, remote, uid), null, ct);
        await _calendar.SyncAsync(sourceId, ct);
    }

    private static string EventUrl(CalendarAccount account, string remote, string uid) => account.Kind == Google
        ? $"{GoogleApi}calendars/{Uri.EscapeDataString(remote)}/events/{Uri.EscapeDataString(uid)}"
        : $"{GraphApi}events/{Uri.EscapeDataString(uid)}";

    private (CalendarAccount Account, string Remote) Editable(string sourceId) => _calendar.AccountSource(sourceId) switch
    {
        null => throw new CalendarAccountException("That calendar can't be changed from here."),
        { CanEdit: false } => throw new CalendarAccountException("That calendar is read-only."),
        { } source => (GetAccount(source.AccountId), source.Remote),
    };

    private static DateTime Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), TimeZoneInfo.Local);

    /// <summary>The household's wall clock, so repeats stay at the same time across summer time.</summary>
    private static string Wall(DateTime utc) => Local(utc).ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture);

    private static string Zone => TimeZoneInfo.Local.HasIanaId ? TimeZoneInfo.Local.Id
        : TimeZoneInfo.TryConvertWindowsIdToIanaId(TimeZoneInfo.Local.Id, out var id) ? id : "Etc/UTC";

    private static string Day(DateTime t) => t.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static JsonObject GoogleBody(RemoteEvent ev)
    {
        // Both kinds of time are named, so changing between all day and a time clears the other.
        JsonObject When(DateTime t) => ev.AllDay
            ? new JsonObject { ["date"] = Day(t), ["dateTime"] = null, ["timeZone"] = null }
            : new JsonObject { ["date"] = null, ["dateTime"] = Wall(t), ["timeZone"] = Zone };
        var body = new JsonObject { ["summary"] = ev.Title, ["location"] = ev.Location ?? "", ["start"] = When(ev.Start), ["end"] = When(ev.End) };
        if (ev.Notes is not null) body["description"] = ev.Notes;
        if (ev.Repeat is not null) body["recurrence"] = new JsonArray($"RRULE:FREQ={ev.Repeat.ToUpperInvariant()}");
        return body;
    }

    private static JsonObject OutlookBody(RemoteEvent ev)
    {
        JsonObject When(DateTime t) => new() { ["dateTime"] = ev.AllDay ? Day(t) + "T00:00:00" : Wall(t), ["timeZone"] = Zone };
        var body = new JsonObject
        {
            ["subject"] = ev.Title, ["isAllDay"] = ev.AllDay, ["start"] = When(ev.Start), ["end"] = When(ev.End),
            ["location"] = new JsonObject { ["displayName"] = ev.Location ?? "" },
        };
        if (ev.Notes is not null) body["body"] = new JsonObject { ["contentType"] = "text", ["content"] = ev.Notes };
        if (ev.Repeat is null) return body;
        var day = ev.AllDay ? ev.Start : Local(ev.Start);
        var pattern = new JsonObject { ["interval"] = 1, ["type"] = ev.Repeat switch { "monthly" => "absoluteMonthly", "yearly" => "absoluteYearly", var r => r } };
        if (ev.Repeat == "weekly") pattern["daysOfWeek"] = new JsonArray(day.DayOfWeek.ToString().ToLowerInvariant());
        if (ev.Repeat is "monthly" or "yearly") pattern["dayOfMonth"] = day.Day;
        if (ev.Repeat == "yearly") pattern["month"] = day.Month;
        body["recurrence"] = new JsonObject { ["pattern"] = pattern, ["range"] = new JsonObject { ["type"] = "noEnd", ["startDate"] = Day(day) } };
        return body;
    }

    // ---- talking to Google and Microsoft ----------------------------------------------------------

    private async Task<JsonElement> SendAsync(CalendarAccount account, HttpMethod method, string url, JsonObject? body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await AccessTokenAsync(account, ct));
        if (account.Kind == Outlook) request.Headers.TryAddWithoutValidation("Prefer", "outlook.timezone=\"UTC\"");
        if (body is not null) request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        using var response = await _http.CreateClient(CalendarService.HttpClientName).SendAsync(request, ct);
        Check(response.StatusCode);
        var text = await response.Content.ReadAsStringAsync(ct);
        return text.Length == 0 ? default : JsonDocument.Parse(text).RootElement;
    }

    public static void Check(HttpStatusCode status)
    {
        if ((int)status is >= 200 and < 300) return;
        throw new CalendarAccountException(status switch
        {
            HttpStatusCode.Unauthorized => RunOut,
            HttpStatusCode.Forbidden => "That calendar doesn't allow this change.",
            HttpStatusCode.NotFound or HttpStatusCode.Gone => "That isn't in the calendar any more.",
            HttpStatusCode.PreconditionFailed => "That event was just changed somewhere else. Try again.",
            _ => $"The calendar answered {(int)status}. Try again later.",
        });
    }

    private async Task<string> AccessTokenAsync(CalendarAccount account, CancellationToken ct)
    {
        if (_tokens.TryGetValue(account.Id, out var known) && known.Expires > DateTime.UtcNow) return known.Token;
        var clients = ReadClients();
        JsonElement answer;
        try
        {
            answer = account.Kind == Google
                ? await TokenAsync(GoogleToken, ct, ("grant_type", "refresh_token"), ("refresh_token", account.Secret),
                    ("client_id", clients.GoogleClientId ?? ""), ("client_secret", clients.GoogleClientSecret ?? ""))
                : await TokenAsync(OutlookLogin + "token", ct, ("grant_type", "refresh_token"), ("refresh_token", account.Secret),
                    ("client_id", clients.OutlookClientId ?? ""), ("scope", OutlookScope));
        }
        catch (CalendarAccountException) { throw new CalendarAccountException(RunOut); }
        if (Text(answer, "refresh_token") is { } renewed && renewed != account.Secret) _calendar.SaveAccount(account with { Secret = renewed });
        return Remember(account.Id, answer);
    }

    private string Remember(string accountId, JsonElement answer)
    {
        var token = Text(answer, "access_token") ?? throw new CalendarAccountException("The sign-in gave an answer this screen doesn't understand.");
        _tokens[accountId] = (token, DateTime.UtcNow.AddSeconds(Number(answer, "expires_in", 3600) - 60));
        return token;
    }

    /// <summary>Posts to a sign-in address. An error's short name (authorization_pending…) is the exception's message.</summary>
    private async Task<JsonElement> TokenAsync(string url, CancellationToken ct, params (string Key, string Value)[] fields)
    {
        using var content = new FormUrlEncodedContent(fields.Select(f => KeyValuePair.Create(f.Key, f.Value)));
        using var response = await _http.CreateClient(CalendarService.HttpClientName).PostAsync(url, content, ct);
        JsonElement answer = default;
        try { answer = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct)).RootElement; } catch (JsonException) { }
        return response.IsSuccessStatusCode && answer.ValueKind == JsonValueKind.Object ? answer : throw new CalendarAccountException(Text(answer, "error") ?? "error");
    }

    private string GoogleRedirect => $"http://127.0.0.1:{_options.Port}/oauth/google";

    /// <summary>The apps registered with Google and Microsoft, put into the package when it is built.</summary>
    private Clients ReadClients()
    {
        try
        {
            var path = _options.SystemPath("/usr/share/grevos/oauth.json");
            return File.Exists(path) ? JsonSerializer.Deserialize<Clients>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web)) ?? new Clients() : new Clients();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return new Clients(); }
    }

    private ICloudCalendar Cloud(CalendarAccount account) => new(account, _http.CreateClient(CalendarService.HttpClientName));
    private CalendarAccount GetAccount(string id) => _calendar.GetAccount(id) ?? throw new CalendarAccountException(RunOut);

    private static string? Text(JsonElement e, string name) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    private static bool IsTrue(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;
    private static int Number(JsonElement e, string name, int otherwise) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) ? n : otherwise;
    private static IEnumerable<JsonElement> Items(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Array ? v.EnumerateArray().ToList() : [];
    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static string RandomText() => Base64Url(RandomNumberGenerator.GetBytes(48));
    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
}
