using System.Globalization;
using GrevOS.Agent.Family;
using GrevOS.Agent.Kitchen;
using GrevOS.Agent.Organiser;

namespace GrevOS.Agent.Kitchen
{
    /// <summary>
    /// Joins up meals, recipes, the shopping list and home supplies: planned meals say what they still need, and ticked
    /// shopping is put away into home supplies.
    /// </summary>
    public sealed class MealShopping(OrganiserService organiser, RecordsService records, InventoryService inventory)
    {
        /// <summary>The recipe a planned meal names ("Spag bol" finds the recipe "Spag bol"), or null.</summary>
        public FamilyRecord? RecipeFor(string meal)
        {
            var wanted = InventoryService.Normalise(meal);
            if (wanted.Length == 0) return null;
            var recipes = records.List("recipe");
            return recipes.FirstOrDefault(r => InventoryService.Normalise(r.Title) == wanted)
                   ?? recipes.FirstOrDefault(r => wanted.Contains(InventoryService.Normalise(r.Title), StringComparison.Ordinal) && r.Title.Length >= 4);
        }

        public static IEnumerable<string> Lines(FamilyRecord recipe) =>
            (recipe.Body ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(l => l.Length > 0 && !l.EndsWith(':'));

        /// <summary>
        /// What needs to come out of the freezer for a meal: its recipe's ingredients that are in the freezer, or the
        /// meal itself when it's a frozen one ("Lasagne" in the freezer).
        /// </summary>
        public IReadOnlyList<StockItem> ToDefrost(string meal)
        {
            var stock = inventory.List();
            var names = RecipeFor(meal) is { } recipe ? Lines(recipe).Select(Ingredients.Name) : [meal];
            return names.Select(n => Ingredients.Find(n, stock))
                .OfType<StockItem>()
                .Where(i => i.Location == "freezer" && i.Quantity > 0)
                .DistinctBy(i => i.Id).ToList();
        }

        /// <summary>
        /// What each ingredient of a recipe is like at home. What earlier meals will use is in <paramref name="used"/>, and this
        /// one's is added to it: two meals can't have the same 500g of mince.
        /// </summary>
        private static List<MealNeed> Check(IEnumerable<string> lines, IReadOnlyList<StockItem> stock, HashSet<string> shopping, Dictionary<string, double> used)
        {
            var needs = new List<MealNeed>();
            foreach (var line in lines)
            {
                var name = Ingredients.Name(line);
                var listed = shopping.Contains(InventoryService.Normalise(name));
                if (Ingredients.Always(name)) { needs.Add(new MealNeed(line, name, "have", null, "", false)); continue; }
                if (Ingredients.Find(name, stock) is not { } item) { needs.Add(new MealNeed(line, name, "unknown", null, "", listed)); continue; }
                // One of something may be a whole bag of them.
                var amount = item.Unit.Length > 0 || item.Quantity > 1 ? Ingredients.Amount(line, item.Unit) : 0;
                var left = item.Quantity - used.GetValueOrDefault(item.Id);
                used[item.Id] = used.GetValueOrDefault(item.Id) + amount;
                var state = item.Quantity <= 0 ? "out" : left <= 1e-6 || amount > left + 1e-6 ? "short" : item.Min is { } min && item.Quantity <= min ? "low" : "have";
                needs.Add(new MealNeed(line, name, state, Math.Max(0, Math.Round(left, 2)), item.Unit, listed || shopping.Contains(InventoryService.Normalise(item.Name))));
            }
            return needs;
        }

        private HashSet<string> Shopping() => organiser.ShoppingList().Select(t => InventoryService.Normalise(Ingredients.Name(t))).ToHashSet(StringComparer.Ordinal);

        public IReadOnlyList<MealNeed> Check(IEnumerable<string> lines) => Check(lines, inventory.List());

        /// <param name="stock">What to go by, when it isn't simply all that's in.</param>
        public IReadOnlyList<MealNeed> Check(IEnumerable<string> lines, IReadOnlyList<StockItem> stock) => Check(lines.Where(l => !string.IsNullOrWhiteSpace(l)), stock, Shopping(), []);

        /// <summary>The planned meals, and from today on what each still needs.</summary>
        public IReadOnlyList<PlannedMeal> Plan(DateOnly from, int days, DateOnly today)
        {
            var (stock, shopping, used) = (inventory.List(), Shopping(), new Dictionary<string, double>());
            var start = from < today ? from : today;
            var meals = new List<PlannedMeal>();
            foreach (var meal in organiser.GetMeals(start, from.DayNumber - start.DayNumber + days).OrderBy(m => m.Day, StringComparer.Ordinal).ThenBy(m => Array.IndexOf(OrganiserService.MealSlots, m.Slot)))
            {
                var day = DateOnly.ParseExact(meal.Day, "yyyy-MM-dd", CultureInfo.InvariantCulture);
                var recipe = RecipeFor(meal.Text);
                var ahead = day >= today && !meal.Made;
                var needs = ahead && recipe is not null ? Check(Lines(recipe), stock, shopping, used) : [];
                if (day < from) continue;
                meals.Add(new PlannedMeal(meal.Day, meal.Slot, meal.Text, meal.Made, recipe?.Id, recipe?.Extra.GetValueOrDefault("emoji"), recipe?.Extra.GetValueOrDefault("photo"), needs,
                    ahead ? ToDefrost(meal.Text).Select(i => i.Name).ToList() : []));
            }
            return meals;
        }

        /// <summary>Food that's near its date, that nothing planned uses in time, and a recipe that would.</summary>
        public IReadOnlyList<UseUp> UseUp(DateOnly today)
        {
            var stock = inventory.List();
            var planned = organiser.GetMeals(today, 5).Select(m => (m.Day, Uses: RecipeFor(m.Text) is { } r ? Lines(r).Select(l => Ingredients.Find(Ingredients.Name(l), stock)?.Id).ToHashSet() : [])).ToList();
            var ideas = Ideas(today);
            return inventory.Expiring(4, today).Where(i => Ingredients.IsFood(i) && !planned.Any(p => p.Uses.Contains(i.Id) && string.CompareOrdinal(p.Day, i.Expires) <= 0))
                .Select(i => new UseUp(i.Name, i.Expires!, ideas.FirstOrDefault(idea => idea.UsesUp.Contains(i.Name))?.Title)).ToList();
        }

        /// <summary>"We've got that": as much as the recipe needs goes in home supplies.</summary>
        public void Got(string line, string? memberId)
        {
            var name = Ingredients.Name(line);
            if (Ingredients.Find(name, inventory.List()) is { } item)
            {
                inventory.Adjust(item.Id, Ingredients.Amount(line, item.Unit) is > 0 and var more ? more : item.WhenBought(1), "counted", memberId);
                return;
            }
            var unit = Ingredients.Unit(line);
            inventory.Save(new StockItem("", name, InventoryService.GuessLocation(name) is var place && Ingredients.NotFood.Contains(place) ? "cupboard" : place,
                Ingredients.Amount(line, unit) is > 0 and var n ? n : 1, unit, null, null, null, null, null, null, DateTimeOffset.UtcNow), memberId);
        }

        /// <summary>
        /// "What can we make?": recipes ranked by how much of them is in the house, with ones that use up food near
        /// its date first.
        /// </summary>
        public IReadOnlyList<MealIdea> Ideas(DateOnly today)
        {
            var soon = inventory.Expiring(3, today).Select(i => InventoryService.Normalise(i.Name)).ToHashSet();
            var stock = inventory.List();
            var ideas = new List<MealIdea>();
            foreach (var recipe in records.List("recipe"))
            {
                var names = Lines(recipe).Select(Ingredients.Name).ToList();
                if (names.Count == 0) continue;
                var have = new List<string>();
                var missing = new List<string>();
                var usesUp = new List<string>();
                foreach (var name in names)
                {
                    if (Ingredients.Always(name)) have.Add(name);
                    else if (Ingredients.Find(name, stock) is { Quantity: > 0 } item)
                    {
                        have.Add(name);
                        if (soon.Contains(InventoryService.Normalise(item.Name))) usesUp.Add(item.Name);
                    }
                    else missing.Add(name);
                }
                ideas.Add(new MealIdea(recipe.Id, recipe.Title, recipe.Extra.GetValueOrDefault("emoji"), have.Count, names.Count, missing, usesUp));
            }
            return ideas.OrderByDescending(i => i.UsesUp.Count > 0).ThenByDescending(i => (double)i.Have / i.Of).ThenBy(i => i.Missing.Count).ToList();
        }

        /// <summary>Fills the empty dinners in a week with family recipes, without repeating one if it can help it.</summary>
        public IReadOnlyList<MealEntry> FillWeek(DateOnly from, string slot)
        {
            var recipes = records.List("recipe").Select(r => r.Title).ToList();
            if (recipes.Count == 0) return [];
            var planned = organiser.GetMeals(from, 7);
            var used = planned.Select(m => m.Text).ToHashSet(StringComparer.OrdinalIgnoreCase);
            // Leave out what was eaten last week, too.
            foreach (var m in organiser.GetMeals(from.AddDays(-7), 7)) used.Add(m.Text);
            var pool = recipes.Where(r => !used.Contains(r)).OrderBy(_ => Random.Shared.Next()).ToList();
            var added = new List<MealEntry>();
            for (var i = 0; i < 7; i++)
            {
                var day = from.AddDays(i);
                if (planned.Any(m => m.Day == day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) && m.Slot == slot)) continue;
                if (pool.Count == 0) pool = recipes.OrderBy(_ => Random.Shared.Next()).ToList();
                var pick = pool[0];
                pool.RemoveAt(0);
                organiser.SetMeal(day, slot, pick);
                added.Add(new MealEntry(day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), slot, pick));
            }
            return added;
        }

