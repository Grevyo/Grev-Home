using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Organiser;

public sealed record FamilyList(string Id, string Name, string Icon, int Open, int Done, bool Private = false);
public sealed record ListItem(string Id, string Text, bool Done, string? AddedBy, string? DoneBy, DateTimeOffset Created);
/// <param name="Repeat">One of OrganiserService.ChoreRepeats. An "anytime" chore stays until it's done.</param>
/// <param name="MemberId">Whose job it is; null for anyone's.</param>
/// <param name="Days">The days of the week of a weekly chore (0 is Sunday).</param>
/// <param name="DueDay">The day of one that's done once, or the first of one every two weeks, month or year.</param>
/// <param name="Rota">Members who take turns, a day, week, month or year each.</param>
/// <param name="Treat">What it earns besides points, such as "Pick the film".</param>
/// <param name="For">"child" or "adult" when it's only for them.</param>
/// <param name="Share">Null when one person does it. When several can, how they get the points: "each" gets them all, they "split" them, or they "choose".</param>
/// <param name="Times">How many days it's done in each week, two weeks, month or year, when they can be any; null when its days are set.</param>
/// <param name="People">The members whose job it is, when that's more than one.</param>
/// <param name="Routine">What makes it a routine. Everyone it's for has their own to tick off; that's the whole family with no MemberId or People.</param>
public record Chore(string Id, string Title, int Points, string Repeat, string? MemberId = null, IReadOnlyList<int>? Days = null, string? DueDay = null,
    IReadOnlyList<string>? Rota = null, string? Treat = null, string? Category = null, string? For = null, string? Share = null, int? Times = null, IReadOnlyList<string>? People = null, Routine? Routine = null)
{
    /// <summary>Whether it can be done on any day, so it's never late on one.</summary>
    public bool Anytime => Repeat == "anytime" || Times is not null;
}
/// <summary>The rest of a routine.</summary>
/// <param name="Time">When it starts (HH:mm); null for any time of day.</param>
/// <param name="Calendar">Whether it's on the calendar too, as an event with its id.</param>
public sealed record Routine(IReadOnlyList<string> Steps, string? Emoji = null, string? Time = null, int Minutes = 30, bool Calendar = false, IReadOnlyList<StreakReward>? Streaks = null);
/// <summary>What's earned on top, each time a routine has been done this many times in a row.</summary>
public sealed record StreakReward(int Times, int Points, string? Treat = null);
/// <param name="Streak">How many times in a row it's been done.</param>
/// <param name="Extra">The extra points that earned.</param>
public sealed record RoutineTick(bool Done, int Streak = 0, int Extra = 0, string? Treat = null);
/// <summary>A chore on a day. For one that takes turns, MemberId is whose turn it is; a routine is there once for each person.</summary>
public sealed record ChoreToday : Chore
{
    public ChoreToday(Chore chore, bool done, IReadOnlyList<string> doneBy, IReadOnlyList<string> pickers, int doneBefore) : base(chore) =>
        (Done, DoneBy, Pickers, DoneBefore) = (done, doneBy, pickers, doneBefore);
    public bool Done { get; }
    public IReadOnlyList<string> DoneBy { get; }
    /// <summary>Who picked it up, when it's anyone's, or everyone whose job it is.</summary>
    public IReadOnlyList<string> Pickers { get; }
    /// <summary>For one done a number of times, the other days it's been done in this week, two weeks, month or year.</summary>
    public int DoneBefore { get; }
    /// <summary>For a routine, how many times in a row it's been done.</summary>
    public int Streak { get; init; }
}
public sealed record MealEntry(string Day, string Slot, string Text, bool Made = false);
public sealed record PointsTotal(string MemberId, int Points, int Chores);
/// <summary>What some of someone's points are for.</summary>
public sealed record EarnedPoints(string ChoreId, string Day, string Title, int Points);
/// <summary>A treat someone earned and hasn't had yet.</summary>
public sealed record OwedTreat(string ChoreId, string Day, string Title, string Treat, string MemberId);
/// <summary>Shared family lists, chores with points, and the meal plan. All local, in SQLite.</summary>
public sealed class OrganiserService
{
    public static readonly string[] MealSlots = ["breakfast", "lunch", "dinner"];
    public static readonly string[] ChoreRepeats = ["once", "anytime", "daily", "weekly", "fortnightly", "monthly", "yearly"];

    /// <summary>How often a chore can repeat when it can be done on any days, and the most times in each.</summary>
    public static readonly IReadOnlyDictionary<string, int> MostTimes = new Dictionary<string, int> { ["weekly"] = 7, ["fortnightly"] = 14, ["monthly"] = 28, ["yearly"] = 50 };

    private readonly string _connectionString;

    private readonly Data.HomeStore? _store;

