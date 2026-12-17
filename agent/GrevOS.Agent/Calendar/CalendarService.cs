using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Calendar;

/// <summary>An event as the Grev Home app sees it: one occurrence, times as UTC instants or whole days.</summary>
public sealed record CalendarEvent(
    string Id,
    string EventId,
    string Title,
    string Start,
    string End,
    bool AllDay,
    string? MemberId,
    string? Location,
    string? Notes,
    string? Repeat,
    string? SourceId,
    string? SourceName,
    bool Editable,
    bool Private = false,
    bool Shift = false,
    string? Colour = null,
    string? Url = null,
    string? Organiser = null,
    IReadOnlyList<EventGuest>? Guests = null,
    IReadOnlyList<string>? Categories = null,
    IReadOnlyList<int>? Alerts = null,
    bool Tentative = false,
    string? Kind = null,
    IReadOnlyList<string>? People = null,
    IReadOnlyList<Absence>? Absences = null)
{
    /// <summary>Nobody it's for is going.</summary>
    public bool Missed { get; init; }

    /// <summary>The member taking whoever it's for, when someone's said.</summary>
    public string? Taking { get; init; }
}

/// <summary>Someone who isn't at one day of an event, a shift or school.</summary>
/// <param name="MemberId">"guest:" and a name for someone who isn't on this screen. Empty for everyone.</param>
/// <param name="Why">sick, missed (didn't attend), cant (can't attend) or leave (annual leave, or a booked holiday from school).</param>
public sealed record Absence(string MemberId, string Why);

/// <summary>A calendar link (iCal / ICS address) from Google, Outlook, iCloud or anywhere else.</summary>
public sealed record CalendarSource(
    string Id,
    string Name,
    string Host,
    string? MemberId,
    DateTimeOffset? LastSync,
    string? LastError,
    int EventCount,
    bool Private = false,
    bool CanEdit = false,
    string? Colour = null,
    bool IsFile = false);

/// <summary>A family event made on the screen. Times: UTC instants, or whole days (end is the day after).</summary>
/// <param name="PrivateTo">The only member who sees it; null when it's shared.</param>
/// <param name="Shift">An extra shift at work, on top of the member's work pattern.</param>
public sealed record LocalEvent(
    string Id,
    string Title,
    bool AllDay,
    DateTime Start,
    DateTime End,
    string? MemberId,
    string? Location,
    string? Notes,
    string? Repeat,
    string? PrivateTo = null,
    bool Shift = false,
    string? Colour = null,
    EventDetails? Details = null);

/// <summary>Someone who isn't on this screen but comes to events, kept to choose again.</summary>
/// <param name="Group">One of CalendarService.PeopleGroups.</param>
public sealed record SavedPerson(string Name, string Colour, string Group);

/// <summary>The rest of a family event.</summary>
/// <param name="Kind">One of CalendarService.EventKinds; null for an ordinary event. Chores are on the chores page too.</param>
/// <param name="People">Everyone it's for, when that's more than one member (MemberId is then null).</param>
/// <param name="Guests">Names of people who aren't on this screen.</param>
/// <param name="Alerts">Minutes before it starts to remind everyone; -1 for never, null for the usual.</param>
/// <param name="Until">The last day it repeats (yyyy-MM-dd).</param>
/// <param name="Points">What a chore earns.</param>
public sealed record EventDetails(
    string? Kind = null,
    IReadOnlyList<string>? People = null,
    IReadOnlyList<string>? Guests = null,
    IReadOnlyList<int>? Alerts = null,
    string? Until = null,
    int? Points = null);

/// <summary>
/// The family calendar: events made on the screen (stored in SQLite) plus calendar links, which are
/// downloaded every 15 minutes and kept as .ics files so the calendar still shows without internet.
/// </summary>
public sealed class CalendarService : IDisposable
{
    public const string HttpClientName = "calendar";
    public const long MaxFeedBytes = 5 * 1024 * 1024;
    private static readonly string[] RepeatOptions = ["daily", "weekdays", "weekly", "fortnightly", "monthly", "yearly"];

    /// <summary>Whether events can repeat like that. "days:1,6" is every Monday and Saturday.</summary>
    public static bool CanRepeat(string repeat) => RepeatOptions.Contains(repeat) || RepeatDays(repeat) is { Count: > 0 };

    /// <summary>The days of the week something repeats on, 0 Sunday to 6 Saturday; null when it repeats in another way.</summary>
    public static List<int>? RepeatDays(string? repeat) => repeat == "weekdays" ? [1, 2, 3, 4, 5]
        : repeat?.StartsWith("days:", StringComparison.Ordinal) == true && repeat[5..].Split(',') is var days && days.All(d => d is [>= '0' and <= '6']) ? [.. days.Select(d => d[0] - '0').Distinct()]
        : null;

    public static readonly string[] EventKinds = ["appointment", "birthday", "party", "visitors", "out", "school", "sport", "trip", "chore"];

    private readonly string _connectionString;
    private readonly string _feedDirectory;
    private readonly Data.HomeStore _store;
    private readonly Family.SchoolService _school;
    private readonly IHttpClientFactory _http;
    private readonly ILogger<CalendarService> _log;
    private readonly Dictionary<string, (DateTime Written, List<CalendarItem> Items)> _feedCache = [];
    private readonly Lock _cacheLock = new();

    // The calendar is asked for again and again (reminders, the home tiles, the Dots) and building it means going through
    // every member's shifts and every feed's repeating events. So the answer is kept until anything in the database or a
    // feed changes: SQLite's data_version, read on a connection kept for it, moves whenever another connection writes.
    private readonly Dictionary<(DateTime, DateTime, string?), IReadOnlyList<CalendarEvent>> _events = [];
    private (long Data, string Feeds, string Zone) _eventsVersion;
    private SqliteConnection? _watch;