        /// <summary>A recipe's ingredients, with what's in the house and how much is probably left after making it.</summary>
        public IReadOnlyList<MadeIngredient> Making(FamilyRecord recipe) => Lines(recipe)
            .Select(line => (Line: line, Name: Ingredients.Name(line), Item: Ingredients.Find(Ingredients.Name(line), inventory.List())))
            .Where(i => !Ingredients.Always(i.Name))
            .GroupBy(i => i.Item?.Id ?? i.Name) // a recipe can use the same thing twice
            .Select(same => same.First() is { Item: { } item }
                ? new MadeIngredient(item.Name, item.Id, item.Quantity, item.Unit, Math.Max(0, Math.Round(item.Quantity - same.Sum(i => Ingredients.Amount(i.Line, item.Unit)), 3)))
                : new MadeIngredient(same.First().Name, null, 0, "", 0)).ToList();

        /// <summary>After making a meal: saves what's left, and puts what's used up on the shopping list. Returns what went on it.</summary>
        public IReadOnlyList<string> Made(IEnumerable<MadeLeft> left, IEnumerable<string> gone, string? memberId)
        {
            var added = new List<string>();
            foreach (var (id, quantity) in left)
            {
                if (id is null || inventory.Get(id) is not { } item) continue;
                var change = quantity - item.Quantity;
                if (quantity > 0 && Math.Abs(change) < 1e-9) continue;
                if (inventory.Adjust(item.Id, change, quantity <= 0 ? "out" : change < 0 ? "used" : "counted", memberId).AddedToShopping) added.Add(item.Name);
            }
            added.AddRange(gone.Where(name => organiser.AddToListByName(null, name, memberId).Added));
            return added;
        }

