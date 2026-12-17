using System.Globalization;
using System.Security.Cryptography;
using GrevOS.Agent.Data;
using GrevOS.Agent.Organiser;
using Microsoft.Data.Sqlite;

namespace GrevOS.Agent.Kitchen;

/// <summary>Something the household keeps: in the fridge, freezer, cupboard or any other place.</summary>
/// <param name="Quantity">How many there are. With a pack size it counts what's in the packs: 2 packs of 16 tablets are 32.</param>
/// <param name="Min">When the quantity falls to this or below, the item goes on the shopping list.</param>
/// <param name="Expires">Use-by or best-before date (yyyy-MM-dd).</param>
/// <param name="FrozenOn">For the freezer: the day it went in (yyyy-MM-dd).</param>
/// <param name="PackSize">How many (or how much) each pack has, to count them as they're used.</param>
/// <param name="Pack">What it comes in: packs, bottles, tins.</param>
/// <param name="People">Who it's for, or null for the whole house.</param>
/// <param name="Emoji">A picture chosen for it, or null to show one that goes with its name.</param>
public sealed record StockItem(
    string Id, string Name, string Location, double Quantity, string Unit, double? Min, string? Expires,
    string? ExpiryKind, string? FrozenOn, string? Barcode, string? Notes, DateTimeOffset Updated,
    double? PackSize = null, string? Pack = null, IReadOnlyList<string>? People = null, string? Emoji = null)
{
    /// <summary>What buying this many adds: packs of it, unless it's already what's in them ("12 eggs", kept in sixes).</summary>
    public double WhenBought(double n) => PackSize is not { } size || (n >= size && n % size == 0) ? n : n * size;

    /// <summary>What "we used 2" takes away: what's in the packs, or whole ones of things that are measured.</summary>
    public double WhenUsed(double n) => PackSize is { } size && Unit is ("ml" or "g") ? n * size : n;
}

/// <summary>One change to the stock: used, added, wasted, ran out, counted.</summary>
public sealed record StockChange(string Id, string ItemId, string Name, double Change, double After, string Reason, string? MemberId, DateTimeOffset At);

public sealed record StockAdjustResult(StockItem Item, bool AddedToShopping);

/// <summary>Something the house does again and again: runs out of it on the same day of the week, or buys it every so often.</summary>
/// <param name="Text">"You usually run out on a Thursday", "You usually buy it every 7 days".</param>
/// <param name="Due">When it will probably be needed next, or null when it's already on the shopping list or there's plenty.</param>
public sealed record StockHabit(string ItemId, string Name, string Text, DateOnly? Due);

public sealed record StockSummary(int Items, int Low, int ExpiringSoon, int Expired, int WastedThisMonth, IReadOnlyList<string> FrequentlyUsed);

/// <summary>
/// The kitchen (and household) inventory. When something runs low it goes on the shopping list by itself, so
/// "we've run out of milk" both updates the stock and adds milk to the list.
/// </summary>
public sealed class InventoryService
{
    public static readonly string[] DefaultLocations = ["fridge", "freezer", "cupboard", "drinks", "toiletries", "baby", "cleaning", "laundry", "medicine", "pets"];
    public static readonly string[] Reasons = ["used", "added", "wasted", "out", "counted", "bought"];

    private readonly string _connectionString;
    private readonly OrganiserService organiser;

