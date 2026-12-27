using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Family;

/// <summary>
/// One household record: a note on the message board, a birthday or countdown, a contact, a piece of household
/// information, a reward, a bill, a medicine, a plant or a parcel. They share one table: what differs is which
/// fields each kind uses (see <see cref="RecordKinds"/>).
/// </summary>
public sealed record FamilyRecord(
    string Id, string Kind, string Title, string? Body, string? Date, string Repeat, double? Amount, string? MemberId,
    bool Pinned, bool Done, IReadOnlyDictionary<string, string> Extra, DateTimeOffset Created, DateTimeOffset Updated);

/// <summary>A reward a child spent points on.</summary>
public sealed record Redemption(string Id, string RewardId, string Reward, string MemberId, int Points, DateTimeOffset At);

/// <summary>A reward someone hasn't had yet, and how many times over. It comes from FromId, if someone was chosen.</summary>
public sealed record OwedReward(string MemberId, string Reward, int Count, string? FromId, IReadOnlyList<string> For);

/// <summary>Points earned from chores, spent on rewards and left to spend.</summary>
public sealed record PointsBalance(string MemberId, int Earned, int Spent, int Balance);

/// <summary>A medicine to take at a time today, by its record's id.</summary>
public sealed record Dose(string Id, string? MemberId, string Time, bool Taken);

public static class RecordKinds
{
    /// <summary>Kinds anyone can see on the screen.</summary>
    public static readonly string[] Open = ["note", "countdown", "contact", "info", "reward", "plant", "parcel", "recipe", "bin", "reminder", "bag", "alarm", "wish"];

    /// <summary>Kinds that stay hidden until an admin unlocks them with their PIN (money and health).</summary>
    public static readonly string[] Protected = ["bill", "medication"];

    public static readonly string[] Repeats = ["none", "weekly", "fortnightly", "monthly", "yearly"];

    /// <summary>Extra fields each kind may carry, and how long each may be.</summary>
    public static readonly IReadOnlyDictionary<string, string[]> ExtraFields = new Dictionary<string, string[]>
    {
        ["note"] = ["colour", "to", "private", "drawing", "voice", "seconds"], // private: the only member who sees it; drawing and voice: files in NoteMediaService
        ["countdown"] = ["emoji"],
        ["contact"] = ["phone", "email", "address", "role"],
        ["info"] = ["emoji"],
        ["reward"] = ["emoji"],
        ["plant"] = ["everyDays", "where"],
        ["parcel"] = ["carrier", "tracking"],
        ["recipe"] = ["emoji", "serves", "time", "method", "link", "photo"],
        ["bin"] = ["colour"],
        ["reminder"] = ["time", "emoji"],
        ["bag"] = ["days", "emoji"],
        ["alarm"] = ["time", "days", "emoji"],
        ["bill"] = ["provider", "account"],
        ["medication"] = ["dose", "times", "stock", "remind"], // remind: "08:00,20:00", when the screen says so
        ["wish"] = ["link", "price", "emoji"], // MemberId is whose wish; Done is bought (and boughtBy who), kept from them
    };

    public static bool IsKnown(string? kind) => kind is not null && (Open.Contains(kind) || Protected.Contains(kind));
    public static bool IsProtected(string? kind) => kind is not null && Protected.Contains(kind);
}

/// <summary>Household records (message board, countdowns, contacts, rewards, bills, medicines, plants, parcels).</summary>
public sealed class RecordsService
{
    private readonly string _connectionString;
    private readonly ConcurrentDictionary<string, DateTimeOffset> _unlocks = new();
    private readonly TimeProvider _time;

    /// <summary>How long an admin's unlock of bills and medicines lasts.</summary>
    public static readonly TimeSpan UnlockFor = TimeSpan.FromMinutes(10);