        /// <summary>Puts several things away at once: "Milk, 6 eggs, bread".</summary>
        public IReadOnlyList<string> AddSeveral(IEnumerable<string> things, string? location, string? memberId) =>
            things.Select(t => inventory.Bought(Ingredients.Name(t), Counted(t), location, memberId).Name).ToList();

        /// <summary>Ticked items on the shopping list go into home supplies (one each) and off the list.</summary>
        public IReadOnlyList<string> PutAway(string listId, string? memberId)
        {
            var put = new List<string>();
            foreach (var item in organiser.GetItems(listId).Where(i => i.Done))
            {
                var name = Ingredients.Name(item.Text);
                inventory.Bought(name, Counted(item.Text), null, memberId);
                organiser.RemoveItem(listId, item.Id);
                put.Add(name);
            }
            return put;
        }

        /// <summary>
        /// What was bought (from a receipt) goes into home supplies, and comes off the shopping list. Returns how many
        /// came off the list.
        /// </summary>
        public int Shopped(IEnumerable<(string Name, double Quantity)> bought, string? memberId)
        {
            var names = new List<string>();
            foreach (var (name, quantity) in bought)
            {
                inventory.Bought(name, quantity, null, memberId);
                names.Add(name);
            }
            if (organiser.ShoppingListId() is not { } listId) return 0;
            var off = 0;
            foreach (var item in organiser.GetItems(listId).Where(i => !i.Done))
            {
                var wanted = Ingredients.Name(item.Text);
                if (wanted.Length < 2 || !names.Any(n => InventoryService.Satisfies(n, wanted))) continue;
                organiser.RemoveItem(listId, item.Id);
                off++;
            }
            return off;
        }

