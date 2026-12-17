using System.Globalization;
using System.Security.Cryptography;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Family;

/// <summary>A piece of homework for one child: "Spellings, due Friday".</summary>
public sealed record Homework(string Id, string MemberId, string Subject, string Title, string Due, bool Done, DateTimeOffset Created);

/// <summary>A school holiday or a day off (half term, INSET day). From and To are dates, both included.</summary>
public sealed record SchoolBreak(string Id, string Title, string From, string To);

/// <summary>What a child has for lunch on a school day: a packed lunch, a school dinner or lunch at home.</summary>
public sealed record SchoolLunch(string MemberId, int Day, string Lunch);

/// <summary>What school is giving for lunch on a day.</summary>
public sealed record SchoolMenuDay(string Date, string Food);

/// <summary>
/// School life for the children: homework with due dates, packed lunch or school dinner on each weekday, and
/// the holidays and INSET days when there's no school (so Today doesn't say to pack bags or lunches).
/// </summary>
public sealed class SchoolService
{
    public static readonly string[] Subjects = ["Reading", "Spelling", "Maths", "English", "Science", "Topic", "Project", "Other"];
    public static readonly string[] LunchKinds = ["packed", "school", "home"];

    private readonly string _connectionString;
    private readonly TimeProvider _time;

    public SchoolService(AgentOptions options, TimeProvider? time = null)
    {
        _time = time ?? TimeProvider.System;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = true }.ToString();
        Execute("""
            CREATE TABLE IF NOT EXISTS homework (
                id TEXT PRIMARY KEY, member_id TEXT NOT NULL, subject TEXT NOT NULL, title TEXT NOT NULL, due TEXT NOT NULL,
                done INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS school_breaks (id TEXT PRIMARY KEY, title TEXT NOT NULL, from_day TEXT NOT NULL, to_day TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS school_lunches (member_id TEXT NOT NULL, day INTEGER NOT NULL, lunch TEXT NOT NULL, PRIMARY KEY (member_id, day));
            CREATE TABLE IF NOT EXISTS school_menu (day TEXT PRIMARY KEY, food TEXT NOT NULL);
            """);
        using var connection = Open();
        Data.HomeStore.AddColumn(connection, "homework", "done_on", "TEXT NULL");
    }

    private DateOnly Today => DateOnly.FromDateTime(_time.GetLocalNow().DateTime);
    private static string Key(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // ---- homework ------------------------------------------------------------------------------------

    /// <summary>Homework still to do, and what was done in the last week (so a tick can be undone).</summary>
    public IReadOnlyList<Homework> ListHomework(string? memberId = null) => Query(
        """
        SELECT id, member_id, subject, title, due, done, created FROM homework
        WHERE ($member IS NULL OR member_id = $member) AND (done = 0 OR due >= $since OR done_on >= $since)
        ORDER BY done, due, created
        """,
        r => new Homework(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetInt32(5) == 1,
            DateTimeOffset.Parse(r.GetString(6), CultureInfo.InvariantCulture)),
        ("$member", memberId), ("$since", Key(Today.AddDays(-7))));

    public Homework AddHomework(string memberId, string subject, string title, DateOnly due)
    {
        var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
        Execute("INSERT INTO homework(id, member_id, subject, title, due, created) VALUES ($id, $m, $s, $t, $d, $at)",
            ("$id", id), ("$m", memberId), ("$s", subject), ("$t", title), ("$d", Key(due)), ("$at", _time.GetUtcNow().ToString("O")));
        // Done homework more than a month old is tidied away.
        Execute("DELETE FROM homework WHERE done = 1 AND due < $old AND COALESCE(done_on, due) < $old", ("$old", Key(Today.AddDays(-30))));
        return ListHomework().First(h => h.Id == id);
    }

    public Homework? SetHomeworkDone(string id, bool done)
    {
        Execute("UPDATE homework SET done = $d, done_on = $on WHERE id = $id", ("$d", done ? 1 : 0), ("$on", done ? Key(Today) : null), ("$id", id));
        return Query("SELECT id, member_id, subject, title, due, done, created FROM homework WHERE id = $id",
            r => new Homework(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetInt32(5) == 1,
                DateTimeOffset.Parse(r.GetString(6), CultureInfo.InvariantCulture)), ("$id", id)).FirstOrDefault();
    }

    public bool RemoveHomework(string id) => Execute("DELETE FROM homework WHERE id = $id", ("$id", id)) > 0;

    /// <summary>Homework not done that is due on or before a day (late homework included).</summary>
    public IReadOnlyList<Homework> DueBy(DateOnly day) => ListHomework().Where(h => !h.Done && string.CompareOrdinal(h.Due, Key(day)) <= 0).ToList();

    // ---- holidays and days off -----------------------------------------------------------------------

    public IReadOnlyList<SchoolBreak> Breaks(DateOnly? from = null) => Query(
        "SELECT id, title, from_day, to_day FROM school_breaks WHERE to_day >= $today ORDER BY from_day",
        r => new SchoolBreak(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3)), ("$today", Key(from ?? Today)));

    public SchoolBreak AddBreak(string title, DateOnly from, DateOnly to)
    {
        var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
        Execute("INSERT INTO school_breaks(id, title, from_day, to_day) VALUES ($id, $t, $f, $to)", ("$id", id), ("$t", title), ("$f", Key(from)), ("$to", Key(to)));
        Execute("DELETE FROM school_breaks WHERE to_day < $old", ("$old", Key(Today.AddDays(-30))));
        return new SchoolBreak(id, title, Key(from), Key(to));
    }

    public bool RemoveBreak(string id) => Execute("DELETE FROM school_breaks WHERE id = $id", ("$id", id)) > 0;

    /// <summary>The holiday a day falls in, if any.</summary>
    public SchoolBreak? BreakOn(DateOnly day) => Query(
        "SELECT id, title, from_day, to_day FROM school_breaks WHERE from_day <= $d AND to_day >= $d ORDER BY from_day LIMIT 1",
        r => new SchoolBreak(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3)), ("$d", Key(day))).FirstOrDefault();

    /// <summary>A school day: Monday to Friday and not in a holiday.</summary>
    public bool IsSchoolDay(DateOnly day) => day.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday) && BreakOn(day) is null;

    // ---- lunches -------------------------------------------------------------------------------------

    public IReadOnlyList<SchoolLunch> Lunches() =>
        Query("SELECT member_id, day, lunch FROM school_lunches ORDER BY member_id, day", r => new SchoolLunch(r.GetString(0), r.GetInt32(1), r.GetString(2)));

    /// <summary>Sets one child's lunch on a weekday (1 Monday to 5 Friday); null clears it.</summary>
    public void SetLunch(string memberId, int day, string? lunch)
    {
        if (lunch is null) Execute("DELETE FROM school_lunches WHERE member_id = $m AND day = $d", ("$m", memberId), ("$d", day));
        else Execute("INSERT INTO school_lunches(member_id, day, lunch) VALUES ($m, $d, $l) ON CONFLICT(member_id, day) DO UPDATE SET lunch = $l",
            ("$m", memberId), ("$d", day), ("$l", lunch));
    }

    /// <summary>Who needs a packed lunch on a day (none on weekends and holidays).</summary>
    public IReadOnlyList<string> PackedLunchesOn(DateOnly day) => !IsSchoolDay(day) ? []
        : Lunches().Where(l => l.Day == (int)day.DayOfWeek && l.Lunch == "packed").Select(l => l.MemberId).ToList();

    /// <summary>School's menu from today on.</summary>
    public IReadOnlyList<SchoolMenuDay> Menu() => Query("SELECT day, food FROM school_menu WHERE day >= $today ORDER BY day",
        r => new SchoolMenuDay(r.GetString(0), r.GetString(1)), ("$today", Key(Today)));

    /// <summary>What school is giving on a day, when somebody has school dinners then; null otherwise.</summary>
    public string? MenuOn(DateOnly day) => !IsSchoolDay(day) || !Lunches().Any(l => l.Day == (int)day.DayOfWeek && l.Lunch == "school") ? null
        : Query("SELECT food FROM school_menu WHERE day = $d", r => r.GetString(0), ("$d", Key(day))).FirstOrDefault();

    /// <summary>Sets what's for lunch on some days; nothing clears a day. Old days are tidied away.</summary>
    public void SetMenu(IEnumerable<(DateOnly Day, string? Food)> days)
    {
        foreach (var (day, food) in days)
            if (string.IsNullOrWhiteSpace(food)) Execute("DELETE FROM school_menu WHERE day = $d", ("$d", Key(day)));
            else Execute("INSERT INTO school_menu(day, food) VALUES ($d, $f) ON CONFLICT(day) DO UPDATE SET food = $f", ("$d", Key(day)), ("$f", food.Trim()));
        Execute("DELETE FROM school_menu WHERE day < $old", ("$old", Key(Today.AddDays(-7))));
    }

    public void ForgetMember(string memberId) => Execute(
        "DELETE FROM homework WHERE member_id = $id; DELETE FROM school_lunches WHERE member_id = $id;", ("$id", memberId));

    private SqliteConnection Open() { var c = new SqliteConnection(_connectionString); c.Open(); return c; }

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
}
