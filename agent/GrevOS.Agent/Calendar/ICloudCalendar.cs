using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Xml.Linq;

namespace GrevOS.Agent.Calendar;

/// <summary>An iCloud account's calendars, over CalDAV, with an app-specific password.</summary>
public sealed class ICloudCalendar(CalendarAccount account, HttpClient http)
{
    private static readonly XNamespace Dav = "DAV:", Cal = "urn:ietf:params:xml:ns:caldav", Apple = "http://apple.com/ns/ical/";
    private const string Odd = "iCloud sent an answer this screen doesn't understand.";

    private sealed record Found(Uri Address, string ETag, string Ics);

    public async Task<List<RemoteCalendar>> CalendarsAsync(CancellationToken ct)
    {
        var root = new Uri("https://caldav.icloud.com/");
        var person = Address(await PropFindAsync(root, 0, "<d:current-user-principal/>", ct), Dav + "current-user-principal", root);
        var home = Address(await PropFindAsync(person, 0, "<c:calendar-home-set/>", ct), Cal + "calendar-home-set", person);
        var list = await PropFindAsync(home, 1, "<d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><d:current-user-privilege-set/><a:calendar-color xmlns:a=\"http://apple.com/ns/ical/\"/>", ct);
        var calendars = new List<RemoteCalendar>();
        foreach (var r in list.Descendants(Dav + "response"))
        {
            if (!r.Descendants(Dav + "resourcetype").Elements(Cal + "calendar").Any() || r.Element(Dav + "href")?.Value is not { } href) continue;
            var parts = r.Descendants(Cal + "comp").Select(c => (string?)c.Attribute("name")).ToList();
            if (parts.Count > 0 && !parts.Contains("VEVENT")) continue; // a reminders list
            var rights = r.Descendants(Dav + "privilege").Elements().Select(e => e.Name.LocalName).ToList();
            var name = r.Descendants(Dav + "displayname").FirstOrDefault()?.Value;
            calendars.Add(new RemoteCalendar(new Uri(home, href).ToString(), string.IsNullOrWhiteSpace(name) ? "iCloud" : name.Trim(),
                rights.Count == 0 || rights.Any(x => x is "write" or "write-content" or "all"), r.Descendants(Apple + "calendar-color").FirstOrDefault()?.Value));
        }
        return calendars;
    }

    public async Task<string> DownloadAsync(string calendar, CancellationToken ct) =>
        string.Join("\n", (await EventsAsync(calendar, ct)).Select(e => e.Ics).Prepend("BEGIN:VCALENDAR\nEND:VCALENDAR"));

    public Task CreateAsync(string calendar, RemoteEvent ev, CancellationToken ct)
    {
        // A repeat at a time needs its time zone's rules written into the event, or it moves with summer time.
        if (ev.Repeat is not null && !ev.AllDay) throw new CalendarAccountException("iCloud events that repeat at a time have to be made on your phone. All-day ones work here.");
        var uid = Guid.NewGuid().ToString().ToUpperInvariant();
        var rule = ev.Repeat is null ? "" : $"RRULE:FREQ={ev.Repeat.ToUpperInvariant()}\r\n";
        return PutAsync(new Uri(new Uri(calendar), uid + ".ics"),
            $"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Grevyo//Grev Home//EN\r\nBEGIN:VEVENT\r\nUID:{uid}\r\n{rule}{Fields(ev, 0)}END:VEVENT\r\nEND:VCALENDAR\r\n", null, ct);
    }

    public async Task UpdateAsync(string calendar, string uid, RemoteEvent ev, CancellationToken ct)
    {
        var found = await FindAsync(calendar, uid, ct);
        await PutAsync(found.Address, Change(found.Ics, ev), found.ETag, ct);
    }

    public async Task DeleteAsync(string calendar, string uid, CancellationToken ct)
    {
        var found = await FindAsync(calendar, uid, ct);
        using var request = Request(HttpMethod.Delete, found.Address);
        request.Headers.TryAddWithoutValidation("If-Match", found.ETag);
        await SendAsync(request, ct);
    }

    /// <summary>Changes one event in its iCal text, leaving what the screen doesn't know about (alarms, guests) alone.</summary>
    public static string Change(string ics, RemoteEvent ev)
    {
        string[] replaced = ["SUMMARY", "DTSTART", "DTEND", "DURATION", "LOCATION", "DTSTAMP", "SEQUENCE", "LAST-MODIFIED"];
        var output = new StringBuilder();
        var inside = new Stack<string>();
        var sequence = 0;
        var skipping = false;
        foreach (var line in ics.Replace("\r\n", "\n").TrimEnd('\n').Split('\n'))
        {
            if (line.StartsWith(' ') || line.StartsWith('\t')) // the rest of a long line
            {
                if (!skipping) output.Append(line).Append("\r\n");
                continue;
            }
            var name = line.Split(':', ';')[0].Trim().ToUpperInvariant();
            skipping = inside.TryPeek(out var part) && part == "VEVENT" && replaced.Contains(name);
            if (skipping)
            {
                if (name == "SEQUENCE" && int.TryParse(line[(line.IndexOf(':') + 1)..], out var n)) sequence = n;
                continue;
            }
            if (name == "BEGIN") inside.Push(line[6..].Trim().ToUpperInvariant());
            if (name == "END" && inside.TryPop(out var ended) && ended == "VEVENT") output.Append(Fields(ev, sequence + 1));
            output.Append(line).Append("\r\n");
        }
        return output.ToString();
    }

