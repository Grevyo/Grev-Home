using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Organiser;

public sealed record FamilyList(string Id, string Name, string Icon, int Open, int Done, bool Private = false);
public sealed record ListItem(string Id, string Text, bool Done, string? AddedBy, string? DoneBy, DateTimeOffset Created);
public sealed record Chore(string Id, string Title, string? MemberId, int Points, string Repeat, int? Weekday, string? DueDay, IReadOnlyList<string>? Rota = null, string? Treat = null);
/// <param name="Rota">Members who take turns (each day for a daily chore, each week for a weekly one); MemberId is whose turn it is.</param>
/// <param name="Treat">What it earns besides points, such as "Pick the film".</param>
/// <param name="Picked">It's anyone's, and MemberId picked it up for the day.</param>
/// <param name="DueDay">The day of a chore that's only done once.</param>
public sealed record ChoreToday(string Id, string Title, string? MemberId, int Points, string Repeat, int? Weekday, bool Done, string? DoneBy, IReadOnlyList<string>? Rota = null,
    string? Treat = null, bool Picked = false, string? DueDay = null);
public sealed record MealEntry(string Day, string Slot, string Text);
public sealed record PointsTotal(string MemberId, int Points, int Chores);
/// <summary>A treat someone earned and hasn't had yet.</summary>
public sealed record OwedTreat(string ChoreId, string Day, string Title, string Treat, string MemberId);
/// <summary>Shared family lists, chores with points, and the meal plan. All local, in SQLite.</summary>
public sealed class OrganiserService
{
    public static readonly string[] MealSlots = ["breakfast", "lunch", "dinner"];
    public static readonly string[] ChoreRepeats = ["once", "daily", "weekly"];

    private readonly string _connectionString;

