using System.Globalization;
using GrevOS.Agent.Data;
using GrevOS.Agent.Kitchen;

public static partial class AgentHost
{
    private static void MapInventoryApi(RouteGroupBuilder api)
    {
        // ---- kitchen and household stock --------------------------------------------------------------

        api.MapGet("/inventory", (string? location, InventoryService inventory) =>
        {
            var today = DateOnly.FromDateTime(DateTime.Now);
            var items = inventory.List(string.IsNullOrWhiteSpace(location) ? null : location);
            return Results.Ok(new
            {
                items = items.Select(i => new { item = i, runsOut = inventory.PredictRunOut(i.Id, today) }),
                locations = inventory.Locations(),
                summary = inventory.Summary(today),
                habits = inventory.Habits(today),
            });
        });

        api.MapPost("/inventory", (StockRequest request, InventoryService inventory) =>
        {
            var (item, error) = ValidateStock(request, "");
            return error is not null ? Problem(error) : Results.Ok(inventory.Save(item!, request.MemberId));
        });

        api.MapPut("/inventory/{id}", (string id, StockRequest request, InventoryService inventory) =>
        {
            if (inventory.Get(id) is null) return Results.NotFound();
            var (item, error) = ValidateStock(request, id);
            return error is not null ? Problem(error) : Results.Ok(inventory.Save(item!, request.MemberId));
        });

        api.MapDelete("/inventory/{id}", (string id, InventoryService inventory) =>
            inventory.Remove(id) ? Results.Ok(new { removed = true }) : Results.NotFound());

        // Used some, ate it, threw it away, ran out, bought more. Low stock goes on the shopping list.
        api.MapPost("/inventory/{id}/adjust", (string id, StockAdjustRequest request, InventoryService inventory) =>
        {
            if (inventory.Get(id) is null) return Results.NotFound();
            if (request.Reason is null || !InventoryService.Reasons.Contains(request.Reason)) return Problem("Say what happened (used, wasted, out, bought).");
            if (Math.Abs(request.Change) > 10000) return Problem("That's too many.");
            return Results.Ok(inventory.Adjust(id, request.Change, request.Reason, request.MemberId));
        });

        // On the shopping list before it runs out.
        api.MapPost("/inventory/{id}/need", (string id, string? memberId, InventoryService inventory, GrevOS.Agent.Organiser.OrganiserService organiser) =>
            inventory.Get(id) is { } item ? Results.Ok(new { added = organiser.AddToListByName(null, item.Name, memberId).Added }) : Results.NotFound());

        api.MapGet("/inventory/history", (string? itemId, InventoryService inventory) => Results.Ok(inventory.History(80, itemId)));

        // Household commands in plain words, done on the device: "we've run out of milk".
        api.MapPost("/command", (CommandRequest request, HttpRequest http, HouseholdCommands commands, GrevOS.Agent.Data.MemberSessions sessions) =>
        {
            if (string.IsNullOrWhiteSpace(request.Text) || request.Text.Length > 300) return Problem("Say or type a command.");
            return Results.Ok(commands.Run(request.Text, request.MemberId, sessions.Who(http)));
        });
    }

    private static (StockItem? Item, string? Error) ValidateStock(StockRequest r, string id)
    {
        if (string.IsNullOrWhiteSpace(r.Name) || r.Name.Trim().Length > 60) return (null, "Give it a name (60 letters at most).");
        if (string.IsNullOrWhiteSpace(r.Location) || r.Location.Trim().Length > 30) return (null, "Choose where it is kept.");
        if (r.Quantity is < 0 or > 100000) return (null, "The amount isn't right.");
        if (r.Min is < 0 or > 100000) return (null, "The minimum isn't right.");
        if ((r.Unit ?? "").Length > 15) return (null, "The unit is too long.");
        if (r.PackSize is <= 0 or > 100000) return (null, "Choose how many are in each one.");
        if ((r.Pack ?? "").Length > 15) return (null, "What it comes in is too long.");
        if (r.People is { Length: > 30 } || (r.People ?? []).Any(p => p is null or "" || p.Length > 40 || p.Contains(','))) return (null, "Choose who it's for.");
        if (r.Emoji is { Length: > 32 }) return (null, "Choose one picture.");
        static bool Day(string? s) => s is null or "" || DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
        if (!Day(r.Expires) || !Day(r.FrozenOn)) return (null, "A date isn't right.");
        if (r.ExpiryKind is not (null or "" or "use-by" or "best-before")) return (null, "Choose use-by or best-before.");
        static string? Empty(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        return (new StockItem(id, r.Name.Trim(), r.Location.Trim().ToLowerInvariant(), r.Quantity, (r.Unit ?? "").Trim(), r.Min, Empty(r.Expires),
            Empty(r.ExpiryKind), Empty(r.FrozenOn), Empty(r.Barcode)?[..Math.Min(40, Empty(r.Barcode)!.Length)], Empty(r.Notes)?[..Math.Min(200, Empty(r.Notes)!.Length)],
            DateTimeOffset.UtcNow, r.PackSize, Empty(r.Pack), r.People is { Length: > 0 } ? r.People : null, Empty(r.Emoji)), null);
    }
}

public sealed record StockRequest(string? Name, string? Location, double Quantity, string? Unit, double? Min, string? Expires, string? ExpiryKind,
    string? FrozenOn, string? Barcode, string? Notes, string? MemberId, double? PackSize = null, string? Pack = null, string[]? People = null, string? Emoji = null);
public sealed record StockAdjustRequest(double Change, string? Reason, string? MemberId);
public sealed record CommandRequest(string? Text, string? MemberId);