    private static string Fields(RemoteEvent ev, int sequence)
    {
        static string Utc(DateTime t) => t.ToString("yyyyMMdd'T'HHmmss'Z'", CultureInfo.InvariantCulture);
        string When(DateTime t) => ev.AllDay ? ";VALUE=DATE:" + t.ToString("yyyyMMdd", CultureInfo.InvariantCulture) : ":" + Utc(t);
        var place = string.IsNullOrEmpty(ev.Location) ? "" : $"LOCATION:{Ics.Escape(ev.Location)}\r\n";
        var notes = string.IsNullOrEmpty(ev.Notes) ? "" : $"DESCRIPTION:{Ics.Escape(ev.Notes)}\r\n";
        return $"SUMMARY:{Ics.Escape(ev.Title)}\r\nDTSTART{When(ev.Start)}\r\nDTEND{When(ev.End)}\r\n{place}{notes}DTSTAMP:{Utc(DateTime.UtcNow)}\r\nSEQUENCE:{sequence}\r\n";
    }

    private async Task<Found> FindAsync(string calendar, string uid, CancellationToken ct)
    {
        foreach (var e in await EventsAsync(calendar, ct))
        {
            var items = Ics.Parse(e.Ics);
            if (items.Count == 0 || items[0].Uid != uid) continue;
            return items is [{ Repeats: false, RecurrenceId: null }] ? e : throw new CalendarAccountException("This event repeats. Change it on your phone.");
        }
        throw new CalendarAccountException("That event isn't in the calendar any more.");
    }

    private async Task<List<Found>> EventsAsync(string calendar, CancellationToken ct)
    {
        var address = new Uri(calendar);
        static string Day(int days) => DateTime.UtcNow.AddDays(days).ToString("yyyyMMdd'T000000Z'", CultureInfo.InvariantCulture);
        var answer = await DavAsync("REPORT", address, 1, $"""
            <c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>
            <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="{Day(-60)}" end="{Day(400)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>
            """, ct);
        return answer.Descendants(Dav + "response")
            .Where(r => r.Element(Dav + "href") is not null && r.Descendants(Cal + "calendar-data").Any())
            .Select(r => new Found(new Uri(address, r.Element(Dav + "href")!.Value), r.Descendants(Dav + "getetag").FirstOrDefault()?.Value ?? "*", r.Descendants(Cal + "calendar-data").First().Value))
            .ToList();
    }

    private static Uri Address(XDocument answer, XName property, Uri from) =>
        answer.Descendants(property).Elements(Dav + "href").FirstOrDefault()?.Value is { } href ? new Uri(from, href) : throw new CalendarAccountException(Odd);

    private Task<XDocument> PropFindAsync(Uri address, int depth, string properties, CancellationToken ct) =>
        DavAsync("PROPFIND", address, depth, $"""<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>{properties}</d:prop></d:propfind>""", ct);

    private async Task<XDocument> DavAsync(string method, Uri address, int depth, string body, CancellationToken ct)
    {
        using var request = Request(new HttpMethod(method), address);
        request.Headers.Add("Depth", depth.ToString(CultureInfo.InvariantCulture));
        request.Content = new StringContent(body, Encoding.UTF8, "application/xml");
        try { return XDocument.Parse(await SendAsync(request, ct)); }
        catch (System.Xml.XmlException) { throw new CalendarAccountException(Odd); }
    }

    private async Task PutAsync(Uri address, string ics, string? etag, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Put, address);
        request.Headers.TryAddWithoutValidation(etag is null ? "If-None-Match" : "If-Match", etag ?? "*");
        request.Content = new StringContent(ics, Encoding.UTF8, "text/calendar");
        await SendAsync(request, ct);
    }

    /// <summary>The password only ever goes to iCloud, whatever address an answer names.</summary>
    private HttpRequestMessage Request(HttpMethod method, Uri address)
    {
        if (address.Scheme != Uri.UriSchemeHttps || !address.Host.EndsWith(".icloud.com", StringComparison.OrdinalIgnoreCase)) throw new CalendarAccountException(Odd);
        var request = new HttpRequestMessage(method, address);
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{account.User}:{account.Secret}")));
        return request;
    }

    private async Task<string> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        using var response = await http.SendAsync(request, ct);
        if (response.StatusCode == HttpStatusCode.Unauthorized) throw new CalendarAccountException("iCloud didn't accept that Apple Account and app-specific password.");
        CalendarAccountService.Check(response.StatusCode);
        return await response.Content.ReadAsStringAsync(ct);
    }
}