    public OrganiserService(AgentOptions options, Data.HomeStore? store = null)
    {
        _store = store;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(options.DataDirectory, "grevos.db"),
            Pooling = true,
        }.ToString();
        Migrate();
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var fk = connection.CreateCommand();
        fk.CommandText = "PRAGMA foreign_keys = ON";
        fk.ExecuteNonQuery();
        return connection;
    }

    private int Execute(string sql, params (string Name, object? Value)[] parameters)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        return command.ExecuteNonQuery();
    }

    private List<T> Query<T>(string sql, Func<SqliteDataReader, T> map, params (string Name, object? Value)[] parameters)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        using var reader = command.ExecuteReader();
        var rows = new List<T>();
        while (reader.Read()) rows.Add(map(reader));
        return rows;
    }

    private static string? NullableString(SqliteDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);
    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
    private static string Now() => DateTimeOffset.UtcNow.ToString("O");

    private void Migrate()
    {
        Execute("""
            CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, position INTEGER NOT NULL, created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS list_items (
                id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE, text TEXT NOT NULL,
                done INTEGER NOT NULL DEFAULT 0, added_by TEXT NULL, done_by TEXT NULL, created TEXT NOT NULL, done_at TEXT NULL);
            CREATE TABLE IF NOT EXISTS chores (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, member_id TEXT NULL, points INTEGER NOT NULL,
                repeat TEXT NOT NULL, weekday INTEGER NULL, due_day TEXT NULL, created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS chore_done (
                chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE, day TEXT NOT NULL, member_id TEXT NULL,
                points INTEGER NOT NULL, at TEXT NOT NULL, treat TEXT NULL, PRIMARY KEY (chore_id, day, member_id));
            CREATE TABLE IF NOT EXISTS meals (day TEXT NOT NULL, slot TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (day, slot));
            CREATE TABLE IF NOT EXISTS list_usual (
                list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE, key TEXT NOT NULL, text TEXT NOT NULL,
                times INTEGER NOT NULL, last TEXT NOT NULL, PRIMARY KEY (list_id, key));
            """);
        if (!Query("SELECT name FROM pragma_table_info('chores')", r => r.GetString(0)).Contains("rota"))
            Execute("ALTER TABLE chores ADD COLUMN rota TEXT NULL");
        Execute("""
            CREATE TABLE IF NOT EXISTS chore_pickers (
                chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE, day TEXT NOT NULL, member_id TEXT NOT NULL, PRIMARY KEY (chore_id, day, member_id));
            """);
        // From when only one person could pick up a chore.
        if (Query("SELECT name FROM pragma_table_info('chore_picked')", r => r.GetString(0)).Count > 0)
            Execute("""
                BEGIN;
                INSERT OR IGNORE INTO chore_pickers(chore_id, day, member_id) SELECT chore_id, day, member_id FROM chore_picked;
                DROP TABLE chore_picked;
                COMMIT;
                """);
        using (var connection = Open())
        {
            Data.HomeStore.AddColumn(connection, "lists", "private_to", "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "meals", "made", "INTEGER NOT NULL DEFAULT 0");
            Data.HomeStore.AddColumn(connection, "chores", "treat", "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "chores", "removed", "INTEGER NOT NULL DEFAULT 0"); // kept for the points it earned
            foreach (var column in new[] { "days", "category", "audience", "share" }) Data.HomeStore.AddColumn(connection, "chores", column, "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "chores", "times", "INTEGER NULL");
            Data.HomeStore.AddColumn(connection, "chores", "people", "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "chores", "routine", "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "chores", "forgotten", "INTEGER NOT NULL DEFAULT 0"); // not offered to make again
            Data.HomeStore.AddColumn(connection, "chore_done", "treat", "TEXT NULL"); // until they've had it
        }
        // From when only one person could do a chore on a day.
        if (Query("SELECT COUNT(*) FROM pragma_table_info('chore_done') WHERE pk > 0", r => r.GetInt32(0))[0] == 2)
            Execute("""
                BEGIN;
                ALTER TABLE chore_done RENAME TO chore_done_old;
                CREATE TABLE chore_done (
                    chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE, day TEXT NOT NULL, member_id TEXT NULL,
                    points INTEGER NOT NULL, at TEXT NOT NULL, treat TEXT NULL, PRIMARY KEY (chore_id, day, member_id));
                INSERT INTO chore_done(chore_id, day, member_id, points, at, treat) SELECT chore_id, day, member_id, points, at, treat FROM chore_done_old;
                DROP TABLE chore_done_old;
                COMMIT;
                """);
        // How many of the points a streak earned. In 0.3.18 they were only in the total.
        if (!Query("SELECT name FROM pragma_table_info('chore_done')", r => r.GetString(0)).Contains("extra"))
            Execute("""
                BEGIN;
                ALTER TABLE chore_done ADD COLUMN extra INTEGER NOT NULL DEFAULT 0;
                UPDATE chore_done SET extra = MAX(0, points - (SELECT c.points FROM chores c WHERE c.id = chore_id))
                    WHERE chore_id IN (SELECT id FROM chores WHERE routine IS NOT NULL);
                COMMIT;
                """);
        if (Query("SELECT COUNT(*) FROM lists", r => r.GetInt32(0))[0] == 0)
        {
            AddList("Shopping", "🛒");
            AddList("To do", "📝");
        }
    }

    // ---- lists ------------------------------------------------------------------------------------

    /// <summary>Shared lists, and with a viewer, that member's private ones too.</summary>
    public IReadOnlyList<FamilyList> GetLists(string? viewer = null) => Query("""
        SELECT l.id, l.name, l.icon,
               (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id AND i.done = 0),
               (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id AND i.done = 1),
               l.private_to IS NOT NULL
        FROM lists l WHERE l.private_to IS NULL OR l.private_to = $viewer ORDER BY l.position, l.created
        """, r => new FamilyList(r.GetString(0), r.GetString(1), r.GetString(2), r.GetInt32(3), r.GetInt32(4), r.GetBoolean(5)), ("$viewer", viewer));

    /// <summary>Whether there is such a list that the viewer may see.</summary>
    public bool ListExists(string id, string? viewer = null) =>
        Query("SELECT 1 FROM lists WHERE id = $id AND (private_to IS NULL OR private_to = $viewer)", r => true, ("$id", id), ("$viewer", viewer)).Count > 0;

    /// <summary>One list, whoever's it is.</summary>
    public FamilyList? GetList(string id)
    {
        var owner = Query("SELECT private_to FROM lists WHERE id = $id", r => NullableString(r, 0), ("$id", id)).FirstOrDefault();
        return GetLists(owner).FirstOrDefault(l => l.Id == id);
    }

    /// <summary>Shares a private list with the family.</summary>
    public void ShareList(string id) => Execute("UPDATE lists SET private_to = NULL WHERE id = $id", ("$id", id));

    public FamilyList AddList(string name, string icon, string? privateTo = null)
    {
        var id = NewId();
        var position = Query("SELECT COALESCE(MAX(position), 0) + 1 FROM lists", r => r.GetInt32(0))[0];
        Execute("INSERT INTO lists(id, name, icon, position, created, private_to) VALUES($id, $name, $icon, $pos, $now, $private)",
            ("$id", id), ("$name", name), ("$icon", icon), ("$pos", position), ("$now", Now()), ("$private", privateTo));
        return new FamilyList(id, name, icon, 0, 0, privateTo is not null);
    }

    public bool RemoveList(string id) => Execute("DELETE FROM lists WHERE id = $id", ("$id", id)) > 0;

    /// <summary>Open items first (newest first), then ticked ones (most recently ticked first).</summary>
    public IReadOnlyList<ListItem> GetItems(string listId) => Query("""
        SELECT id, text, done, added_by, done_by, created FROM list_items WHERE list_id = $list
        ORDER BY done, CASE WHEN done = 1 THEN done_at END DESC, created DESC
        """, r => new ListItem(r.GetString(0), r.GetString(1), r.GetBoolean(2), NullableString(r, 3), NullableString(r, 4),
            DateTimeOffset.Parse(r.GetString(5), CultureInfo.InvariantCulture)), ("$list", listId));

    /// <summary>Adds an item, or un-ticks a matching ticked one (so "milk" every week reuses the same line).</summary>
    public ListItem AddItem(string listId, string text, string? memberId)
    {
        RememberUsual(listId, text);
        var existing = Query("SELECT id FROM list_items WHERE list_id = $list AND lower(text) = lower($text)", r => r.GetString(0),
            ("$list", listId), ("$text", text)).FirstOrDefault();
        if (existing is not null)
        {
            Execute("UPDATE list_items SET done = 0, done_by = NULL, done_at = NULL, created = $now WHERE id = $id", ("$id", existing), ("$now", Now()));
            return GetItems(listId).First(i => i.Id == existing);
        }
        var id = NewId();
        Execute("INSERT INTO list_items(id, list_id, text, added_by, created) VALUES($id, $list, $text, $member, $now)",
            ("$id", id), ("$list", listId), ("$text", text), ("$member", memberId), ("$now", Now()));
        return GetItems(listId).First(i => i.Id == id);
    }

    /// <summary>
    /// Counts each add, so the list can offer what this family usually puts on it ("the usual shop"). Kept apart from
    /// the items, which are cleared away once bought.
    /// </summary>
    private void RememberUsual(string listId, string text) => Execute("""
        INSERT INTO list_usual(list_id, key, text, times, last) VALUES ($list, lower($text), $text, 1, $now)
        ON CONFLICT(list_id, key) DO UPDATE SET times = times + 1, last = $now, text = $text
        """, ("$list", listId), ("$text", text), ("$now", Now()));

    /// <summary>
    /// What usually goes on a list and isn't on it now: added at least twice, most often first, then most recently.
    /// Something not added for 120 days drops out.
    /// </summary>
    public IReadOnlyList<string> Usual(string listId, int count = 12) => Query("""
        SELECT u.text FROM list_usual u
        WHERE u.list_id = $list AND u.times >= 2 AND u.last >= $since
          AND NOT EXISTS (SELECT 1 FROM list_items i WHERE i.list_id = u.list_id AND lower(i.text) = u.key AND i.done = 0)
        ORDER BY u.times DESC, u.last DESC LIMIT $count
        """, r => r.GetString(0), ("$list", listId), ("$since", DateTimeOffset.UtcNow.AddDays(-120).ToString("O")), ("$count", count));

    public ListItem? ToggleItem(string listId, string itemId, string? memberId)
    {
        var changed = Execute("""
            UPDATE list_items SET done = 1 - done,
                done_by = CASE WHEN done = 0 THEN $member END,
                done_at = CASE WHEN done = 0 THEN $now END
            WHERE id = $id AND list_id = $list
            """, ("$id", itemId), ("$list", listId), ("$member", memberId), ("$now", Now()));
        return changed > 0 ? GetItems(listId).First(i => i.Id == itemId) : null;
    }

    /// <summary>Ticks or unticks an item, whichever it is now. False when it's gone.</summary>
    public bool SetItemDone(string listId, string itemId, bool done) => Execute("""
        UPDATE list_items SET done_by = CASE WHEN done = $done THEN done_by END, done_at = CASE WHEN done = $done THEN done_at WHEN $done = 1 THEN $now END, done = $done
        WHERE id = $id AND list_id = $list
        """, ("$done", done ? 1 : 0), ("$id", itemId), ("$list", listId), ("$now", Now())) > 0;

    /// <summary>Changes what an item says. Null when it's gone, false when the list already has that.</summary>
    public bool? RenameItem(string listId, string itemId, string text)
    {
        var items = GetItems(listId);
        if (items.All(i => i.Id != itemId)) return null;
        if (items.Any(i => i.Id != itemId && string.Equals(i.Text, text, StringComparison.OrdinalIgnoreCase))) return false;
        Execute("UPDATE list_items SET text = $text WHERE id = $id AND list_id = $list", ("$text", text), ("$id", itemId), ("$list", listId));
        return true;
    }

    private static readonly string[] GrownUpPacking = ["Clothes", "Pyjamas", "Toothbrush", "Toiletries", "Medicines", "Phone charger", "Swimwear", "Sunglasses"];
    private static readonly string[] ChildPacking = ["Clothes", "Pyjamas", "Toothbrush", "Favourite toy", "Books", "Swimwear", "Hat", "Something for the journey"];
    private static readonly string[] HousePacking = ["Passports", "Tickets and bookings", "Chargers", "First aid kit", "Snacks for the journey", "Turn the heating down", "Lock up"];

    /// <summary>
    /// A packing list for each of the family and one for the house ("Packing: Sam"), for going away. Ones made before are
    /// used again with everything unticked, so what was added last time is there.
    /// </summary>
    public IReadOnlyList<FamilyList> PackingLists(IEnumerable<Data.Member> members)
    {
        var wanted = members.Select(m => ($"Packing: {m.Name}", m.IsAdmin || m.Role == "adult" ? GrownUpPacking : ChildPacking))
            .Append(("Packing: House", HousePacking)).ToList();
        var lists = GetLists();
        foreach (var (name, things) in wanted)
        {
            if (lists.FirstOrDefault(l => string.Equals(l.Name, name, StringComparison.OrdinalIgnoreCase)) is { } made)
            {
                Execute("UPDATE list_items SET done = 0, done_by = NULL, done_at = NULL WHERE list_id = $list", ("$list", made.Id));
                continue;
            }
            var list = AddList(name, "🧳");
            foreach (var thing in things.Reverse()) AddItem(list.Id, thing, null); // newest first: so they read in this order
        }
        return GetLists().Where(l => wanted.Any(w => string.Equals(w.Item1, l.Name, StringComparison.OrdinalIgnoreCase))).ToList();
    }

    public bool RemoveItem(string listId, string itemId) =>
        Execute("DELETE FROM list_items WHERE id = $id AND list_id = $list", ("$id", itemId), ("$list", listId)) > 0;

    public int ClearDone(string listId) => Execute("DELETE FROM list_items WHERE list_id = $list AND done = 1", ("$list", listId));

    // ---- chores -----------------------------------------------------------------------------------

    private static string DayKey(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Adds a chore, or changes the one with its id; what has been done of it stays.</summary>
    public Chore SaveChore(Chore chore)
    {
        var turns = chore.Rota is { Count: > 1 } && chore.Repeat != "anytime" ? chore.Rota : null;
        var people = turns is null && chore.MemberId is null && chore.People is { Count: > 1 } ? chore.People : null;
        if (!MostTimes.ContainsKey(chore.Repeat)) chore = chore with { Times = null };
        chore = chore with
        {
            Id = chore.Id.Length > 0 ? chore.Id : NewId(),
            MemberId = turns is null ? chore.MemberId : null,
            Rota = turns,
            Days = chore.Repeat == "weekly" && !chore.Anytime ? chore.Days : null,
            DueDay = chore.Repeat is "daily" or "weekly" || chore.Anytime ? null : chore.DueDay,
            Share = people is not null ? chore.Share ?? "each" : turns is null && chore.MemberId is null ? chore.Share : null,
            People = people,
        };
        // Whoever picked it up may not fit who can do it now.
        if (ReadChores("id = $id", ("$id", chore.Id)).FirstOrDefault() is { } old
            && (old.For != chore.For || (old.Share is null) != (chore.Share is null) || old.Anytime != chore.Anytime))
            Execute("DELETE FROM chore_pickers WHERE chore_id = $id", ("$id", chore.Id));
        Execute("""
            INSERT INTO chores(id, title, member_id, points, repeat, days, due_day, created, rota, treat, category, audience, share, times, people, routine)
            VALUES($id, $title, $member, $points, $repeat, $days, $due, $now, $rota, $treat, $category, $for, $share, $times, $people, $routine)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, member_id = excluded.member_id, points = excluded.points, repeat = excluded.repeat,
                days = excluded.days, due_day = excluded.due_day, rota = excluded.rota, treat = excluded.treat, category = excluded.category,
                audience = excluded.audience, share = excluded.share, times = excluded.times, people = excluded.people, routine = excluded.routine, removed = 0
            """,
            ("$id", chore.Id), ("$title", chore.Title), ("$member", chore.MemberId), ("$points", chore.Points), ("$repeat", chore.Repeat),
            ("$days", chore.Days is null ? null : string.Join(',', chore.Days)), ("$due", chore.DueDay), ("$now", Now()),
            ("$rota", turns is null ? null : string.Join(',', turns)), ("$treat", chore.Treat), ("$category", chore.Category), ("$for", chore.For), ("$share", chore.Share), ("$times", chore.Times), ("$people", people is null ? null : string.Join(',', people)),
            ("$routine", chore.Routine is null ? null : JsonSerializer.Serialize(chore.Routine)));
        return chore;
    }

    /// <summary>A chore from the calendar, added or changed; the rest of its choices stay.</summary>
    /// <param name="repeat">How the event repeats.</param>
    /// <param name="time">When it starts (HH:mm), unless it's all day.</param>
    public void KeepChore(string id, string title, string? memberId, IReadOnlyList<string>? people, int points, string? repeat, DateOnly day, string? time = null, int minutes = 30)
    {
        var old = ReadChores("id = $id", ("$id", id)).FirstOrDefault() ?? new Chore(id, "", 0, "");
        var days = Calendar.CalendarService.RepeatDays(repeat);
        SaveChore(old with
        {
            Title = title, MemberId = memberId, Points = points, Repeat = days is null ? repeat ?? "once" : "weekly",
            Days = days ?? [(int)day.DayOfWeek], DueDay = DayKey(day), Rota = memberId is null && people is not { Count: > 1 } ? old.Rota : null, Times = null, People = people,
            Routine = old.Routine is null ? null : old.Routine with { Time = time, Minutes = minutes, Calendar = true },
        });
    }

    /// <summary>A chore's event was deleted, and the chore with it. A routine is only off the calendar.</summary>
    public void OffCalendar(string id, bool? keepPoints = null)
    {
        if (GetRoutines().FirstOrDefault(r => r.Id == id) is { } routine) SaveChore(routine with { Routine = routine.Routine! with { Calendar = false } });
        else RemoveChore(id, keepPoints);
    }

    /// <summary>Whose turn a chore is on a day: the next member each day, week, two weeks, month or year, as it repeats.</summary>
    public static string WhoseTurn(IReadOnlyList<string> rota, string repeat, DateOnly day) => rota[repeat switch
    {
        "weekly" => day.DayNumber / 7,
        "fortnightly" => day.DayNumber / 14,
        "monthly" => day.Year * 12 + day.Month,
        "yearly" => day.Year,
        _ => day.DayNumber,
    } % rota.Count];

    /// <summary>Takes a chore off the chores page. What it earned stays if it repeats, unless that's said.</summary>
    public bool RemoveChore(string id, bool? keepPoints = null)
    {
        if (ReadChores("id = $id AND removed = 0", ("$id", id)).FirstOrDefault() is not { } chore) return false;
        Execute("UPDATE chores SET removed = 1 WHERE id = $id", ("$id", id));
        if (!(keepPoints ?? chore.Repeat is not ("once" or "anytime"))) Execute("DELETE FROM chore_done WHERE chore_id = $id", ("$id", id));
        return true;
    }

    public bool ChoreExists(string id) => Query("SELECT 1 FROM chores WHERE id = $id AND removed = 0", r => true, ("$id", id)).Count > 0;

    private List<Chore> ReadChores(string which, params (string, object?)[] parameters) => Query(
        $"SELECT id, title, points, repeat, member_id, COALESCE(days, weekday), due_day, rota, treat, category, audience, share, times, people, routine FROM chores WHERE {which}",
        r => new Chore(r.GetString(0), r.GetString(1), r.GetInt32(2), r.GetString(3), NullableString(r, 4),
            r.IsDBNull(5) ? null : r.GetString(5).Split(',').Select(d => int.Parse(d, CultureInfo.InvariantCulture)).ToList(),
            NullableString(r, 6), r.IsDBNull(7) ? null : r.GetString(7).Split(',', StringSplitOptions.RemoveEmptyEntries),
            NullableString(r, 8), NullableString(r, 9), NullableString(r, 10), NullableString(r, 11), r.IsDBNull(12) ? null : r.GetInt32(12),
            r.IsDBNull(13) ? null : r.GetString(13).Split(','), r.IsDBNull(14) ? null : JsonSerializer.Deserialize<Routine>(r.GetString(14))), parameters);

    /// <summary>The family's routines, earliest in the day first.</summary>
    public IReadOnlyList<Chore> GetRoutines() => ReadChores("removed = 0 AND routine IS NOT NULL ORDER BY created").OrderBy(c => c.Routine!.Time ?? "99").ToList();

    /// <summary>How many times in a row a routine had been done before a day.</summary>
    /// <summary>How many times in a row it was done before day. Days away on holiday don't count either way.</summary>
    private static int StreakBefore(Chore routine, DateOnly day, IReadOnlySet<DateOnly> done, Func<DateOnly, bool> away)
    {
        if (done.Count == 0) return 0;
        var (streak, first) = (0, done.Min());
        for (var d = day.AddDays(-1); d >= first; d = d.AddDays(-1))
        {
            if (!IsDue(routine, d) || away(d)) continue;
            if (!done.Contains(d)) break;
            streak++;
        }
        return streak;
    }

    private static readonly IReadOnlySet<DateOnly> Never = new HashSet<DateOnly>();

    /// <summary>Someone ticks their routine off for a day (or takes the tick back), with any extra their streak earns. Null when it isn't theirs that day.</summary>
    public RoutineTick? ToggleRoutine(string id, DateOnly day, string memberId)
    {
        if (GetChoresFor(day).FirstOrDefault(c => c.Id == id && c.Routine is not null && c.MemberId == memberId) is not { } routine) return null;
        if (RemoveEarned(id, day, memberId)) return new RoutineTick(false);
        var streak = routine.Streak + 1;
        var (extra, treat) = StreakEarns(routine, streak);
        Execute("INSERT INTO chore_done(chore_id, day, member_id, points, at, treat, extra) VALUES($id, $day, $member, $points, $now, $treat, $extra)",
            ("$id", id), ("$day", DayKey(day)), ("$member", memberId), ("$points", routine.Points + extra), ("$now", Now()), ("$treat", treat), ("$extra", extra));
        CorrectStreak(routine, day, memberId, done: true);
        return new RoutineTick(true, streak, extra, treat);
    }

    /// <summary>What doing a routine this many times in a row earns on top.</summary>
    private static (int Extra, string? Treat) StreakEarns(Chore routine, int streak)
    {
        var reached = streak == 0 ? [] : (routine.Routine!.Streaks ?? []).Where(s => streak % s.Times == 0).ToList();
        var treat = string.Join(", ", reached.Select(s => s.Treat).OfType<string>());
        return (reached.Sum(s => s.Points), treat.Length > 0 ? treat : null);
    }

    /// <summary>A day was ticked off or taken back, so the days after it in that streak may earn something else.</summary>
    private void CorrectStreak(Chore routine, DateOnly day, string memberId, bool done)
    {
        var days = Query("SELECT day FROM chore_done WHERE chore_id = $id AND member_id = $member", r => DateOnly.ParseExact(r.GetString(0), "yyyy-MM-dd", CultureInfo.InvariantCulture),
            ("$id", routine.Id), ("$member", memberId)).ToHashSet();
        if (days.Count == 0 || !IsDue(routine, day)) return;
        var away = Family.Holiday.Days(_store);
        var with = StreakBefore(routine, day, days, away) + 1;
        var (was, now) = done ? (0, with) : (with, 0);
        var last = days.Max();
        for (var d = day.AddDays(1); d <= last; d = d.AddDays(1))
        {
            if (!IsDue(routine, d) || away(d)) continue;
            if (!days.Contains(d)) break;
            var (before, after) = (StreakEarns(routine, ++was), StreakEarns(routine, ++now));
            if (before == after) continue;
            // A treat they've had already stays had when nothing about it changed.
            Execute("UPDATE chore_done SET points = points - extra + $extra, extra = $extra, treat = CASE WHEN $same THEN treat ELSE $treat END WHERE chore_id = $id AND day = $day AND member_id = $member",
                ("$extra", after.Extra), ("$same", before.Treat == after.Treat), ("$treat", after.Treat), ("$id", routine.Id), ("$day", DayKey(d)), ("$member", memberId));
        }
    }

    /// <summary>Chores made before, removed ones too, newest first: to make one again without typing it all.</summary>
    public IReadOnlyList<Chore> ChoresMade() => ReadChores("forgotten = 0 AND routine IS NULL ORDER BY created DESC").DistinctBy(c => c.Title.ToLowerInvariant()).Take(60).ToList();

    /// <summary>Stops offering a chore to make again, with any others of its name. One still on the chores page stays there, and so do its points.</summary>
    public bool ForgetMade(string id)
    {
        if (ReadChores("id = $id", ("$id", id)).FirstOrDefault() is not { } chore) return false;
        foreach (var same in ReadChores("forgotten = 0").Where(c => c.Title.Equals(chore.Title, StringComparison.OrdinalIgnoreCase)))
            Execute("UPDATE chores SET forgotten = 1 WHERE id = $id", ("$id", same.Id));
        return true;
    }

    private static bool IsDue(Chore chore, DateOnly day)
    {
        if (chore.Repeat == "daily" || chore.Anytime) return true;
        if (chore.Repeat == "weekly") return chore.Days?.Contains((int)day.DayOfWeek) == true;
        if (!DateOnly.TryParseExact(chore.DueDay, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var first)) return false;
        // The 31st is the last day of a shorter month.
        var sameDay = day.Day == Math.Min(first.Day, DateTime.DaysInMonth(day.Year, day.Month));
        return day == first || (day > first && chore.Repeat switch
        {
            "fortnightly" => (day.DayNumber - first.DayNumber) % 14 == 0,
            "monthly" => sameDay,
            "yearly" => sameDay && day.Month == first.Month,
            _ => false,
        });
    }

    /// <summary>The first day of the week (a Monday), two weeks, month or year a day is in, the same ones people take turns by.</summary>
    private static DateOnly PeriodStart(string repeat, DateOnly day) => repeat switch
    {
        "fortnightly" => day.AddDays(-(day.DayNumber % 14)),
        "monthly" => new DateOnly(day.Year, day.Month, 1),
        "yearly" => new DateOnly(day.Year, 1, 1),
        _ => day.AddDays(-(day.DayNumber % 7)),
    };

    /// <summary>What a chore is picked up for: a day, until it's done, or its next time this week, two weeks, month or year.</summary>
    private static string PickKey(Chore chore, DateOnly day) =>
        chore.Times is not null ? $"from {DayKey(PeriodStart(chore.Repeat, day))}" : chore.Anytime ? "anytime" : DayKey(day);

    /// <summary>The chores due on a day, with whether (and by whom) they were done.</summary>
    public IReadOnlyList<ChoreToday> GetChoresFor(DateOnly day)
    {
        // Away on holiday: nothing to do, and nothing late.
        var away = Family.Holiday.Days(_store);
        if (away(day)) return [];
        var done = Query("SELECT chore_id, member_id FROM chore_done WHERE day = $day ORDER BY at", r => (Id: r.GetString(0), Member: NullableString(r, 1)), ("$day", DayKey(day))).ToLookup(d => d.Id, d => d.Member);
        var gone = Query("SELECT d.chore_id FROM chore_done d JOIN chores c ON c.id = d.chore_id WHERE c.repeat = 'anytime' AND d.day <> $day", r => r.GetString(0), ("$day", DayKey(day))).ToHashSet();
        var pickers = Query("SELECT chore_id, member_id, day FROM chore_pickers WHERE day = $day OR day = 'anytime' OR day LIKE 'from %'", r => (Id: r.GetString(0), Member: r.GetString(1), Day: r.GetString(2)), ("$day", DayKey(day))).ToLookup(p => (p.Id, p.Day), p => p.Member);
        var otherDays = Query("SELECT DISTINCT d.chore_id, d.day FROM chore_done d JOIN chores c ON c.id = d.chore_id WHERE c.times IS NOT NULL AND d.day <> $day",
            r => (Id: r.GetString(0), Day: DateOnly.ParseExact(r.GetString(1), "yyyy-MM-dd", CultureInfo.InvariantCulture)), ("$day", DayKey(day))).ToLookup(d => d.Id, d => d.Day);
        var family = new Lazy<List<string>>(() => _store?.GetMembers().Select(m => m.GrevId).ToList() ?? []);
        var routinesDone = new Lazy<Dictionary<(string, string), IReadOnlySet<DateOnly>>>(() => Query("SELECT d.chore_id, d.member_id, d.day FROM chore_done d JOIN chores c ON c.id = d.chore_id WHERE c.routine IS NOT NULL AND d.member_id IS NOT NULL",
            r => (Id: r.GetString(0), Member: r.GetString(1), Day: DateOnly.ParseExact(r.GetString(2), "yyyy-MM-dd", CultureInfo.InvariantCulture)))
            .GroupBy(d => (d.Id, d.Member)).ToDictionary(g => g.Key, g => (IReadOnlySet<DateOnly>)g.Select(d => d.Day).ToHashSet()));
        int Before(Chore c) => c.Times is null ? 0 : otherDays[c.Id].Count(d => PeriodStart(c.Repeat, d) == PeriodStart(c.Repeat, day));
        return ReadChores("removed = 0 ORDER BY created").Select(c => (Chore: c, Before: Before(c)))
            .Where(x => IsDue(x.Chore, day) && !gone.Contains(x.Chore.Id) && (x.Chore.Times is not { } times || x.Before < times || done.Contains(x.Chore.Id))).SelectMany<(Chore Chore, int Before), ChoreToday>(x =>
        {
            var c = x.Chore;
            if (c.Routine is not null)
                return (c.People ?? (c.MemberId is { } one ? [one] : family.Value)).Select(who =>
                {
                    var did = done[c.Id].Contains(who);
                    return new ChoreToday(c with { MemberId = who, People = null, Share = null }, did, did ? [who] : [], [], 0)
                    {
                        Streak = StreakBefore(c, day, routinesDone.Value.GetValueOrDefault((c.Id, who), Never), away) + (did ? 1 : 0),
                    };
                });
            var member = c.Rota is { Count: > 0 } ? WhoseTurn(c.Rota, c.Repeat, day) : c.MemberId;
            return [new ChoreToday(c with { MemberId = member }, done.Contains(c.Id), done[c.Id].OfType<string>().ToList(), c.People ?? (member is null ? pickers[(c.Id, PickKey(c, day))].ToList() : []), x.Before)];
        }).ToList();
    }

    /// <summary>Someone picks up a chore that's anyone's, or puts it back. With only one person on it, the last to pick it up has it.</summary>
    public void PickChore(ChoreToday chore, DateOnly day, string memberId)
    {
        var key = PickKey(chore, day);
        var had = chore.Pickers.Contains(memberId);
        Execute("DELETE FROM chore_pickers WHERE chore_id = $id AND day = $day AND ($all OR member_id = $member)",
            ("$id", chore.Id), ("$day", key), ("$all", chore.Share is null), ("$member", memberId));
        if (!had) Execute("INSERT INTO chore_pickers(chore_id, day, member_id) VALUES($id, $day, $member)", ("$id", chore.Id), ("$day", key), ("$member", memberId));
    }

    /// <summary>Ticks a chore for a day (or un-ticks it). Points go to whoever did it, or whose job or turn it was.</summary>
    /// <param name="points">What each of them gets, when they choose.</param>
    public bool ToggleChore(string id, DateOnly day, IReadOnlyList<string>? who = null, IReadOnlyList<int>? points = null)
    {
        if (Execute("DELETE FROM chore_done WHERE chore_id = $id AND day = $day", ("$id", id), ("$day", DayKey(day))) > 0) return false;
        if (GetChoresFor(day).FirstOrDefault(c => c.Id == id) is not { } chore) return false;
        var doers = who is { Count: > 0 } ? who : chore.MemberId is not null ? [chore.MemberId] : chore.Pickers;
        for (var i = 0; i < Math.Max(1, doers.Count); i++)
        {
            // Split points that don't divide go to the first ones.
            var earned = chore.Share switch
            {
                "split" when doers.Count > 0 => chore.Points / doers.Count + (i < chore.Points % doers.Count ? 1 : 0),
                "choose" when points is not null => points[i],
                _ => chore.Points,
            };
            Execute("INSERT INTO chore_done(chore_id, day, member_id, points, at, treat) VALUES($id, $day, $member, $points, $now, $treat)",
                ("$id", id), ("$day", DayKey(day)), ("$member", doers.ElementAtOrDefault(i)), ("$points", earned), ("$now", Now()), ("$treat", chore.Treat));
        }
        // The next time is anyone's again.
        if (chore.Times is not null) Execute("DELETE FROM chore_pickers WHERE chore_id = $id AND day = $day", ("$id", id), ("$day", PickKey(chore, day)));
        return true;
    }

    public IReadOnlyList<PointsTotal> GetPoints(DateOnly from, DateOnly to) => Query("""
        SELECT member_id, SUM(points), COUNT(*) FROM chore_done
        WHERE member_id IS NOT NULL AND day >= $from AND day <= $to GROUP BY member_id ORDER BY SUM(points) DESC
        """, r => new PointsTotal(r.GetString(0), r.GetInt32(1), r.GetInt32(2)),
        ("$from", from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)), ("$to", to.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));

    /// <summary>What someone's points are for, newest first, removed chores included.</summary>
    public IReadOnlyList<EarnedPoints> GetEarned(string memberId, DateOnly from, DateOnly to) => Query("""
        SELECT d.chore_id, d.day, COALESCE(c.title, 'A removed chore'), d.points FROM chore_done d LEFT JOIN chores c ON c.id = d.chore_id
        WHERE d.member_id = $member AND d.day >= $from AND d.day <= $to ORDER BY d.day DESC, d.at DESC
        """, r => new EarnedPoints(r.GetString(0), r.GetString(1), r.GetString(2), r.GetInt32(3)),
        ("$member", memberId), ("$from", DayKey(from)), ("$to", DayKey(to)));

    /// <summary>Takes back what someone earned for a chore on a day, as if they hadn't done it.</summary>
    public bool RemoveEarned(string choreId, DateOnly day, string memberId)
    {
        if (Execute("DELETE FROM chore_done WHERE chore_id = $id AND day = $day AND member_id = $member",
            ("$id", choreId), ("$day", DayKey(day)), ("$member", memberId)) == 0) return false;
        if (ReadChores("id = $id AND routine IS NOT NULL", ("$id", choreId)).FirstOrDefault() is { } routine) CorrectStreak(routine, day, memberId, done: false);
        return true;
    }

    /// <summary>Treats earned and not had yet, oldest first.</summary>
    public IReadOnlyList<OwedTreat> GetTreats() => Query("""
        SELECT d.chore_id, d.day, c.title, d.treat, d.member_id FROM chore_done d JOIN chores c ON c.id = d.chore_id
        WHERE d.treat IS NOT NULL AND d.member_id IS NOT NULL ORDER BY d.day, d.at
        """, r => new OwedTreat(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4)));

    public bool GiveTreat(string choreId, DateOnly day, string memberId) => Execute(
        "UPDATE chore_done SET treat = NULL WHERE chore_id = $id AND day = $day AND member_id = $member AND treat IS NOT NULL",
        ("$id", choreId), ("$day", DayKey(day)), ("$member", memberId)) > 0;

    // ---- meals ------------------------------------------------------------------------------------

    public IReadOnlyList<MealEntry> GetMeals(DateOnly from, int days) => Query(
        "SELECT day, slot, text, made FROM meals WHERE day >= $from AND day < $to ORDER BY day",
        r => new MealEntry(r.GetString(0), r.GetString(1), r.GetString(2), r.GetInt32(3) != 0),
        ("$from", from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
        ("$to", from.AddDays(days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));

    public void SetMeal(DateOnly day, string slot, string? text)
    {
        var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (string.IsNullOrWhiteSpace(text)) Execute("DELETE FROM meals WHERE day = $day AND slot = $slot", ("$day", key), ("$slot", slot));
        else Execute("INSERT INTO meals(day, slot, text) VALUES($day, $slot, $text) ON CONFLICT(day, slot) DO UPDATE SET text = excluded.text, made = 0",
            ("$day", key), ("$slot", slot), ("$text", text.Trim()));
    }

    /// <summary>It's been cooked, so it needs nothing more.</summary>
    public void MealMade(DateOnly day, string slot) => Execute("UPDATE meals SET made = 1 WHERE day = $day AND slot = $slot", ("$day", DayKey(day)), ("$slot", slot));

    /// <summary>A recipe has a new name, so the meals planned with it do too.</summary>
    public void RenameMeal(string from, string to) => Execute("UPDATE meals SET text = $to WHERE text = $from COLLATE NOCASE", ("$from", from), ("$to", to));

    /// <summary>A member was removed: their chores become family chores; history keeps no name.</summary>
    /// <summary>
    /// Adds an item to a list found by name (the shopping list when no name is given, made if missing), unless the
    /// list already has it open. Used by household commands, the kitchen inventory and the AI agent.
    /// </summary>
    /// <param name="memberId">Who it was added by.</param>
    /// <param name="viewer">Who is unlocked: the only one whose private lists can be found by name.</param>
    public (FamilyList List, bool Added) AddToListByName(string? listName, string text, string? memberId, string? viewer = null)
    {
        // A list asked for by name may be the member's own private one; everyday shopping always goes on the shared list.
        var lists = GetLists(string.IsNullOrWhiteSpace(listName) ? null : viewer);
        var wanted = string.IsNullOrWhiteSpace(listName) ? "Shopping" : listName.Trim();
        var list = FindList(lists, wanted) ?? (string.IsNullOrWhiteSpace(listName) ? lists.FirstOrDefault(l => l.Icon == "🛒") : null)
                   ?? AddList(wanted.Length > 40 ? wanted[..40] : wanted, string.IsNullOrWhiteSpace(listName) ? "🛒" : "📝");
        var clean = text.Trim();
        if (GetItems(list.Id).Any(i => !i.Done && string.Equals(i.Text, clean, StringComparison.OrdinalIgnoreCase))) return (list, false);
        AddItem(list.Id, clean, memberId);
        return (list, true);
    }

    private static FamilyList? FindList(IReadOnlyList<FamilyList> lists, string wanted) => lists.FirstOrDefault(l => string.Equals(l.Name, wanted, StringComparison.OrdinalIgnoreCase))
        ?? lists.FirstOrDefault(l => l.Name.Contains(wanted, StringComparison.OrdinalIgnoreCase) || wanted.Contains(l.Name, StringComparison.OrdinalIgnoreCase));

    /// <summary>The shopping list's id, if there is one.</summary>
    public string? ShoppingListId() => GetLists() is var lists && (FindList(lists, "Shopping") ?? lists.FirstOrDefault(l => l.Icon == "🛒")) is { } list ? list.Id : null;

    /// <summary>What's still to buy.</summary>
    public IEnumerable<string> ShoppingList() => GetLists() is var lists && (FindList(lists, "Shopping") ?? lists.FirstOrDefault(l => l.Icon == "🛒")) is { } list
        ? GetItems(list.Id).Where(i => !i.Done).Select(i => i.Text) : [];

    public void ForgetMember(string memberId)
    {
        Execute("DELETE FROM lists WHERE private_to = $id", ("$id", memberId));
        foreach (var column in new[] { "rota", "people" })
            foreach (var (id, several) in Query($"SELECT id, {column} FROM chores WHERE {column} IS NOT NULL", r => (r.GetString(0), r.GetString(1))))
            {
                var left = several.Split(',').Where(m => m != memberId).ToList();
                Execute($"UPDATE chores SET {column} = $several, member_id = $member, share = CASE WHEN $member IS NULL THEN share END WHERE id = $id",
                    ("$id", id), ("$several", left.Count > 1 ? string.Join(',', left) : null), ("$member", left.Count == 1 ? left[0] : null));
            }
        Execute("UPDATE chores SET removed = 1 WHERE member_id = $id AND routine IS NOT NULL; UPDATE chores SET member_id = NULL WHERE member_id = $id; DELETE FROM chore_done WHERE member_id = $id; DELETE FROM chore_pickers WHERE member_id = $id; UPDATE list_items SET added_by = NULL WHERE added_by = $id; UPDATE list_items SET done_by = NULL WHERE done_by = $id;",
            ("$id", memberId));
    }
}