    public RecordsService(AgentOptions options, Organiser.OrganiserService organiser, TimeProvider? time = null)
    {
        _time = time ?? TimeProvider.System;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = Path.Combine(options.DataDirectory, "grevos.db"),
            Pooling = true,
        }.ToString();
        Execute("""
            CREATE TABLE IF NOT EXISTS records (
                id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT, day TEXT, repeat TEXT NOT NULL DEFAULT 'none',
                amount REAL, member_id TEXT, pinned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
                extra TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL, updated TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS records_kind ON records(kind);
            CREATE TABLE IF NOT EXISTS redemptions (
                id TEXT PRIMARY KEY, reward_id TEXT NOT NULL, reward TEXT NOT NULL, member_id TEXT NOT NULL, points INTEGER NOT NULL, at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS medicine_taken (record_id TEXT NOT NULL, day TEXT NOT NULL, time TEXT NOT NULL, at TEXT NOT NULL, counted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (record_id, day, time));
            CREATE TABLE IF NOT EXISTS reward_givers (member_id TEXT NOT NULL, reward TEXT NOT NULL COLLATE NOCASE, from_id TEXT NULL, PRIMARY KEY (member_id, reward));
            """);
        using (var connection = Open()) Data.HomeStore.AddColumn(connection, "redemptions", "owed", "INTEGER NOT NULL DEFAULT 0"); // those from before were given there and then
        // From when routines were kept here, and weren't in anyone's chores.
        foreach (var old in List("routine"))
        {
            organiser.SaveChore(new Organiser.Chore(old.Id, old.Title, 1, "daily", old.MemberId, Routine: new Organiser.Routine(
                (old.Body ?? "").Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries), old.Extra.GetValueOrDefault("emoji"),
                TimeOnly.TryParseExact(old.Extra.GetValueOrDefault("time"), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var at) ? at.ToString("HH:mm", CultureInfo.InvariantCulture) : null)));
            Remove(old.Id);
        }
    }

    // ---- unlocking bills and medicines ----------------------------------------------------------------

    /// <summary>Starts an unlock after an admin's PIN was checked. The token goes back in X-GrevOS-Unlock.</summary>
    public (string Token, DateTimeOffset Until) Unlock()
    {
        var now = _time.GetUtcNow();
        foreach (var (key, until) in _unlocks) if (until <= now) _unlocks.TryRemove(key, out _);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var expires = now + UnlockFor;
        _unlocks[token] = expires;
        return (token, expires);
    }

    public bool IsUnlocked(string? token) =>
        !string.IsNullOrEmpty(token) && _unlocks.TryGetValue(token, out var until) && until > _time.GetUtcNow();

    public void Lock(string? token) { if (token is not null) _unlocks.TryRemove(token, out _); }

    // ---- records --------------------------------------------------------------------------------------

    public IReadOnlyList<FamilyRecord> List(string kind) =>
        Query("SELECT * FROM records WHERE kind = $kind ORDER BY pinned DESC, done ASC, COALESCE(day, '9999') ASC, updated DESC", Map, ("$kind", kind));

    /// <summary>Whether a member (or, with null, the Family account) may see a record.</summary>
    /// <summary>A wish as someone sees it: whether it's bought, and by whom, is kept from whoever wished for it (and from
    /// the family screen, which they could be looking at).</summary>
    public static FamilyRecord AsSeenBy(FamilyRecord record, string? viewer) =>
        record.Kind == "wish" && (viewer is null || viewer == record.MemberId)
            ? record with { Done = false, Extra = record.Extra.Where(e => e.Key != "boughtBy").ToDictionary(e => e.Key, e => e.Value) }
            : record;

    public static bool VisibleTo(FamilyRecord record, string? viewer) => record.Extra.GetValueOrDefault("private") is not { } owner || owner == viewer;

    public FamilyRecord? Get(string id) => Query("SELECT * FROM records WHERE id = $id", Map, ("$id", id)).FirstOrDefault();

    public FamilyRecord Save(FamilyRecord record)
    {
        var now = _time.GetUtcNow();
        var existing = string.IsNullOrEmpty(record.Id) ? null : Get(record.Id);
        var id = existing?.Id ?? NewId();
        Execute("""
            INSERT INTO records(id, kind, title, body, day, repeat, amount, member_id, pinned, done, extra, created, updated)
            VALUES ($id, $kind, $title, $body, $day, $repeat, $amount, $member, $pinned, $done, $extra, $created, $updated)
            ON CONFLICT(id) DO UPDATE SET title = $title, body = $body, day = $day, repeat = $repeat, amount = $amount,
                member_id = $member, pinned = $pinned, done = $done, extra = $extra, updated = $updated
            """,
            ("$id", id), ("$kind", existing?.Kind ?? record.Kind), ("$title", record.Title), ("$body", record.Body), ("$day", record.Date),
            ("$repeat", record.Repeat), ("$amount", record.Amount), ("$member", record.MemberId), ("$pinned", record.Pinned ? 1 : 0),
            ("$done", record.Done ? 1 : 0), ("$extra", JsonSerializer.Serialize(record.Extra)),
            ("$created", (existing?.Created ?? now).ToString("O")), ("$updated", now.ToString("O")));
        return Get(id)!;
    }

    public bool Remove(string id)
    {
        // Redemptions keep their history (they hold the reward's name).
        Execute("DELETE FROM medicine_taken WHERE record_id = $id", ("$id", id));
        return Execute("DELETE FROM records WHERE id = $id", ("$id", id)) > 0;
    }

    /// <summary>
    /// Ticks something off. A repeating bill moves on to its next due date; a plant was just watered (its date
    /// becomes today); anything else is marked done (or not done again).
    /// </summary>
    public FamilyRecord? Complete(string id, DateOnly today)
    {
        if (Get(id) is not { } record) return null;
        if (record.Kind == "plant")
            return Save(record with { Date = Day(today) });
        if (record.Repeat != "none" && record.Date is not null && Parse(record.Date) is { } due && record.Kind is "bill" or "countdown")
            return Save(record with { Date = Day(Advance(due, record.Repeat)) });
        return Save(record with { Done = !record.Done });
    }

    /// <summary>The next time a date comes round: birthdays every year, bills every month, and so on.</summary>
    public static DateOnly NextOccurrence(DateOnly date, string repeat, DateOnly today)
    {
        if (repeat == "none") return date;
        var next = date;
        for (var guard = 0; next < today && guard < 2000; guard++) next = Advance(next, repeat);
        return next;
    }

    /// <summary>When a plant next needs water (or null when it has no schedule).</summary>
    public static DateOnly? PlantDue(FamilyRecord plant) =>
        plant.Date is not null && Parse(plant.Date) is { } watered &&
        plant.Extra.TryGetValue("everyDays", out var every) && int.TryParse(every, out var days) && days > 0
            ? watered.AddDays(days) : null;

    /// <summary>The date that matters for a record today: the next birthday, the next bill, when a plant needs water.</summary>
    public static DateOnly? DueOn(FamilyRecord record, DateOnly today) => record.Kind switch
    {
        "plant" => PlantDue(record),
        _ when record.Date is not null && Parse(record.Date) is { } d => NextOccurrence(d, record.Repeat, today),
        _ => null,
    };

    /// <summary>Things coming up in the next few days, for the home screen: countdowns, plants to water, parcels.</summary>
    public IReadOnlyList<(FamilyRecord Record, DateOnly Due)> ComingUp(DateOnly today, int days, bool includeProtected)
    {
        var kinds = includeProtected ? new[] { "countdown", "plant", "parcel", "bin", "reminder", "bill" } : ["countdown", "plant", "parcel", "bin", "reminder"];
        return kinds.SelectMany(List).Where(r => !r.Done)
            .Select(r => (Record: r, Due: DueOn(r, today)))
            .Where(x => x.Due is { } d && d <= today.AddDays(days) && (x.Record.Kind is "plant" or "bill" || d >= today))
            .Select(x => (x.Record, x.Due!.Value)).OrderBy(x => x.Item2).ToList();
    }

    /// <summary>What goes in the school bag (or swimming bag) on a day: PE kit on Mondays, a library book on Thursdays.</summary>
    public IReadOnlyList<FamilyRecord> BagFor(DateOnly day) =>
        List("bag").Where(b => !b.Done && b.Extra.TryGetValue("days", out var days) && days.Split(',').Contains(((int)day.DayOfWeek).ToString(CultureInfo.InvariantCulture))).ToList();

    /// <summary>The next bin collection: the day, and every bin going out that day.</summary>
    public (DateOnly Day, IReadOnlyList<FamilyRecord> Bins)? NextBins(DateOnly today)
    {
        var due = List("bin").Select(b => (Bin: b, Due: DueOn(b, today))).Where(x => x.Due is { } d && d >= today).ToList();
        if (due.Count == 0) return null;
        var day = due.Min(x => x.Due!.Value);
        return (day, due.Where(x => x.Due == day).Select(x => x.Bin).ToList());
    }

    // ---- medicines ------------------------------------------------------------------------------------

    /// <summary>Today's doses of the medicines with reminders. Says who for, never what: anyone at the screen can see it.</summary>
    public IReadOnlyList<Dose> Doses(DateOnly day)
    {
        var taken = Query("SELECT record_id, time FROM medicine_taken WHERE day = $day", r => (r.GetString(0), r.GetString(1)), ("$day", Day(day))).ToHashSet();
        return List("medication").SelectMany(m => (m.Extra.GetValueOrDefault("remind") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Select(time => new Dose(m.Id, m.MemberId, time, taken.Contains((m.Id, time))))).OrderBy(d => d.Time, StringComparer.Ordinal).ToList();
    }

    /// <summary>Ticks a dose as taken, or not after all, and counts how many are left. False when there's no such dose.</summary>
    public bool TakeDose(string id, DateOnly day, string time, bool taken)
    {
        if (Get(id) is not { Kind: "medication" } medicine || Doses(day).FirstOrDefault(d => d.Id == id && d.Time == time) is not { } dose) return false;
        if (dose.Taken == taken) return true;
        if (taken)
        {
            var left = CountDown(medicine, -1);
            Execute("INSERT INTO medicine_taken(record_id, day, time, at, counted) VALUES ($id, $day, $time, $at, $counted); DELETE FROM medicine_taken WHERE day < $old",
                ("$id", id), ("$day", Day(day)), ("$time", time), ("$at", _time.GetUtcNow().ToString("O")), ("$counted", left is null ? 0 : 1), ("$old", Day(day.AddDays(-60))));
            if (left is not null) Save(left);
            return true;
        }
        var counted = Query("SELECT counted FROM medicine_taken WHERE record_id = $id AND day = $day AND time = $time", r => r.GetInt32(0), ("$id", id), ("$day", Day(day)), ("$time", time)).FirstOrDefault();
        Execute("DELETE FROM medicine_taken WHERE record_id = $id AND day = $day AND time = $time", ("$id", id), ("$day", Day(day)), ("$time", time));
        if (counted == 1 && CountDown(medicine, 1) is { } back) Save(back);
        return true;
    }

    /// <summary>
    /// The medicine with one dose fewer (or more) left: "24" or "24 tablets", by the "2 tablets" its dose says. Null when that
    /// can't be counted, like a bottle, or 5ml of anything.
    /// </summary>
    private static FamilyRecord? CountDown(FamilyRecord medicine, int doses)
    {
        const string things = "tablets?|capsules?|pills?|sachets?|doses?|patch(?:es)?";
        var left = Regex.Match(medicine.Extra.GetValueOrDefault("stock") ?? "", $@"^(\d{{1,4}})(\s*(?:{things})?)$", RegexOptions.IgnoreCase);
        var dose = (medicine.Extra.GetValueOrDefault("dose") ?? "").Trim();
        var each = Regex.Match(dose, $@"^(\d{{1,2}})\s*(?:{things})?$", RegexOptions.IgnoreCase);
        if (!left.Success || (dose.Length > 0 && !each.Success)) return null;
        var now = int.Parse(left.Groups[1].Value, CultureInfo.InvariantCulture);
        var by = each.Success ? int.Parse(each.Groups[1].Value, CultureInfo.InvariantCulture) : 1;
        if (doses < 0 && now < by) return null;
        return medicine with { Extra = new Dictionary<string, string>(medicine.Extra) { ["stock"] = $"{now + doses * by}{left.Groups[2].Value}" } };
    }

    // ---- rewards --------------------------------------------------------------------------------------

    public IReadOnlyList<Redemption> Redemptions(string? memberId = null) => Query(
        "SELECT id, reward_id, reward, member_id, points, at FROM redemptions WHERE $member IS NULL OR member_id = $member ORDER BY at DESC LIMIT 100",
        r => new Redemption(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt32(4), DateTimeOffset.Parse(r.GetString(5), CultureInfo.InvariantCulture)),
        ("$member", memberId));

    /// <summary>Points ever earned from chores, minus points spent on rewards.</summary>
    public IReadOnlyList<PointsBalance> Balances(IEnumerable<string> memberIds)
    {
        var earned = Query("SELECT member_id, SUM(points) FROM chore_done WHERE member_id IS NOT NULL GROUP BY member_id",
            r => (r.GetString(0), r.GetInt32(1))).ToDictionary(x => x.Item1, x => x.Item2);
        var spent = Query("SELECT member_id, SUM(points) FROM redemptions GROUP BY member_id",
            r => (r.GetString(0), r.GetInt32(1))).ToDictionary(x => x.Item1, x => x.Item2);
        return memberIds.Select(id =>
        {
            var e = earned.GetValueOrDefault(id);
            var s = spent.GetValueOrDefault(id);
            return new PointsBalance(id, e, s, e - s);
        }).ToList();
    }

    /// <summary>Spends a member's points on a reward. Returns an error message when they don't have enough.</summary>
    public (Redemption? Redemption, string? Error) Redeem(string rewardId, string memberId)
    {
        if (Get(rewardId) is not { Kind: "reward" } reward) return (null, "That reward was not found.");
        var cost = (int)Math.Round(reward.Amount ?? 0);
        var balance = Balances([memberId])[0].Balance;
        if (cost > balance) return (null, $"That needs {cost} points. You have {balance}.");
        var name = reward.Extra.GetValueOrDefault("emoji") is { } emoji ? $"{emoji} {reward.Title}" : reward.Title;
        var redemption = new Redemption(NewId(), reward.Id, name, memberId, cost, _time.GetUtcNow());
        Execute("INSERT INTO redemptions(id, reward_id, reward, member_id, points, at, owed) VALUES ($id, $reward, $title, $member, $points, $at, 1)",
            ("$id", redemption.Id), ("$reward", reward.Id), ("$title", name), ("$member", memberId), ("$points", cost), ("$at", redemption.At.ToString("O")));
        return (redemption, null);
    }

    /// <summary>Takes back a redemption (a mistake): the points come back.</summary>
    public bool Undo(string redemptionId) => Execute("DELETE FROM redemptions WHERE id = $id", ("$id", redemptionId)) > 0;

    /// <summary>Every reward still to be given, whether it was bought with points or earned from a chore: the same one for the same person is stacked up.</summary>
    public IReadOnlyList<OwedReward> Owed(Organiser.OrganiserService organiser)
    {
        var givers = Query("SELECT member_id, reward, from_id FROM reward_givers", r => (Member: r.GetString(0), Reward: r.GetString(1), From: Text(r, "from_id")));
        return OwedOnes(organiser).GroupBy(o => (o.MemberId, o.Reward.ToUpperInvariant())).Select(g =>
        {
            var one = g.First();
            return new OwedReward(one.MemberId, one.Reward, g.Count(),
                givers.FirstOrDefault(x => x.Member == one.MemberId && string.Equals(x.Reward, one.Reward, StringComparison.OrdinalIgnoreCase)).From,
                g.Select(o => o.For).Distinct().ToList());
        }).ToList();
    }

    /// <summary>Someone was given a reward: takes the oldest one off.</summary>
    public bool Give(Organiser.OrganiserService organiser, string memberId, string reward)
    {
        if (OwedOnes(organiser).FirstOrDefault(o => o.MemberId == memberId && string.Equals(o.Reward, reward, StringComparison.OrdinalIgnoreCase)) is not { } owed) return false;
        return owed.Treat is { } treat ? organiser.GiveTreat(treat.ChoreId, Parse(treat.Day)!.Value, memberId)
            : Execute("UPDATE redemptions SET owed = 0 WHERE id = $id", ("$id", owed.Id)) > 0;
    }

    /// <summary>Chooses who a reward comes from. It's remembered for the next time they earn it.</summary>
    public void ComesFrom(string memberId, string reward, string? fromId) => Execute(
        "INSERT INTO reward_givers(member_id, reward, from_id) VALUES ($member, $reward, $from) ON CONFLICT(member_id, reward) DO UPDATE SET from_id = excluded.from_id",
        ("$member", memberId), ("$reward", reward), ("$from", fromId));

    private sealed record OwedOne(string? Id, Organiser.OwedTreat? Treat, string MemberId, string Reward, string For, string Day);

    /// <summary>Oldest first.</summary>
    private IEnumerable<OwedOne> OwedOnes(Organiser.OrganiserService organiser) =>
        organiser.GetTreats().Select(t => new OwedOne(null, t, t.MemberId, t.Treat.Trim(), t.Title, t.Day))
            .Concat(Query("SELECT id, member_id, reward, points, at FROM redemptions WHERE owed = 1 ORDER BY at", r => new OwedOne(r.GetString(0), null, r.GetString(1), r.GetString(2),
                $"{r.GetInt32(3)} points", Day(DateOnly.FromDateTime(DateTimeOffset.Parse(r.GetString(4), CultureInfo.InvariantCulture).LocalDateTime)))))
            .OrderBy(o => o.Day, StringComparer.Ordinal);

    public void ForgetMember(string memberId) =>
        Execute("DELETE FROM records WHERE json_extract(extra, '$.private') = $id; UPDATE records SET member_id = NULL WHERE member_id = $id; DELETE FROM redemptions WHERE member_id = $id; DELETE FROM reward_givers WHERE member_id = $id OR from_id = $id;", ("$id", memberId));

    // ---- helpers --------------------------------------------------------------------------------------

    private static DateOnly Advance(DateOnly d, string repeat) => repeat switch
    {
        "weekly" => d.AddDays(7),
        "fortnightly" => d.AddDays(14),
        "monthly" => d.AddMonths(1),
        "yearly" => d.AddYears(1),
        _ => d,
    };

    public static DateOnly? Parse(string? day) =>
        DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    public static string Day(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();

    private static FamilyRecord Map(SqliteDataReader r) => new(
        r.GetString(r.GetOrdinal("id")), r.GetString(r.GetOrdinal("kind")), r.GetString(r.GetOrdinal("title")),
        Text(r, "body"), Text(r, "day"), r.GetString(r.GetOrdinal("repeat")),
        r.IsDBNull(r.GetOrdinal("amount")) ? null : r.GetDouble(r.GetOrdinal("amount")), Text(r, "member_id"),
        r.GetInt32(r.GetOrdinal("pinned")) != 0, r.GetInt32(r.GetOrdinal("done")) != 0,
        JsonSerializer.Deserialize<Dictionary<string, string>>(r.GetString(r.GetOrdinal("extra"))) ?? [],
        DateTimeOffset.Parse(r.GetString(r.GetOrdinal("created")), CultureInfo.InvariantCulture),
        DateTimeOffset.Parse(r.GetString(r.GetOrdinal("updated")), CultureInfo.InvariantCulture));

    private static string? Text(SqliteDataReader r, string column)
    {
        var i = r.GetOrdinal(column);
        return r.IsDBNull(i) ? null : r.GetString(i);
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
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
}