    public OrganiserService(AgentOptions options)
    {
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(options.DataDirectory, "grevos.db"),
            Pooling = false,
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
                points INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (chore_id, day));
            CREATE TABLE IF NOT EXISTS meals (day TEXT NOT NULL, slot TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (day, slot));
            CREATE TABLE IF NOT EXISTS list_usual (
                list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE, key TEXT NOT NULL, text TEXT NOT NULL,
                times INTEGER NOT NULL, last TEXT NOT NULL, PRIMARY KEY (list_id, key));
            """);
        if (!Query("SELECT name FROM pragma_table_info('chores')", r => r.GetString(0)).Contains("rota"))
            Execute("ALTER TABLE chores ADD COLUMN rota TEXT NULL");
        Execute("CREATE TABLE IF NOT EXISTS chore_picked (chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE, day TEXT NOT NULL, member_id TEXT NOT NULL, PRIMARY KEY (chore_id, day))");
        using (var connection = Open())
        {
            Data.HomeStore.AddColumn(connection, "lists", "private_to", "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "chores", "treat", "TEXT NULL");
            Data.HomeStore.AddColumn(connection, "chores", "removed", "INTEGER NOT NULL DEFAULT 0"); // kept for the points it earned
            Data.HomeStore.AddColumn(connection, "chore_done", "treat", "TEXT NULL"); // until they've had it
        }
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

    public bool RemoveItem(string listId, string itemId) =>
        Execute("DELETE FROM list_items WHERE id = $id AND list_id = $list", ("$id", itemId), ("$list", listId)) > 0;

    public int ClearDone(string listId) => Execute("DELETE FROM list_items WHERE list_id = $list AND done = 1", ("$list", listId));

    // ---- chores -----------------------------------------------------------------------------------

    /// <summary>Adds a chore, or changes the one with this id.</summary>
    public Chore AddChore(string title, string? memberId, int points, string repeat, int? weekday, string? dueDay, IReadOnlyList<string>? rota = null, string? treat = null, string? id = null)
    {
        var turns = rota is { Count: > 1 } ? rota : null;
        var chore = new Chore(id ?? NewId(), title, turns is null ? memberId : null, points, repeat, repeat == "weekly" ? weekday : null, repeat == "once" ? dueDay : null, turns, treat);
        Execute("""
            INSERT INTO chores(id, title, member_id, points, repeat, weekday, due_day, created, rota, treat) VALUES($id, $title, $member, $points, $repeat, $weekday, $due, $now, $rota, $treat)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title, member_id = excluded.member_id, points = excluded.points,
                repeat = excluded.repeat, weekday = excluded.weekday, due_day = excluded.due_day, rota = excluded.rota, treat = excluded.treat
            """,
            ("$id", chore.Id), ("$title", chore.Title), ("$member", chore.MemberId), ("$points", chore.Points),
            ("$repeat", chore.Repeat), ("$weekday", chore.Weekday), ("$due", chore.DueDay), ("$now", Now()), ("$rota", turns is null ? null : string.Join(',', turns)), ("$treat", treat));
        return chore;
    }

    /// <summary>A chore from the calendar, added or changed; what has been done of it stays.</summary>
    public void KeepChore(string id, string title, string? memberId, int points, string repeat, DateOnly day) => Execute("""
        INSERT INTO chores(id, title, member_id, points, repeat, weekday, due_day, created) VALUES($id, $title, $member, $points, $repeat, $weekday, $due, $now)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, member_id = excluded.member_id, points = excluded.points,
            repeat = excluded.repeat, weekday = excluded.weekday, due_day = excluded.due_day, removed = 0,
            rota = CASE WHEN excluded.member_id IS NULL THEN rota END
        """, ("$id", id), ("$title", title), ("$member", memberId), ("$points", points), ("$repeat", repeat),
        ("$weekday", repeat == "weekly" ? (int)day.DayOfWeek : null), ("$due", repeat == "once" ? day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null), ("$now", Now()));

    /// <summary>Whose turn a rota chore is on a day: the next member each day (daily) or each week (weekly).</summary>
    public static string WhoseTurn(IReadOnlyList<string> rota, string repeat, DateOnly day) =>
        rota[(repeat == "weekly" ? day.DayNumber / 7 : day.DayNumber) % rota.Count];

    /// <summary>Takes a chore off the chores page. The points it earned stay.</summary>
    public bool RemoveChore(string id) => Execute("UPDATE chores SET removed = 1 WHERE id = $id AND removed = 0", ("$id", id)) > 0;

    public bool ChoreExists(string id) => Query("SELECT 1 FROM chores WHERE id = $id AND removed = 0", r => true, ("$id", id)).Count > 0;

    /// <summary>The chores due on a day, with whether (and by whom) they were done. Rota chores show whose turn it is.</summary>
    public IReadOnlyList<ChoreToday> GetChoresFor(DateOnly day)
    {
        var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return Query("""
            SELECT c.id, c.title, c.member_id, c.points, c.repeat, c.weekday, d.chore_id IS NOT NULL, d.member_id, c.rota, c.treat, p.member_id, c.due_day
            FROM chores c LEFT JOIN chore_done d ON d.chore_id = c.id AND d.day = $day LEFT JOIN chore_picked p ON p.chore_id = c.id AND p.day = $day
            WHERE c.removed = 0 AND (c.repeat = 'daily' OR (c.repeat = 'weekly' AND c.weekday = $weekday) OR (c.repeat = 'once' AND c.due_day = $day))
            ORDER BY c.created
            """, r =>
            {
                var rota = r.IsDBNull(8) ? null : r.GetString(8).Split(',', StringSplitOptions.RemoveEmptyEntries);
                var repeat = r.GetString(4);
                var member = rota is { Length: > 0 } ? WhoseTurn(rota, repeat, day) : NullableString(r, 2);
                var picked = member is null ? NullableString(r, 10) : null;
                return new ChoreToday(r.GetString(0), r.GetString(1), member ?? picked, r.GetInt32(3), repeat,
                    r.IsDBNull(5) ? null : r.GetInt32(5), r.GetBoolean(6), NullableString(r, 7), rota, NullableString(r, 9), picked is not null, NullableString(r, 11));
            },
            ("$day", key), ("$weekday", (int)day.DayOfWeek))
            .OrderBy(c => c.MemberId is null).ThenBy(c => c.MemberId, StringComparer.Ordinal).ToList();
    }

    /// <summary>Someone picks up a chore that's anyone's for a day, or puts it back.</summary>
    public void PickChore(string id, DateOnly day, string? memberId)
    {
        var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        Execute("DELETE FROM chore_picked WHERE chore_id = $id AND day = $day", ("$id", id), ("$day", key));
        if (memberId is not null) Execute("INSERT INTO chore_picked(chore_id, day, member_id) VALUES($id, $day, $member)", ("$id", id), ("$day", key), ("$member", memberId));
    }

    /// <summary>Ticks a chore for a day (or un-ticks it). Points go to whoever did it (or whose job or turn it was).</summary>
    public bool ToggleChore(string id, DateOnly day, string? memberId)
    {
        var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (Execute("DELETE FROM chore_done WHERE chore_id = $id AND day = $day", ("$id", id), ("$day", key)) > 0) return false;
        var assigned = memberId ?? GetChoresFor(day).FirstOrDefault(c => c.Id == id)?.MemberId;
        Execute("""
            INSERT INTO chore_done(chore_id, day, member_id, points, at, treat)
            SELECT id, $day, $member, points, $now, treat FROM chores WHERE id = $id
            """, ("$id", id), ("$day", key), ("$member", assigned), ("$now", Now()));
        return true;
    }

    public IReadOnlyList<PointsTotal> GetPoints(DateOnly from, DateOnly to) => Query("""
        SELECT member_id, SUM(points), COUNT(*) FROM chore_done
        WHERE member_id IS NOT NULL AND day >= $from AND day <= $to GROUP BY member_id ORDER BY SUM(points) DESC
        """, r => new PointsTotal(r.GetString(0), r.GetInt32(1), r.GetInt32(2)),
        ("$from", from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)), ("$to", to.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));

    /// <summary>Treats earned and not had yet, oldest first.</summary>
    public IReadOnlyList<OwedTreat> GetTreats() => Query("""
        SELECT d.chore_id, d.day, c.title, d.treat, d.member_id FROM chore_done d JOIN chores c ON c.id = d.chore_id
        WHERE d.treat IS NOT NULL AND d.member_id IS NOT NULL ORDER BY d.day, d.at
        """, r => new OwedTreat(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4)));

    public bool GiveTreat(string choreId, DateOnly day) => Execute("UPDATE chore_done SET treat = NULL WHERE chore_id = $id AND day = $day AND treat IS NOT NULL",
        ("$id", choreId), ("$day", day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))) > 0;

    // ---- meals ------------------------------------------------------------------------------------

    public IReadOnlyList<MealEntry> GetMeals(DateOnly from, int days) => Query(
        "SELECT day, slot, text FROM meals WHERE day >= $from AND day < $to ORDER BY day",
        r => new MealEntry(r.GetString(0), r.GetString(1), r.GetString(2)),
        ("$from", from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
        ("$to", from.AddDays(days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)));

    public void SetMeal(DateOnly day, string slot, string? text)
    {
        var key = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (string.IsNullOrWhiteSpace(text)) Execute("DELETE FROM meals WHERE day = $day AND slot = $slot", ("$day", key), ("$slot", slot));
        else Execute("INSERT INTO meals(day, slot, text) VALUES($day, $slot, $text) ON CONFLICT(day, slot) DO UPDATE SET text = excluded.text",
            ("$day", key), ("$slot", slot), ("$text", text.Trim()));
    }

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
        var list = lists.FirstOrDefault(l => string.Equals(l.Name, wanted, StringComparison.OrdinalIgnoreCase))
                   ?? lists.FirstOrDefault(l => l.Name.Contains(wanted, StringComparison.OrdinalIgnoreCase) || wanted.Contains(l.Name, StringComparison.OrdinalIgnoreCase))
                   ?? (string.IsNullOrWhiteSpace(listName) ? lists.FirstOrDefault(l => l.Icon == "🛒") : null)
                   ?? AddList(wanted.Length > 40 ? wanted[..40] : wanted, string.IsNullOrWhiteSpace(listName) ? "🛒" : "📝");
        var clean = text.Trim();
        if (GetItems(list.Id).Any(i => !i.Done && string.Equals(i.Text, clean, StringComparison.OrdinalIgnoreCase))) return (list, false);
        AddItem(list.Id, clean, memberId);
        return (list, true);
    }

    public void ForgetMember(string memberId)
    {
        Execute("DELETE FROM lists WHERE private_to = $id", ("$id", memberId));
        foreach (var (id, rota) in Query("SELECT id, rota FROM chores WHERE rota IS NOT NULL", r => (r.GetString(0), r.GetString(1))))
        {
            var left = rota.Split(',').Where(m => m != memberId).ToList();
            Execute("UPDATE chores SET rota = $rota, member_id = $member WHERE id = $id",
                ("$id", id), ("$rota", left.Count > 1 ? string.Join(',', left) : null), ("$member", left.Count == 1 ? left[0] : null));
        }
        Execute("UPDATE chores SET member_id = NULL WHERE member_id = $id; DELETE FROM chore_done WHERE member_id = $id; DELETE FROM chore_picked WHERE member_id = $id; UPDATE list_items SET added_by = NULL WHERE added_by = $id; UPDATE list_items SET done_by = NULL WHERE done_by = $id;",
            ("$id", memberId));
    }
}