        private static double Counted(string text) => Ingredients.Amount(text, "") is > 0 and var n ? n : 1;
    }

    /// <param name="State">"have", "low" (running low), "short" (not enough), "out", or "unknown" (not in home supplies).</param>
    /// <param name="Left">How much there is for this meal.</param>
    /// <param name="Listed">It's on the shopping list.</param>
    public sealed record MealNeed(string Line, string Name, string State, double? Left, string Unit, bool Listed);

    /// <param name="Defrost">What has to come out of the freezer.</param>
    public sealed record PlannedMeal(string Day, string Slot, string Text, bool Made, string? RecipeId, string? Emoji, string? Photo, IReadOnlyList<MealNeed> Needs, IReadOnlyList<string> Defrost);

    /// <param name="Recipe">One of the family's that uses it.</param>
    public sealed record UseUp(string Name, string Expires, string? Recipe);

    /// <param name="ItemId">Null when it isn't in home supplies.</param>
    public sealed record MadeIngredient(string Name, string? ItemId, double Quantity, string Unit, double Left);

    public sealed record MadeLeft(string? ItemId, double Left);

    public sealed record MealIdea(string Id, string Title, string? Emoji, int Have, int Of, IReadOnlyList<string> Missing, IReadOnlyList<string> UsesUp);
}