    public InventoryService(AgentOptions options, OrganiserService organiser)
    {
        this.organiser = organiser;
        Directory.CreateDirectory(options.DataDirectory);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(options.DataDirectory, "grevos.db"), Pooling = true }.ToString();
        Execute("""
            CREATE TABLE IF NOT EXISTS inventory (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL, quantity REAL NOT NULL, unit TEXT NOT NULL,
                min_quantity REAL NULL, expires TEXT NULL, expiry_kind TEXT NULL, frozen_on TEXT NULL, barcode TEXT NULL,
                notes TEXT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS inventory_log (
                id TEXT PRIMARY KEY, item_id TEXT NOT NULL, name TEXT NOT NULL, change REAL NOT NULL, after REAL NOT NULL,
                reason TEXT NOT NULL, member_id TEXT NULL, at TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS inventory_log_at ON inventory_log(at);
            """);
        using var connection = Open();
        HomeStore.AddColumn(connection, "inventory", "pack_size", "REAL NULL");
        HomeStore.AddColumn(connection, "inventory", "pack", "TEXT NULL");
        HomeStore.AddColumn(connection, "inventory", "people", "TEXT NULL"); // ids with commas between
        HomeStore.AddColumn(connection, "inventory", "emoji", "TEXT NULL");
    }

    public IReadOnlyList<StockItem> List(string? location = null) => location is null
        ? Query("SELECT * FROM inventory ORDER BY location, lower(name)", Map)
        : Query("SELECT * FROM inventory WHERE location = $l ORDER BY lower(name)", Map, ("$l", location));

    public StockItem? Get(string id) => Query("SELECT * FROM inventory WHERE id = $id", Map, ("$id", id)).FirstOrDefault();

    /// <summary>The places in use: the usual ones first, then any the family made.</summary>
    public IReadOnlyList<string> Locations() =>
        DefaultLocations.Concat(Query("SELECT DISTINCT location FROM inventory ORDER BY location", r => r.GetString(0)))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    /// <summary>Finds an item by what people call it: "milk" finds "Milk", "eggs" finds "Egg", "the bread" finds "Bread".</summary>
    public StockItem? Find(string name)
    {
        var wanted = Normalise(name);
        if (wanted.Length == 0) return null;
        var all = List();
        return all.FirstOrDefault(i => Normalise(i.Name) == wanted) ?? all.FirstOrDefault(i => IsKindOf(i.Name, name)) ?? all.FirstOrDefault(i => IsKindOf(name, i.Name));
    }

    /// <summary>Whether buying one thing is what was on the list: "Semi-skimmed milk" for "Milk", but not "Milk" for "Oat milk".</summary>
    public static bool Satisfies(string bought, string listed) => Normalise(bought) == Normalise(listed) || IsKindOf(bought, listed);

    /// <summary>"Olive oil" is a kind of "oil". "Toilet roll" isn't, and nor is "peanut butter" a kind of "butter".</summary>
    private static bool IsKindOf(string name, string of)
    {
        static HashSet<string> Words(string text) => Normalise(text).Split([' ', '-'], StringSplitOptions.RemoveEmptyEntries).Select(Normalise).ToHashSet();
        var (words, wanted) = (Words(name), Words(of));
        return wanted.Count > 0 && wanted.IsSubsetOf(words) && !words.Except(wanted).Any(Ingredients.SomethingElse.Contains);
    }

    public StockItem Save(StockItem item, string? memberId)
    {
        var existing = string.IsNullOrEmpty(item.Id) ? null : Get(item.Id);
        var saved = item with { Id = existing?.Id ?? NewId(), Updated = DateTimeOffset.UtcNow };
        Execute("""
            INSERT INTO inventory(id, name, location, quantity, unit, min_quantity, expires, expiry_kind, frozen_on, barcode, notes, created, updated, pack_size, pack, people, emoji)
            VALUES($id, $name, $loc, $q, $unit, $min, $exp, $kind, $frozen, $barcode, $notes, $now, $now, $size, $pack, $people, $emoji)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, location = excluded.location, quantity = excluded.quantity,
                unit = excluded.unit, min_quantity = excluded.min_quantity, expires = excluded.expires, expiry_kind = excluded.expiry_kind,
                frozen_on = excluded.frozen_on, barcode = excluded.barcode, notes = excluded.notes, updated = excluded.updated,
                pack_size = excluded.pack_size, pack = excluded.pack, people = excluded.people, emoji = excluded.emoji
            """, ("$id", saved.Id), ("$name", saved.Name), ("$loc", saved.Location), ("$q", saved.Quantity), ("$unit", saved.Unit),
            ("$min", saved.Min), ("$exp", saved.Expires), ("$kind", saved.ExpiryKind), ("$frozen", saved.FrozenOn), ("$barcode", saved.Barcode),
            ("$notes", saved.Notes), ("$now", saved.Updated.ToString("O")),
            ("$size", saved.PackSize), ("$pack", saved.Pack), ("$people", saved.People is { Count: > 0 } people ? string.Join(',', people) : null), ("$emoji", saved.Emoji));
        var change = saved.Quantity - (existing?.Quantity ?? 0);
        if (existing is null || Math.Abs(change) > 1e-9) Log(saved, change, existing is null ? "added" : "counted", memberId);
        return saved;
    }

    public bool Remove(string id) => Execute("DELETE FROM inventory WHERE id = $id", ("$id", id)) > 0;

    /// <summary>
    /// Changes the quantity (negative: used or wasted; "out": none left). When it falls to the minimum, or runs out,
    /// the item goes on the shopping list (once).
    /// </summary>
    public StockAdjustResult Adjust(string id, double change, string reason, string? memberId)
    {
        var item = Get(id) ?? throw new KeyNotFoundException(id);
        var after = reason == "out" ? 0 : Math.Max(0, Math.Round(item.Quantity + change, 3));
        var updated = item with { Quantity = after, Updated = DateTimeOffset.UtcNow };
        Execute("UPDATE inventory SET quantity = $q, updated = $now WHERE id = $id", ("$q", after), ("$now", updated.Updated.ToString("O")), ("$id", id));
        Log(updated, after - item.Quantity, reason, memberId);
        var low = after <= 0 || (item.Min is { } min && after <= min);
        var wasAboveLow = item.Quantity > 0 && (item.Min is not { } m || item.Quantity > m);
        var added = false;
        if (low && (wasAboveLow || reason == "out")) added = organiser.AddToListByName(null, item.Name, memberId).Added;
        return new StockAdjustResult(updated, added);
    }

    /// <summary>"We've run out of milk": marks it as none left (adding it to the stock list if it wasn't there) and puts it on the shopping list.</summary>
    public (StockItem? Item, bool AddedToShopping) RunOut(string name, string? memberId)
    {
        var item = Find(name);
        if (item is null)
        {
            var added = organiser.AddToListByName(null, Capitalise(name.Trim()), memberId).Added;
            return (null, added);
        }
        var result = Adjust(item.Id, 0, "out", memberId);
        if (!result.AddedToShopping) organiser.AddToListByName(null, item.Name, memberId);
        return (result.Item, true);
    }

    /// <summary>A shopping trip: adds to the stock (making the item if it is new, in the cupboard unless told otherwise).</summary>
    public StockItem Bought(string name, double quantity, string? location, string? memberId)
    {
        // "Soya milk" isn't more of the "Milk" that's here; "Milk" is more of "Green milk" only when that's the one milk there is.
        var wanted = Normalise(name);
        var like = List().Where(i => Normalise(i.Name) == wanted || IsKindOf(i.Name, name)).ToList();
        if ((like.FirstOrDefault(i => Normalise(i.Name) == wanted) ?? (like.Count == 1 ? like[0] : null)) is { } item)
        {
            return Adjust(item.Id, item.WhenBought(quantity), "bought", memberId).Item;
        }
        return Save(new StockItem("", Capitalise(name.Trim()), location ?? GuessLocation(name), quantity, "", null, null, null,
            location == "freezer" ? DateOnly.FromDateTime(DateTime.Today).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null, null, null, DateTimeOffset.UtcNow), memberId);
    }

    public IReadOnlyList<StockChange> History(int limit = 50, string? itemId = null) => itemId is null
        ? Query("SELECT * FROM inventory_log ORDER BY at DESC LIMIT $n", MapChange, ("$n", limit))
        : Query("SELECT * FROM inventory_log WHERE item_id = $id ORDER BY at DESC LIMIT $n", MapChange, ("$id", itemId), ("$n", limit));

    /// <summary>Items whose date is within <paramref name="days"/> days (or already past), soonest first.</summary>
    public IReadOnlyList<StockItem> Expiring(int days, DateOnly today)
    {
        var limit = today.AddDays(days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return Query("SELECT * FROM inventory WHERE expires IS NOT NULL AND expires <= $limit AND quantity > 0 ORDER BY expires", Map, ("$limit", limit));
    }

    public StockSummary Summary(DateOnly today)
    {
        var all = List();
        var soon = today.AddDays(3);
        var monthStart = new DateTime(today.Year, today.Month, 1, 0, 0, 0, DateTimeKind.Utc).ToString("O");
        var expiring = all.Where(i => i.Quantity > 0 && ParseDay(i.Expires) is { } d && d <= soon).ToList();
        return new StockSummary(
            all.Count,
            all.Count(i => i.Quantity <= 0 || (i.Min is { } m && i.Quantity <= m)),
            expiring.Count(i => ParseDay(i.Expires) >= today),
            expiring.Count(i => ParseDay(i.Expires) < today),
            Query("SELECT COUNT(*) FROM inventory_log WHERE reason = 'wasted' AND at >= $from", r => r.GetInt32(0), ("$from", monthStart))[0],
            Query("SELECT name FROM inventory_log WHERE reason IN ('used','out','bought') GROUP BY lower(name) ORDER BY COUNT(*) DESC LIMIT 8", r => r.GetString(0)));
    }

    /// <summary>A rough guess at when it will run out, from how fast it was used over the last 60 days.</summary>
    public DateOnly? PredictRunOut(string id, DateOnly today)
    {
        var item = Get(id);
        if (item is null || item.Quantity <= 0) return null;
        var since = DateTimeOffset.UtcNow.AddDays(-60).ToString("O");
        var used = Query("SELECT COALESCE(SUM(-change), 0), MIN(at) FROM inventory_log WHERE item_id = $id AND change < 0 AND reason IN ('used','out') AND at >= $since",
            r => (r.GetDouble(0), r.IsDBNull(1) ? null : r.GetString(1)), ("$id", id), ("$since", since)).First();
        if (used.Item1 <= 0 || used.Item2 is null || !DateTimeOffset.TryParse(used.Item2, CultureInfo.InvariantCulture, DateTimeStyles.None, out var first)) return null;
        var days = Math.Max(1, (DateTimeOffset.UtcNow - first).TotalDays);
        var perDay = used.Item1 / days;
        return perDay <= 0 ? null : today.AddDays((int)Math.Ceiling(item.Quantity / perDay));
    }

    /// <summary>
    /// What usually happens, from the last six months of what was used and bought: plain counting, done on the device.
    /// Nothing until something has happened four times, so a coincidence isn't called a habit. Soonest first.
    /// </summary>
    public IReadOnlyList<StockHabit> Habits(DateOnly today)
    {
        var changes = Query("SELECT item_id, change, after, reason, at FROM inventory_log WHERE at >= $since AND reason IN ('used', 'out', 'bought') ORDER BY at",
            r => (Item: r.GetString(0), Change: r.GetDouble(1), After: r.GetDouble(2), Reason: r.GetString(3),
                Day: DateOnly.FromDateTime(DateTimeOffset.Parse(r.GetString(4), CultureInfo.InvariantCulture).LocalDateTime)),
            ("$since", DateTimeOffset.UtcNow.AddDays(-182).ToString("O"))).ToLookup(c => c.Item);
        var listed = organiser.ShoppingList().Select(Normalise).ToHashSet();
        var habits = new List<StockHabit>();
        foreach (var item in List())
        {
            string? text = null;
            DateOnly? due = null;
            var ranOut = changes[item.Id].Where(c => c.Reason != "bought" && c.After <= 0 && c.Change < 0).Select(c => c.Day).Distinct().ToList();
            if (ranOut.Count >= 4 && ranOut.GroupBy(d => d.DayOfWeek).MaxBy(g => g.Count()) is { } same && same.Count() >= 4 && same.Count() >= ranOut.Count * 0.6)
            {
                text = $"You usually run out on a {same.Key}";
                due = today.AddDays(((int)same.Key - (int)today.DayOfWeek + 7) % 7);
            }
            else
            {
                var bought = changes[item.Id].Where(c => c.Reason == "bought" && c.Change > 0).Select(c => c.Day).Distinct().ToList();
                var gaps = bought.Zip(bought.Skip(1), (a, b) => b.DayNumber - a.DayNumber).Order().ToList();
                if (gaps.Count < 3) continue;
                var usual = gaps[gaps.Count / 2];
                // Regular: most of the gaps are about as long as each other. Every day or two is just shopping.
                if (usual < 3 || gaps.Count(g => Math.Abs(g - usual) <= Math.Max(1, usual * 0.3)) < gaps.Count * 0.75) continue;
                text = usual is >= 6 and <= 8 ? "You usually buy it once a week" : usual is >= 13 and <= 15 ? "You usually buy it every 2 weeks" : $"You usually buy it every {usual} days";
                due = bought[^1].AddDays(usual);
                if (due < today) due = today.DayNumber - bought[^1].DayNumber <= usual * 2 ? today : null; // long overdue: they've stopped
            }
            if (listed.Contains(Normalise(item.Name))) due = null;
            else if (due is { } day && PredictRunOut(item.Id, today) is { } lasts && lasts > day.AddDays(7)) due = null; // plenty in
            habits.Add(new StockHabit(item.Id, item.Name, text, due));
        }
        return habits.OrderBy(h => h.Due ?? DateOnly.MaxValue).ThenBy(h => h.Name, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public void ForgetMember(string memberId)
    {
        Execute("UPDATE inventory_log SET member_id = NULL WHERE member_id = $id", ("$id", memberId));
        Execute("UPDATE inventory SET people = NULLIF(trim(replace(',' || people || ',', ',' || $id || ',', ','), ','), '') WHERE people IS NOT NULL", ("$id", memberId));
    }

    /// <summary>Where a new item probably lives, by its name.</summary>
    public static string GuessLocation(string name)
    {
        var n = name.ToLowerInvariant();
        string[] fridge = ["milk", "cheese", "butter", "yoghurt", "yogurt", "cream", "egg", "ham", "chicken", "bacon", "sausage", "lettuce", "salad", "juice", "mince", "fish"];
        string[] freezer = ["frozen", "ice cream", "peas", "chips", "fish fingers", "ice"];
        string[] drinks = ["cola", "coke", "lemonade", "squash", "beer", "wine", "water", "tea", "coffee"];
        string[] cleaning = ["bleach", "washing up", "spray", "bin bag", "sponge", "dishwasher", "cloths", "kitchen roll", "polish"];
        string[] laundry = ["washing powder", "laundry", "detergent", "fabric softener", "conditioner pods", "stain remover", "tumble dryer"];
        string[] toiletries = ["toothpaste", "toothbrush", "shampoo", "conditioner", "soap", "toilet roll", "toilet paper", "loo roll", "deodorant", "razor", "shower gel", "tissues", "sanitary", "tampons", "cotton"];
        string[] baby = ["nappy", "nappies", "diaper", "wipes", "formula", "baby", "nappy cream", "sudocrem", "calpol sachets"];
        string[] medicine = ["paracetamol", "ibuprofen", "calpol", "plaster", "medicine", "antihistamine", "piriton", "lemsip", "cough", "thermometer", "bandage", "germolene"];
        string[] pets = ["dog food", "cat food", "litter", "dog treat", "cat treat", "pet food", "poo bags", "fish food"];
        if (baby.Any(n.Contains)) return "baby";
        if (pets.Any(n.Contains)) return "pets";
        if (medicine.Any(n.Contains)) return "medicine";
        if (laundry.Any(n.Contains)) return "laundry";
        if (freezer.Any(n.Contains)) return "freezer";
        if (fridge.Any(n.Contains)) return "fridge";
        if (drinks.Any(n.Contains)) return "drinks";
        if (toiletries.Any(n.Contains)) return "toiletries";
        if (cleaning.Any(n.Contains)) return "cleaning";
        return "cupboard";
    }

    /// <summary>Lower case, without "the/some/a", and singular ("eggs" → "egg", "tomatoes" → "tomato").</summary>
    public static string Normalise(string name)
    {
        var words = name.ToLowerInvariant().Trim().Trim('.', '!', '?', ',').Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(w => w is not ("the" or "some" or "a" or "an" or "any" or "our" or "of")).ToList();
        if (words.Count == 0) return "";
        var last = words[^1];
        if (last.EndsWith("ies", StringComparison.Ordinal) && last.Length > 4) last = last[..^3] + "y";
        else if (last.EndsWith("oes", StringComparison.Ordinal) && last.Length > 4) last = last[..^2];
        else if (last.EndsWith('s') && !last.EndsWith("ss", StringComparison.Ordinal) && last.Length > 3) last = last[..^1];
        words[^1] = last;
        return string.Join(' ', words);
    }

    private static string Capitalise(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];

    private static DateOnly? ParseDay(string? s) => DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    private void Log(StockItem item, double change, string reason, string? memberId) =>
        Execute("INSERT INTO inventory_log(id, item_id, name, change, after, reason, member_id, at) VALUES($id, $item, $name, $c, $a, $r, $m, $at)",
            ("$id", NewId()), ("$item", item.Id), ("$name", item.Name), ("$c", change), ("$a", item.Quantity), ("$r", reason), ("$m", memberId),
            ("$at", DateTimeOffset.UtcNow.ToString("O")));

    private static StockItem Map(SqliteDataReader r) => new(
        r.GetString(r.GetOrdinal("id")), r.GetString(r.GetOrdinal("name")), r.GetString(r.GetOrdinal("location")),
        r.GetDouble(r.GetOrdinal("quantity")), r.GetString(r.GetOrdinal("unit")),
        Nullable(r, "min_quantity") is { } min ? Convert.ToDouble(min, CultureInfo.InvariantCulture) : null,
        Nullable(r, "expires") as string, Nullable(r, "expiry_kind") as string, Nullable(r, "frozen_on") as string,
        Nullable(r, "barcode") as string, Nullable(r, "notes") as string,
        DateTimeOffset.Parse(r.GetString(r.GetOrdinal("updated")), CultureInfo.InvariantCulture),
        Nullable(r, "pack_size") is { } size ? Convert.ToDouble(size, CultureInfo.InvariantCulture) : null,
        Nullable(r, "pack") as string, (Nullable(r, "people") as string)?.Split(','), Nullable(r, "emoji") as string);

    private static StockChange MapChange(SqliteDataReader r) => new(
        r.GetString(r.GetOrdinal("id")), r.GetString(r.GetOrdinal("item_id")), r.GetString(r.GetOrdinal("name")),
        r.GetDouble(r.GetOrdinal("change")), r.GetDouble(r.GetOrdinal("after")), r.GetString(r.GetOrdinal("reason")),
        Nullable(r, "member_id") as string, DateTimeOffset.Parse(r.GetString(r.GetOrdinal("at")), CultureInfo.InvariantCulture));

    private static object? Nullable(SqliteDataReader r, string column)
    {
        var i = r.GetOrdinal(column);
        return r.IsDBNull(i) ? null : r.GetValue(i);
    }

    private static string NewId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();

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