    public CalendarService(AgentOptions options, Data.HomeStore store, Family.SchoolService school, IHttpClientFactory http, ILogger<CalendarService> log)
    {
        _store = store;
        _school = school;
        _http = http;
        _log = log;
        Directory.CreateDirectory(options.DataDirectory);
        _feedDirectory = Path.Combine(options.DataDirectory, "calendars");
        Directory.CreateDirectory(_feedDirectory);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(options.DataDirectory, "grevos.db"),
            Pooling = true,
        }.ToString();
        Migrate();
    }

    /// <summary>Downloads a signed-in account's calendar as iCal text (set by CalendarAccountService).</summary>
    public Func<string, string, CancellationToken, Task<string>>? DownloadAccount { get; set; }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    private void Migrate()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS calendar_events (
                id        TEXT PRIMARY KEY,
                title     TEXT NOT NULL,
                all_day   INTEGER NOT NULL,
                start_at  TEXT NOT NULL,
                end_at    TEXT NOT NULL,
                member_id TEXT NULL,
                location  TEXT NULL,
                notes     TEXT NULL,
                repeat    TEXT NULL,
                created   TEXT NOT NULL,
                updated   TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS calendar_sources (
                id         TEXT PRIMARY KEY,
                name       TEXT NOT NULL,
                url        TEXT NOT NULL,
                member_id  TEXT NULL,
                created    TEXT NOT NULL,
                last_sync  TEXT NULL,
                last_error TEXT NULL
            );
            CREATE TABLE IF NOT EXISTS calendar_accounts (
                id     TEXT PRIMARY KEY,
                kind   TEXT NOT NULL,
                user   TEXT NOT NULL,
                secret TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS calendar_absences (
                event     TEXT NOT NULL,
                member_id TEXT NOT NULL,
                why       TEXT NOT NULL,
                PRIMARY KEY (event, member_id)
            );
            CREATE TABLE IF NOT EXISTS calendar_taking (event TEXT PRIMARY KEY, member_id TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS calendar_fine (event TEXT PRIMARY KEY, at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS calendar_deleted (id TEXT PRIMARY KEY, event TEXT NOT NULL, away TEXT NOT NULL, taking TEXT NOT NULL, at TEXT NOT NULL);
            """;
        command.ExecuteNonQuery();
        Data.HomeStore.AddColumn(connection, "calendar_events", "private_to", "TEXT NULL");
        Data.HomeStore.AddColumn(connection, "calendar_events", "shift", "INTEGER NOT NULL DEFAULT 0");
        Data.HomeStore.AddColumn(connection, "calendar_events", "colour", "TEXT NULL");
        Data.HomeStore.AddColumn(connection, "calendar_events", "details", "TEXT NULL");
        Data.HomeStore.AddColumn(connection, "calendar_sources", "private_to", "TEXT NULL");
        Data.HomeStore.AddColumn(connection, "calendar_sources", "colour", "TEXT NULL"); // NULL: not known yet. Empty: the person's colour.
        Data.HomeStore.AddColumn(connection, "calendar_sources", "account_id", "TEXT NULL");
        Data.HomeStore.AddColumn(connection, "calendar_sources", "remote", "TEXT NULL");
        Data.HomeStore.AddColumn(connection, "calendar_sources", "can_edit", "INTEGER NOT NULL DEFAULT 0");

        command.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE name = 'calendar_people'";
        if (Convert.ToInt64(command.ExecuteScalar(), CultureInfo.InvariantCulture) > 0) return;
        // The first time, it starts with everyone who is already a guest at a shared event, in the family's colour.
        command.CommandText = """
            CREATE TABLE calendar_people (
                name   TEXT PRIMARY KEY COLLATE NOCASE,
                colour TEXT NOT NULL,
                kind   TEXT NOT NULL
            );
            INSERT OR IGNORE INTO calendar_people(name, colour, kind)
            SELECT trim(guest.value), '#7B8BC4', 'other' FROM calendar_events, json_each(calendar_events.details, '$.Guests') AS guest
            WHERE private_to IS NULL AND guest.value IS NOT NULL;
            """;
        command.ExecuteNonQuery();
    }

    // ---- events on the screen -------------------------------------------------------------------

    /// <summary>Shared events, and with a viewer, that member's private ones too.</summary>
    public IReadOnlyList<LocalEvent> GetLocalEvents(string? viewer = null)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, title, all_day, start_at, end_at, member_id, location, notes, repeat, private_to, shift, colour, details FROM calendar_events
            WHERE private_to IS NULL OR private_to = $viewer
            """;
        command.Parameters.AddWithValue("$viewer", (object?)viewer ?? DBNull.Value);
        using var reader = command.ExecuteReader();
        var events = new List<LocalEvent>();
        while (reader.Read())
        {
            events.Add(new LocalEvent(
                reader.GetString(0), reader.GetString(1), reader.GetBoolean(2),
                ParseStored(reader.GetString(3)), ParseStored(reader.GetString(4)),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.IsDBNull(7) ? null : reader.GetString(7),
                reader.IsDBNull(8) ? null : reader.GetString(8),
                reader.IsDBNull(9) ? null : reader.GetString(9),
                reader.GetBoolean(10),
                reader.IsDBNull(11) ? null : reader.GetString(11),
                reader.IsDBNull(12) ? null : System.Text.Json.JsonSerializer.Deserialize<EventDetails>(reader.GetString(12))));
        }
        return events;
    }

    public LocalEvent? GetLocalEvent(string id, string? viewer = null) => GetLocalEvents(viewer).FirstOrDefault(e => e.Id == id);

    public LocalEvent SaveLocalEvent(LocalEvent ev)
    {
        var saved = ev with { Id = string.IsNullOrEmpty(ev.Id) ? NewId() : ev.Id };
        var now = DateTimeOffset.UtcNow.ToString("O");
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO calendar_events(id, title, all_day, start_at, end_at, member_id, location, notes, repeat, private_to, shift, colour, details, created, updated)
            VALUES($id, $title, $allDay, $start, $end, $member, $location, $notes, $repeat, $private, $shift, $colour, $details, $now, $now)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, all_day = excluded.all_day, start_at = excluded.start_at,
                end_at = excluded.end_at, member_id = excluded.member_id, location = excluded.location, notes = excluded.notes,
                repeat = excluded.repeat, private_to = excluded.private_to, shift = excluded.shift, colour = excluded.colour, details = excluded.details, updated = excluded.updated
            """;
        command.Parameters.AddWithValue("$shift", saved.Shift ? 1 : 0);
        command.Parameters.AddWithValue("$colour", (object?)saved.Colour ?? DBNull.Value);
        command.Parameters.AddWithValue("$details", saved.Details is null ? DBNull.Value : System.Text.Json.JsonSerializer.Serialize(saved.Details));
        command.Parameters.AddWithValue("$private", (object?)saved.PrivateTo ?? DBNull.Value);
        command.Parameters.AddWithValue("$id", saved.Id);
        command.Parameters.AddWithValue("$title", saved.Title);
        command.Parameters.AddWithValue("$allDay", saved.AllDay ? 1 : 0);
        command.Parameters.AddWithValue("$start", Store(saved.Start, saved.AllDay));
        command.Parameters.AddWithValue("$end", Store(saved.End, saved.AllDay));
        command.Parameters.AddWithValue("$member", (object?)saved.MemberId ?? DBNull.Value);
        command.Parameters.AddWithValue("$location", (object?)saved.Location ?? DBNull.Value);
        command.Parameters.AddWithValue("$notes", (object?)saved.Notes ?? DBNull.Value);
        command.Parameters.AddWithValue("$repeat", (object?)saved.Repeat ?? DBNull.Value);
        command.Parameters.AddWithValue("$now", now);
        command.ExecuteNonQuery();
        return saved;
    }

    /// <summary>Takes an event off the calendar. It's kept for a day, so deleting it by accident can be undone.</summary>
    public bool DeleteLocalEvent(string id)
    {
        if (GetLocalEvents().Concat(_store.GetMembers().SelectMany(m => GetLocalEvents(m.GrevId))).FirstOrDefault(e => e.Id == id) is not { } ev) return false;
        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            DELETE FROM calendar_deleted WHERE at < $old;
            INSERT OR REPLACE INTO calendar_deleted(id, event, away, taking, at) VALUES ($id, $event,
                (SELECT json_group_array(json_array(event, member_id, why)) FROM calendar_absences WHERE event LIKE 'local:' || $id || ':%'),
                (SELECT json_group_array(json_array(event, member_id)) FROM calendar_taking WHERE event = $id OR event LIKE 'local:' || $id || ':%'), $now);
            DELETE FROM calendar_absences WHERE event LIKE 'local:' || $id || ':%';
            DELETE FROM calendar_taking WHERE event = $id OR event LIKE 'local:' || $id || ':%';
            DELETE FROM calendar_events WHERE id = $id;
            """;
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$event", System.Text.Json.JsonSerializer.Serialize(ev));
        command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        command.Parameters.AddWithValue("$old", DateTimeOffset.UtcNow.AddDays(-1).ToString("O"));
        command.ExecuteNonQuery();
        transaction.Commit();
        return true;
    }

    /// <summary>An event deleted in the last day, if this viewer could see it.</summary>
    public LocalEvent? DeletedEvent(string id, string? viewer)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT event FROM calendar_deleted WHERE id = $id AND at >= $old";
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$old", DateTimeOffset.UtcNow.AddDays(-1).ToString("O"));
        return command.ExecuteScalar() is string json && System.Text.Json.JsonSerializer.Deserialize<LocalEvent>(json) is { } ev && (ev.PrivateTo is null || ev.PrivateTo == viewer) ? ev : null;
    }

    /// <summary>Puts back who wasn't going and who was taking them, once a deleted event is saved again.</summary>
    public void RestoreDetails(string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT OR REPLACE INTO calendar_absences(event, member_id, why)
                SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM calendar_deleted, json_each(away) WHERE calendar_deleted.id = $id;
            INSERT OR REPLACE INTO calendar_taking(event, member_id)
                SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM calendar_deleted, json_each(taking) WHERE calendar_deleted.id = $id;
            DELETE FROM calendar_deleted WHERE id = $id;
            """;
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    /// <summary>Who's taking them: to one day of an event (its Id), or every time (its EventId). Nobody clears it.</summary>
    public void SetTaking(string key, string? memberId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = memberId is null ? "DELETE FROM calendar_taking WHERE event = $key" : "INSERT OR REPLACE INTO calendar_taking(event, member_id) VALUES ($key, $who)";
        command.Parameters.AddWithValue("$key", key);
        command.Parameters.AddWithValue("$who", (object?)memberId ?? DBNull.Value);
        command.ExecuteNonQuery();
    }

    private Dictionary<string, string> Taking()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT event, member_id FROM calendar_taking";
        using var reader = command.ExecuteReader();
        var all = new Dictionary<string, string>();
        while (reader.Read()) all[reader.GetString(0)] = reader.GetString(1);
        return all;
    }

    /// <summary>A clash the family says is fine, so it isn't brought up again.</summary>
    public void SayFine(string eventId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM calendar_fine WHERE at < $old; INSERT OR REPLACE INTO calendar_fine(event, at) VALUES ($id, $now)";
        command.Parameters.AddWithValue("$id", eventId);
        command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        command.Parameters.AddWithValue("$old", DateTimeOffset.UtcNow.AddDays(-400).ToString("O"));
        command.ExecuteNonQuery();
    }

    public HashSet<string> SaidFine()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT event FROM calendar_fine";
        using var reader = command.ExecuteReader();
        var all = new HashSet<string>();
        while (reader.Read()) all.Add(reader.GetString(0));
        return all;
    }

    public static readonly string[] PeopleGroups = ["family", "friends", "work", "school", "other"];

    public IReadOnlyList<SavedPerson> GetPeople()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT name, colour, kind FROM calendar_people ORDER BY name";
        using var reader = command.ExecuteReader();
        var people = new List<SavedPerson>();
        while (reader.Read()) people.Add(new SavedPerson(reader.GetString(0), reader.GetString(1), reader.GetString(2)));
        return people;
    }

    /// <summary>Adds someone, or changes the person called <paramref name="was"/>, whose events get the new name too. False when someone else has that name.</summary>
    public bool SavePerson(SavedPerson person, string? was)
    {
        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = was is null
            ? "INSERT OR IGNORE INTO calendar_people(name, colour, kind) VALUES($name, $colour, $kind)"
            : "UPDATE OR IGNORE calendar_people SET name = $name, colour = $colour, kind = $kind WHERE name = $was";
        command.Parameters.AddWithValue("$name", person.Name);
        command.Parameters.AddWithValue("$colour", person.Colour);
        command.Parameters.AddWithValue("$kind", person.Group);
        command.Parameters.AddWithValue("$was", (object?)was ?? DBNull.Value);
        if (command.ExecuteNonQuery() == 0) return false;

        if (was is not null && was != person.Name)
        {
            var events = new List<(string Id, EventDetails Details)>();
            command.CommandText = "SELECT id, details FROM calendar_events WHERE details IS NOT NULL";
            using (var reader = command.ExecuteReader())
                while (reader.Read()) events.Add((reader.GetString(0), System.Text.Json.JsonSerializer.Deserialize<EventDetails>(reader.GetString(1))!));
            command.CommandText = "UPDATE OR REPLACE calendar_absences SET member_id = 'guest:' || $name WHERE member_id = 'guest:' || $was COLLATE NOCASE";
            command.ExecuteNonQuery();
            bool Is(string guest) => guest.Trim().Equals(was, StringComparison.OrdinalIgnoreCase);
            command.CommandText = "UPDATE calendar_events SET details = $details WHERE id = $id";
            var (id, details) = (command.Parameters.Add("$id", SqliteType.Text), command.Parameters.Add("$details", SqliteType.Text));
            foreach (var ev in events.Where(e => e.Details.Guests?.Any(Is) == true))
            {
                id.Value = ev.Id;
                details.Value = System.Text.Json.JsonSerializer.Serialize(ev.Details with { Guests = [.. ev.Details.Guests!.Select(g => Is(g) ? person.Name : g)] });
                command.ExecuteNonQuery();
            }
        }
        transaction.Commit();
        return true;
    }

    /// <summary>They can't be chosen any more. Events they're at keep their name.</summary>
    public bool RemovePerson(string name)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM calendar_people WHERE name = $name";
        command.Parameters.AddWithValue("$name", name);
        return command.ExecuteNonQuery() > 0;
    }

    public static readonly string[] AbsenceReasons = ["sick", "missed", "cant", "leave", "bank"];

    /// <summary>Marks someone as not at one day of an event (its <see cref="CalendarEvent.Id"/>), or as there after all.</summary>
    public void SetAbsence(string eventId, string memberId, string? why)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = why is null
            ? "DELETE FROM calendar_absences WHERE event = $event AND member_id = $member"
            : "INSERT INTO calendar_absences(event, member_id, why) VALUES($event, $member, $why) ON CONFLICT(event, member_id) DO UPDATE SET why = excluded.why";
        command.Parameters.AddWithValue("$event", eventId);
        command.Parameters.AddWithValue("$member", memberId);
        command.Parameters.AddWithValue("$why", (object?)why ?? DBNull.Value);
        command.ExecuteNonQuery();
    }

    /// <summary>Every work shift someone was marked as off for, with the day it was on. Not school.</summary>
    public IReadOnlyList<(string Event, string MemberId, string Why, DateOnly Day)> WorkAbsences()
    {
        var local = GetLocalEvents(null).Where(e => e.Shift && e.MemberId is not null && e.Title != SchoolDayTitle).ToDictionary(e => e.Id, e => e.MemberId!);
        var all = new List<(string, string, string, DateOnly)>();
        foreach (var group in Absences())
        {
            // "work:{who}:{stamp}" for someone's routine, "local:{event}:{stamp}" for a shift added by hand.
            if (group.Key.Split(':') is not [var kind, var id, var stamp] || !DateTime.TryParseExact(stamp, "yyyyMMddTHHmm", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var start)) continue;
            if ((kind == "work" ? id : kind == "local" ? local.GetValueOrDefault(id) : null) is not { } who) continue;
            foreach (var absence in group.Where(a => a.MemberId == "" || a.MemberId == who)) all.Add((group.Key, who, absence.Why, DateOnly.FromDateTime(start.ToLocalTime())));
        }
        return all;
    }

    private ILookup<string, Absence> Absences()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT event, member_id, why FROM calendar_absences";
        using var reader = command.ExecuteReader();
        var all = new List<(string Event, Absence Absence)>();
        while (reader.Read()) all.Add((reader.GetString(0), new Absence(reader.GetString(1), reader.GetString(2))));
        return all.ToLookup(a => a.Event, a => a.Absence);
    }

    /// <summary>A member was removed: their shifts, private events and private links go, shared events become family events, shared links stay.</summary>
    public void ForgetMember(string memberId)
    {
        foreach (var source in GetSourceRows().Where(s => s.PrivateTo == memberId)) RemoveSource(source.Id);
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM calendar_absences WHERE member_id = $id; DELETE FROM calendar_taking WHERE member_id = $id; DELETE FROM calendar_events WHERE private_to = $id OR (shift = 1 AND member_id = $id); UPDATE calendar_events SET member_id = NULL WHERE member_id = $id; UPDATE calendar_sources SET member_id = NULL WHERE member_id = $id;";
        command.Parameters.AddWithValue("$id", memberId);
        command.ExecuteNonQuery();
    }

    private static string Store(DateTime value, bool allDay) => allDay
        ? value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
        : DateTime.SpecifyKind(value, DateTimeKind.Utc).ToString("O", CultureInfo.InvariantCulture);

    private static DateTime ParseStored(string value) => value.Length == 10
        ? DateTime.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture)
        : DateTime.Parse(value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal);

    private static CalendarItem ToItem(LocalEvent ev)
    {
        // Screen events repeat on the household's wall clock, so "every Monday at 9" stays at 9 across summer time.
        var start = ev.AllDay ? CalTime.Day(ev.Start) : CalTime.FromUtc(ev.Start, TimeZoneInfo.Local);
        var end = ev.AllDay ? CalTime.Day(ev.End) : CalTime.FromUtc(ev.End, TimeZoneInfo.Local);
        var rule = ev.Repeat switch
        {
            "daily" => RecurrenceRule.Simple(Frequency.Daily),
            "fortnightly" => RecurrenceRule.Simple(Frequency.Weekly) with { Interval = 2 },
            "weekly" => RecurrenceRule.Simple(Frequency.Weekly),
            "monthly" => RecurrenceRule.Simple(Frequency.Monthly),
            "yearly" => RecurrenceRule.Simple(Frequency.Yearly),
            _ when RepeatDays(ev.Repeat) is { } days => RecurrenceRule.Simple(Frequency.Daily) with { ByDay = [.. days.Select(d => (0, (DayOfWeek)d))] },
            _ => null,
        };
        if (rule is not null && ev.Details?.Until is { } until) rule = rule with { Until = CalTime.Day(ParseStored(until)) };
        return new CalendarItem(ev.Id, ev.Title, start, end, ev.Location, ev.Notes, rule, [], null, false)
        {
            Colour = ev.Colour,
            Alerts = ev.Details?.Alerts ?? [],
        };
    }

    // ---- calendar links -------------------------------------------------------------------------

    private sealed record SourceRow(string Id, string Name, string Url, string? MemberId, DateTimeOffset? LastSync, string? LastError, string? PrivateTo, AccountCalendar? Account, string? Colour)
    {
        public bool IsFile => Url.StartsWith(FilePrefix, StringComparison.Ordinal);
        public bool VisibleTo(string? viewer) => PrivateTo is null || PrivateTo == viewer;
    }

    private List<SourceRow> GetSourceRows()
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT id, name, url, member_id, last_sync, last_error, private_to, account_id, remote, can_edit, colour FROM calendar_sources ORDER BY created";
        using var reader = command.ExecuteReader();
        var rows = new List<SourceRow>();
        while (reader.Read())
        {
            rows.Add(new SourceRow(
                reader.GetString(0), reader.GetString(1), reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.IsDBNull(4) ? null : DateTimeOffset.Parse(reader.GetString(4), CultureInfo.InvariantCulture),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.IsDBNull(7) ? null : new AccountCalendar(reader.GetString(7), reader.GetString(8), reader.GetBoolean(9)),
                reader.IsDBNull(10) ? null : EmptyToNull(reader.GetString(10))));
        }
        return rows;
    }

    /// <summary>The links, without their full addresses: those are secret (anyone with one can read the calendar).</summary>
    public IReadOnlyList<CalendarSource> GetSources(string? viewer = null) => GetSourceRows().Where(r => r.VisibleTo(viewer))
        .Select(r => new CalendarSource(r.Id, r.Name, new Uri(r.Url).Host, r.MemberId, r.LastSync, r.LastError, LoadFeed(r.Id).Count, r.PrivateTo is not null, r.Account is { CanEdit: true }, r.Colour, r.IsFile))
        .ToList();

    /// <summary>What a calendar's events are coloured; null for the colour of whoever it belongs to.</summary>
    public void SetSourceColour(string id, string? colour) => SetColour(id, colour ?? "", "");

    private void SetColour(string id, string colour, string condition)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"UPDATE calendar_sources SET colour = $colour WHERE id = $id {condition}";
        command.Parameters.AddWithValue("$colour", colour);
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    private const string FilePrefix = "file:///";

    /// <summary>Keeps a copy of a calendar file. The same file imported again for the same person replaces it, unless it's private to someone else.</summary>
    /// <param name="file">The drive and path it came from.</param>
    public async Task<CalendarSource> ImportFileAsync(string name, string file, string text, string? memberId, string? viewer, CancellationToken ct)
    {
        var url = FilePrefix + Uri.EscapeDataString(file);
        var id = GetSourceRows().FirstOrDefault(s => s.Url == url && s.MemberId == memberId && s.VisibleTo(viewer))?.Id;
        if (id is null) InsertSource(id = NewId(), name, url, memberId);
        await SaveFeedAsync(id, text, ct);
        Synced(id, null);
        return GetSources(viewer).First(s => s.Id == id);
    }

    /// <summary>Keeps a calendar link to one member, or with null shares it with the family.</summary>
    public void SetSourcePrivate(string id, string? privateTo)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE calendar_sources SET private_to = $private WHERE id = $id";
        command.Parameters.AddWithValue("$private", (object?)privateTo ?? DBNull.Value);
        command.Parameters.AddWithValue("$id", id);
        command.ExecuteNonQuery();
    }

    /// <summary>Accepts https:// and webcal:// addresses; returns the https address, or null if not usable.</summary>
    public static string? NormaliseUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) return null;
        var text = url.Trim();
        if (text.StartsWith("webcal://", StringComparison.OrdinalIgnoreCase)) text = "https://" + text["webcal://".Length..];
        return Uri.TryCreate(text, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && !string.IsNullOrEmpty(uri.Host)
            ? uri.ToString() : null;
    }

    public async Task<CalendarSource> AddSourceAsync(string name, string url, string? memberId, CancellationToken ct)
    {
        var id = NewId();
        InsertSource(id, name, url, memberId);
        await SyncAsync(id, ct);
        return GetSources().First(s => s.Id == id);
    }

    private void InsertSource(string id, string name, string url, string? memberId)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "INSERT INTO calendar_sources(id, name, url, member_id, created) VALUES($id, $name, $url, $member, $now)";
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$name", name);
        command.Parameters.AddWithValue("$url", url);
        command.Parameters.AddWithValue("$member", (object?)memberId ?? DBNull.Value);
        command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        command.ExecuteNonQuery();
    }

    // ---- signed-in accounts (CalendarAccountService) ---------------------------------------------

    public AccountCalendar? AccountSource(string sourceId) => GetSourceRows().FirstOrDefault(s => s.Id == sourceId)?.Account;

    public CalendarAccount? GetAccount(string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT kind, user, secret FROM calendar_accounts WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        return reader.Read() ? new CalendarAccount(id, reader.GetString(0), reader.GetString(1), reader.GetString(2)) : null;
    }

    public void SaveAccount(CalendarAccount account)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "INSERT OR REPLACE INTO calendar_accounts(id, kind, user, secret) VALUES($id, $kind, $user, $secret)";
        command.Parameters.AddWithValue("$id", account.Id);
        command.Parameters.AddWithValue("$kind", account.Kind);
        command.Parameters.AddWithValue("$user", account.User);
        command.Parameters.AddWithValue("$secret", account.Secret);
        command.ExecuteNonQuery();
    }

    /// <summary>Adds an account's calendar. If the same person connected it before, that one uses the new sign-in.</summary>
    public string AddAccountSource(RemoteCalendar calendar, string accountId, string url, string? memberId)
    {
        var id = GetSourceRows().FirstOrDefault(s => s.Account?.Remote == calendar.Remote && s.Url == url && s.MemberId == memberId)?.Id ?? NewId();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO calendar_sources(id, name, url, member_id, created, account_id, remote, can_edit, colour)
            VALUES($id, $name, $url, $member, $now, $account, $remote, $edit, $colour)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, account_id = excluded.account_id, can_edit = excluded.can_edit, colour = COALESCE(calendar_sources.colour, excluded.colour);
            """;
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$name", calendar.Name);
        command.Parameters.AddWithValue("$url", url);
        command.Parameters.AddWithValue("$member", (object?)memberId ?? DBNull.Value);
        command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        command.Parameters.AddWithValue("$account", accountId);
        command.Parameters.AddWithValue("$remote", calendar.Remote);
        command.Parameters.AddWithValue("$edit", calendar.CanEdit ? 1 : 0);
        command.Parameters.AddWithValue("$colour", (object?)Ics.Colour(calendar.Colour) ?? DBNull.Value);
        command.ExecuteNonQuery();
        ForgetUnusedAccounts(connection);
        return id;
    }

    private static void ForgetUnusedAccounts(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM calendar_accounts WHERE id NOT IN (SELECT account_id FROM calendar_sources WHERE account_id IS NOT NULL)";
        command.ExecuteNonQuery();
    }

    public bool RemoveSource(string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "DELETE FROM calendar_sources WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        var removed = command.ExecuteNonQuery() > 0;
        if (removed)
        {
            ForgetUnusedAccounts(connection);
            File.Delete(FeedPath(id));
            lock (_cacheLock) _feedCache.Remove(id);
        }
        return removed;
    }

    /// <summary>Downloads one calendar link. Failures are recorded on the source; the last good copy stays.</summary>
    public async Task<bool> SyncAsync(string id, CancellationToken ct)
    {
        var source = GetSourceRows().FirstOrDefault(s => s.Id == id);
        if (source is null) return false;
        if (source.IsFile) return true; // kept as it was imported
        string? error = null;
        try
        {
            if (source.Account is { } account)
            {
                if (DownloadAccount is null) return false;
                await SaveFeedAsync(id, await DownloadAccount(account.AccountId, account.Remote, ct), ct);
                return Synced(id, null);
            }
            var client = _http.CreateClient(HttpClientName);
            using var response = await client.GetAsync(source.Url, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!response.IsSuccessStatusCode)
            {
                error = $"The calendar link answered {(int)response.StatusCode}. Check the address is still shared.";
            }
            else if (response.Content.Headers.ContentLength > MaxFeedBytes)
            {
                error = "That calendar is too big (over 5 MB).";
            }
            else
            {
                await using var stream = await response.Content.ReadAsStreamAsync(ct);
                using var limited = new MemoryStream();
                var buffer = new byte[81920];
                int read;
                while ((read = await stream.ReadAsync(buffer, ct)) > 0)
                {
                    limited.Write(buffer, 0, read);
                    if (limited.Length > MaxFeedBytes) { error = "That calendar is too big (over 5 MB)."; break; }
                }
                if (error is null)
                {
                    var text = System.Text.Encoding.UTF8.GetString(limited.ToArray());
                    if (!text.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase))
                    {
                        error = "That address is not a calendar (iCal) link.";
                    }
                    else
                    {
                        await SaveFeedAsync(id, text, ct);
                    }
                }
            }
        }
        catch (CalendarAccountException ex) { error = ex.Message; }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or System.Text.Json.JsonException)
        {
            if (ct.IsCancellationRequested) throw;
            error = "Could not download the calendar (no internet?). Showing the last copy.";
            _log.LogInformation("Calendar {Id} sync failed: {Message}", id, ex.Message);
        }
        return Synced(id, error);
    }

    private async Task SaveFeedAsync(string id, string text, CancellationToken ct)
    {
        var path = FeedPath(id);
        var tmp = $"{path}.{NewId()}.tmp"; // a change on the screen can download at the same time as the 15 minute update
        await File.WriteAllTextAsync(tmp, text, ct);
        File.Move(tmp, path, overwrite: true);
        lock (_cacheLock) _feedCache.Remove(id);
        if (Ics.Colour(Ics.About(text, "X-APPLE-CALENDAR-COLOR", "COLOR")) is { } colour) SetColour(id, colour, "AND colour IS NULL");
    }

    private bool Synced(string id, string? error)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = error is null
            ? "UPDATE calendar_sources SET last_sync = $now, last_error = NULL WHERE id = $id"
            : "UPDATE calendar_sources SET last_error = $error WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        command.Parameters.AddWithValue("$error", (object?)error ?? DBNull.Value);
        command.ExecuteNonQuery();
        return error is null;
    }

    public async Task SyncAllAsync(CancellationToken ct)
    {
        foreach (var source in GetSourceRows()) await SyncAsync(source.Id, ct);
    }

    private string FeedPath(string id) => Path.Combine(_feedDirectory, id + ".ics");

    private List<CalendarItem> LoadFeed(string id)
    {
        var path = FeedPath(id);
        if (!File.Exists(path)) return [];
        var written = File.GetLastWriteTimeUtc(path);
        lock (_cacheLock)
        {
            if (_feedCache.TryGetValue(id, out var cached) && cached.Written == written) return cached.Items;
        }
        List<CalendarItem> items;
        try { items = Ics.Parse(File.ReadAllText(path)); }
        catch (IOException) { items = []; }
        lock (_cacheLock) _feedCache[id] = (written, items);
        return items;
    }

    // ---- the calendar -----------------------------------------------------------------------------

    /// <summary>Shared events, and with a viewer, that member's private ones too.</summary>
    public IReadOnlyList<CalendarEvent> GetEvents(DateTime fromUtc, DateTime toUtc, string? viewer = null)
    {
        var key = (fromUtc, toUtc, viewer);
        (long, string, string) builtFrom;
        lock (_cacheLock)
        {
            builtFrom = EventsVersion();
            if (builtFrom != _eventsVersion) { _events.Clear(); _eventsVersion = builtFrom; }
            else if (_events.TryGetValue(key, out var kept)) return kept;
        }
        var built = BuildEvents(fromUtc, toUtc, viewer);
        lock (_cacheLock)
        {
            // Only kept if nothing changed while it was being built (by anyone: another request may have moved the
            // version on meanwhile).
            if (EventsVersion() == builtFrom && _eventsVersion == builtFrom)
            {
                if (_events.Count >= 50) _events.Clear();
                _events[key] = built;
            }
        }
        return built;
    }

    /// <summary>Changes whenever the calendar could have: a database write, a feed downloaded, or the time zone.</summary>
    private (long, string, string) EventsVersion()
    {
        _watch ??= Open();
        using var command = _watch.CreateCommand();
        command.CommandText = "PRAGMA data_version";
        var data = (long)command.ExecuteScalar()!;
        var feeds = string.Join(",", Directory.EnumerateFiles(_feedDirectory, "*.ics").Order(StringComparer.Ordinal)
            .Select(f => $"{Path.GetFileName(f)}@{File.GetLastWriteTimeUtc(f).Ticks}"));
        return (data, feeds, TimeZoneInfo.Local.Id);
    }

    public void Dispose()
    {
        lock (_cacheLock) { _watch?.Dispose(); _watch = null; }
    }

    /// <summary>A shift with this title is an extra school day, not work.</summary>
    public const string SchoolDayTitle = "School";
    /// <summary>The kind the calendar gives an extra school day, so the screen shows it with the school days.</summary>
    public const string SchoolDay = "school-day";

    private IReadOnlyList<CalendarEvent> BuildEvents(DateTime fromUtc, DateTime toUtc, string? viewer)
    {
        var events = new List<CalendarEvent>();

        var members = _store.GetMembers();
        // From the day before, for a night shift that is still going.
        var (first, last) = (DateOnly.FromDateTime(fromUtc.ToLocalTime()).AddDays(-1), DateOnly.FromDateTime(toUtc.ToLocalTime()));
        CalendarEvent AtWork(CalendarEvent e) => e with { Title = $"{members.FirstOrDefault(m => m.GrevId == e.MemberId)?.Name ?? "Someone"} working", Shift = true };
        // An extra school day is kept as a shift called "School" (added from the calendar).
        CalendarEvent AtSchool(CalendarEvent e) => e with { Title = $"{members.FirstOrDefault(m => m.GrevId == e.MemberId)?.Name ?? "Someone"} at school", Shift = true, Kind = SchoolDay };
        foreach (var member in members.Where(m => m.Work is not null))
        {
            for (var day = first; day <= last; day = day.AddDays(1))
            {
                if (!member.Work!.IsOff(day) || !member.Work.WorksOn(day)) continue;
                var date = day.ToDateTime(TimeOnly.MinValue);
                var item = new CalendarItem("off:" + member.GrevId, $"{member.Name} off work", CalTime.Day(date), CalTime.Day(date.AddDays(1)), null, null, null, [], null, false);
                var off = new Occurrence(item, item.Start, item.End);
                if (off.EndUtc > fromUtc && off.StartUtc < toUtc)
                    events.Add(ToEvent(off, $"{item.Uid}:{Stamp(off.Start)}", item.Uid, member.GrevId, null, null, null, editable: false));
            }
            foreach (var (start, end) in member.Work!.Shifts(first, last))
            {
                var item = new CalendarItem("work:" + member.GrevId, "", new CalTime(start, TimeZoneInfo.Local, false), new CalTime(end, TimeZoneInfo.Local, false), null, null, null, [], null, false);
                var shift = new Occurrence(item, item.Start, item.End);
                if (shift.EndUtc > fromUtc && shift.StartUtc < toUtc)
                    events.Add(AtWork(ToEvent(shift, $"{item.Uid}:{Stamp(shift.Start)}", item.Uid, member.GrevId, null, null, null, editable: false)));
            }
        }

        if (members.Any(m => m.School is not null))
        {
            var holidays = _school.Breaks(first).Select(b => (b.From, b.To)).ToList();
            foreach (var member in members.Where(m => m.School is not null))
            {
                foreach (var (start, end) in member.School!.Shifts(first, last))
                {
                    var day = start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                    if (holidays.Any(h => string.CompareOrdinal(h.From, day) <= 0 && string.CompareOrdinal(day, h.To) <= 0)) continue;
                    var item = new CalendarItem("school:" + member.GrevId, $"{member.Name} at school", new CalTime(start, TimeZoneInfo.Local, false), new CalTime(end, TimeZoneInfo.Local, false), null, null, null, [], null, false);
                    var lessons = new Occurrence(item, item.Start, item.End);
                    if (lessons.EndUtc > fromUtc && lessons.StartUtc < toUtc)
                        events.Add(ToEvent(lessons, $"{item.Uid}:{Stamp(lessons.Start)}", item.Uid, member.GrevId, null, null, null, editable: false) with { Shift = true });
                }
            }
        }

        // SQLite only ignores the case of plain letters, so Zoë and ZOË can both be saved.
        var colours = GetPeople().DistinctBy(p => p.Name, StringComparer.OrdinalIgnoreCase).ToDictionary(p => p.Name, p => p.Colour, StringComparer.OrdinalIgnoreCase);
        var local = GetLocalEvents(viewer).ToDictionary(e => e.Id);
        foreach (var o in Ics.Occurrences(local.Values.Select(ToItem).ToList(), fromUtc, toUtc))
        {
            var ev = local[o.Item.Uid];
            var shown = ToEvent(o, $"local:{ev.Id}:{Stamp(o.Start)}", ev.Id, ev.MemberId, ev.Repeat, null, null, editable: true) with
            {
                Private = ev.PrivateTo is not null,
                Kind = ev.Details?.Kind,
                People = ev.Details?.People?.Where(p => members.Any(m => m.GrevId == p)).ToList(),
                Guests = [.. (ev.Details?.Guests ?? []).Select(name => new EventGuest(name, null, colours.GetValueOrDefault(name.Trim())))],
            };
            events.Add(!ev.Shift ? shown : ev.Title == SchoolDayTitle ? AtSchool(shown) : AtWork(shown));
        }

        foreach (var source in GetSourceRows().Where(s => s.VisibleTo(viewer)))
        {
            foreach (var o in Ics.Occurrences(LoadFeed(source.Id), fromUtc, toUtc))
            {
                events.Add(ToEvent(o, $"{source.Id}:{o.Item.Uid}:{Stamp(o.Start)}", o.Item.Uid, source.MemberId,
                    o.Item.Repeats ? "repeats" : null, source.Id, source.Name, editable: source.Account is { CanEdit: true } && o.Item is { Repeats: false, RecurrenceId: null })
                    with { Private = source.PrivateTo is not null, Colour = o.Item.Colour ?? source.Colour });
            }
        }

        var absences = Absences();
        CalendarEvent WithAbsences(CalendarEvent e)
        {
            IReadOnlyList<Absence> away = [.. absences[e.Id]];
            IEnumerable<string> family = e.People is { Count: > 0 } ? e.People : e.MemberId is not null ? [e.MemberId] : members.Select(m => m.GrevId);
            var guests = e.SourceId is null ? (e.Guests ?? []).Select(g => "guest:" + g.Name) : [];
            return e with { Absences = away, Missed = away.Any(a => a.MemberId == "") || family.Concat(guests).All(p => away.Any(a => a.MemberId == p)) };
        }
        var taking = Taking();
        return InOrder(events.Select(e => absences.Contains(e.Id) ? WithAbsences(e) : e)
            .Select(e => taking.Count > 0 && (taking.GetValueOrDefault(e.Id) ?? taking.GetValueOrDefault(e.EventId)) is { } who ? e with { Taking = who } : e));
    }

    /// <summary>Who has school that day but isn't going: off sick, or can't attend.</summary>
    public HashSet<string> OffSchool(DateOnly day)
    {
        var from = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Local).ToUniversalTime();
        return GetEvents(from, from.AddDays(1)).Where(e => e.Missed && e.EventId.StartsWith("school:", StringComparison.Ordinal)).Select(e => e.MemberId!).ToHashSet();
    }

    public static IReadOnlyList<CalendarEvent> InOrder(IEnumerable<CalendarEvent> events) =>
        events.OrderBy(e => e.AllDay
                ? CalTime.Day(DateTime.ParseExact(e.Start, "yyyy-MM-dd", CultureInfo.InvariantCulture)).ToUtc()
                : DateTime.Parse(e.Start, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal))
            .ThenBy(e => e.AllDay ? 0 : 1)
            .ThenBy(e => e.Title, StringComparer.OrdinalIgnoreCase)
            .ToList();

    private static CalendarEvent ToEvent(Occurrence o, string id, string eventId, string? memberId, string? repeat,
        string? sourceId, string? sourceName, bool editable) => new(
            id, eventId, o.Item.Title,
            Format(o.Start), Format(o.End.DateOnly || o.End.Wall >= o.Start.Wall ? o.End : o.Start),
            o.Item.AllDay, memberId, o.Item.Location, o.Item.Notes, repeat, sourceId, sourceName, editable,
            Colour: o.Item.Colour, Url: o.Item.Url, Organiser: o.Item.Organiser, Guests: o.Item.Guests, Categories: o.Item.Categories,
            Alerts: o.Item.Alerts, Tentative: o.Item.Tentative);

    private static string Format(CalTime t) => t.DateOnly
        ? t.Wall.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
        : t.ToUtc().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private static string Stamp(CalTime t) => t.DateOnly
        ? t.Wall.ToString("yyyyMMdd", CultureInfo.InvariantCulture)
        : t.ToUtc().ToString("yyyyMMddTHHmm", CultureInfo.InvariantCulture);

    private static string? EmptyToNull(string text) => text.Length == 0 ? null : text;

    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
}

/// <summary>Refreshes calendar links in the background: shortly after start, then every 15 minutes.</summary>
public sealed class CalendarSyncWorker(CalendarService calendar, ILogger<CalendarSyncWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(20), stoppingToken);
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(15));
            do
            {
                try { await calendar.SyncAllAsync(stoppingToken); }
                catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "Calendar sync failed"); }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) { }
    }
}