public static partial class AgentHost
{
    private static void MapMealShoppingApi(RouteGroupBuilder api)
    {
        // A receipt read from a photo, checked: into home supplies, and off the shopping list.
        api.MapPost("/inventory/shopped", (ShoppedRequest request, MealShopping meals) =>
        {
            var items = (request.Items ?? []).Where(i => !string.IsNullOrWhiteSpace(i.Name) && i.Name.Trim().Length <= 60).Take(60)
                .Select(i => (i.Name.Trim(), Math.Clamp(i.Quantity, 1, 100))).ToList();
            if (items.Count == 0) return Problem("Choose what was bought.");
            return Results.Ok(new { added = items.Count, ticked = meals.Shopped(items, request.MemberId) });
        });

        // What to use up soon, and a recipe of the family's that uses it.
        api.MapGet("/meals/use-up", (MealShopping meals) => Results.Ok(meals.UseUp(DateOnly.FromDateTime(DateTime.Now))));

        api.MapGet("/meals/plan", (string? from, int? days, MealShopping meals, GrevOS.Agent.Family.SchoolService school, GrevOS.Agent.Calendar.CalendarService calendar) =>
        {
            if (ParseDayOrToday(from) is not { } day) return Problem("Day must look like 2026-12-02.");
            var today = DateOnly.FromDateTime(DateTime.Now);
            var count = Math.Clamp(days ?? 7, 1, 31);
            var packed = Enumerable.Range(0, count).Select(day.AddDays).Select(d => (Day: d, Who: school.PackedLunchesOn(d))).Where(p => p.Who.Count > 0)
                .Select(p => new { day = p.Day, who = p.Who.Except(calendar.OffSchool(p.Day)) }).ToList();
            return Results.Ok(new { meals = meals.Plan(day, count, today), useUp = meals.UseUp(today), packed });
        });

        // What there is of some ingredients, for a recipe that isn't planned.
        api.MapPost("/meals/check", (MealLinesRequest request, MealShopping meals) =>
            request.Lines is { Length: <= 100 } lines ? Results.Ok(meals.Check(lines)) : Problem("That's too many ingredients."));

        api.MapPost("/meals/need", (MealLinesRequest request, MealShopping meals, OrganiserService organiser) =>
        {
            if (request.Lines is not { Length: > 0 and <= 1000 } lines || lines.Any(l => string.IsNullOrWhiteSpace(l) || l.Length > 300)) return Problem("Choose what you need.");
            return Results.Ok(new { added = lines.Select(Ingredients.Name).Where(n => organiser.AddToListByName(null, n, request.MemberId).Added).ToList() });
        });

        api.MapPost("/meals/got", (MealLinesRequest request, MealShopping meals) =>
        {
            if (request.Lines is not { Length: > 0 and <= 100 } lines || lines.Any(l => string.IsNullOrWhiteSpace(l) || l.Length > 300)) return Problem("Choose what you've got.");
            foreach (var line in lines) meals.Got(line, request.MemberId);
            return Results.Ok(new { saved = true });
        });

        // Recipes on other websites.
        api.MapGet("/recipes/search", async (string? q, RecipeFinder finder, CancellationToken ct) =>
            q?.Trim() is { Length: >= 2 and <= 80 } words ? Results.Ok(await finder.SearchAsync(words, ct)) : Problem("Type what you'd like to make."));

        api.MapGet("/recipes/read", async (string? url, RecipeFinder finder, CancellationToken ct) =>
        {
            var (recipe, error) = await finder.ReadAsync(url ?? "", ct);
            return recipe is null ? Problem(error!) : Results.Ok(recipe);
        });

        api.MapGet("/meals/ideas", (MealShopping meals) => Results.Ok(meals.Ideas(DateOnly.FromDateTime(DateTime.Now))));

        // Dinner for tomorrow, from what's in the house (MealIdeasService).
        api.MapGet("/meals/tomorrow", (MealIdeasService ideas) => Results.Ok(ideas.Now(DateOnly.FromDateTime(DateTime.Now))));
        api.MapPost("/meals/tomorrow", (MealIdeasRequest request, MealIdeasService ideas) =>
        {
            var like = EmptyToNull(request.Like?.Trim());
            if (like is { Length: > 80 }) return Problem("Keep what you fancy to 80 letters.");
            var today = DateOnly.FromDateTime(DateTime.Now);
            ideas.Start(today, like);
            return Results.Ok(ideas.Now(today));
        });
        api.MapPut("/meals/tomorrow/time", (MealIdeasTime request, GrevOS.Agent.Data.HomeStore store) =>
        {
            if (!Bedtime.IsTime(request.Time)) return Problem("Choose a time like 19:00.");
            MealIdeasTime.Save(store, request);
            return Results.Ok(request);
        });

        api.MapPost("/meals/fill", (MealFillRequest request, MealShopping meals) =>
        {
            if (!DateOnly.TryParseExact(request.From, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var from)) return Problem("Choose the week.");
            var slot = request.Slot ?? "dinner";
            if (!OrganiserService.MealSlots.Contains(slot)) return Problem("Choose breakfast, lunch or dinner.");
            return Results.Ok(new { added = meals.FillWeek(from, slot) });
        });

        // Made a recipe: what's left of everything in it, and what's used up.
        api.MapGet("/meals/made/{recipeId}", (string recipeId, MealShopping meals, RecordsService records) =>
            records.List("recipe").FirstOrDefault(r => r.Id == recipeId) is { } recipe ? Results.Ok(meals.Making(recipe)) : Results.NotFound());

        api.MapPost("/meals/made", (MadeRequest request, MealShopping meals, OrganiserService organiser) =>
        {
            var (left, gone) = (request.Left ?? [], request.Gone ?? []);
            if (left.Length + gone.Length > 100 || left.Any(l => l is null || l.Left is not (>= 0 and <= 100000)) || gone.Any(g => string.IsNullOrWhiteSpace(g) || g.Length > 120))
                return Problem("The amounts aren't right.");
            if (request.Slot is { } slot && DateOnly.TryParseExact(request.Day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) organiser.MealMade(day, slot);
            return Results.Ok(new { added = meals.Made(left, gone, request.MemberId) });
        });

        api.MapPost("/inventory/several", (SeveralRequest request, MealShopping meals) =>
        {
            var things = (request.Text ?? "").Split([',', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (things.Length is 0 or > 40 || things.Any(t => t.Length > 60)) return Problem("Type what you have, with commas in between.");
            if (request.Location is { Length: > 30 }) return Problem("Choose where it is kept.");
            return Results.Ok(new { added = meals.AddSeveral(things, EmptyToNull(request.Location?.Trim().ToLowerInvariant()), request.MemberId) });
        });
    }
}

public sealed record MadeRequest(MadeLeft[]? Left, string[]? Gone, string? MemberId, string? Day, string? Slot);
public sealed record MealLinesRequest(string[]? Lines, string? MemberId);
public sealed record SeveralRequest(string? Text, string? Location, string? MemberId);
public sealed record MealFillRequest(string? From, string? Slot);
public sealed record MealIdeasRequest(string? Like);

public sealed record ShoppedItem(string Name, double Quantity);
public sealed record ShoppedRequest(List<ShoppedItem>? Items, string? MemberId);
