using GrevOS.Agent.Data;
using GrevOS.Agent.Family;
using GrevOS.Agent.Organiser;

public static partial class AgentHost
{
    public const string UnlockHeader = "X-GrevOS-Unlock";

    private static void MapRecordsApi(RouteGroupBuilder api)
    {
        // ---- message board, countdowns, contacts, household info, rewards, plants, parcels, bills, medicines ----

        api.MapGet("/records/{kind}", (string kind, HttpRequest http, RecordsService records, HomeStore store, MemberSessions sessions) =>
        {
            if (!RecordKinds.IsKnown(kind)) return Results.NotFound();
            if (RecordKinds.IsProtected(kind) && !records.IsUnlocked(http.Headers[UnlockHeader]))
                return Problem("Locked. An admin needs to unlock this with their PIN.", StatusCodes.Status403Forbidden);
            var today = DateOnly.FromDateTime(DateTime.Now);
            var viewer = sessions.Who(http);
            var list = records.List(kind).Where(r => RecordsService.VisibleTo(r, viewer)).Select(r => RecordsService.AsSeenBy(r, viewer)).Select(r => new { record = r, due = RecordsService.DueOn(r, today) is { } d ? RecordsService.Day(d) : null });
            if (kind != "reward") return Results.Ok(new { records = list });
            var members = store.GetMembers().Select(m => m.GrevId);
            return Results.Ok(new { records = list, balances = records.Balances(members), redemptions = records.Redemptions() });
        });

        api.MapPost("/records/{kind}", (string kind, RecordRequest request, HttpRequest http, RecordsService records, HomeStore store, MemberSessions sessions) =>
        {
            if (!RecordKinds.IsKnown(kind)) return Results.NotFound();
            if (RecordKinds.IsProtected(kind) && !records.IsUnlocked(http.Headers[UnlockHeader]))
                return Problem("Locked. An admin needs to unlock this with their PIN.", StatusCodes.Status403Forbidden);
            var (record, error) = ValidateRecord(kind, request, "", store, sessions.Who(http));
            return error is not null ? Problem(error) : Results.Ok(records.Save(record!));
        });

        api.MapPut("/records/item/{id}", (string id, RecordRequest request, HttpRequest http, RecordsService records, OrganiserService organiser, HomeStore store, MemberSessions sessions) =>
        {
            if (records.Get(id) is not { } existing || !RecordsService.VisibleTo(existing, sessions.Who(http))) return Results.NotFound();
            if (RecordKinds.IsProtected(existing.Kind) && !records.IsUnlocked(http.Headers[UnlockHeader]))
                return Problem("Locked. An admin needs to unlock this with their PIN.", StatusCodes.Status403Forbidden);
            // Who bought a wish is the server's to keep: an edit sending it back (the editor copies what it was shown) is fine.
            if (existing.Kind == "wish" && request.Extra is { } sent && sent.ContainsKey("boughtBy"))
                request = request with { Extra = sent.Where(e => e.Key != "boughtBy").ToDictionary(e => e.Key, e => e.Value) };
            var (record, error) = ValidateRecord(existing.Kind, request, id, store, sessions.Who(http));
            if (error is not null) return Problem(error);
            if (existing.Kind == "recipe" && existing.Title != record!.Title) organiser.RenameMeal(existing.Title, record.Title);
            // A wish keeps whether it's bought: whoever wished for it doesn't know, so can't change it by editing.
            if (existing.Kind == "wish")
                return Results.Ok(RecordsService.AsSeenBy(records.Save(record! with
                {
                    Done = existing.Done,
                    Extra = existing.Extra.TryGetValue("boughtBy", out var by) ? new Dictionary<string, string>(record.Extra) { ["boughtBy"] = by } : record.Extra,
                }), sessions.Who(http)));
            return Results.Ok(records.Save(record! with { Done = request.Done ?? existing.Done }));
        });

        api.MapDelete("/records/item/{id}", (string id, HttpRequest http, RecordsService records, MemberSessions sessions) =>
        {
            if (records.Get(id) is not { } existing || !RecordsService.VisibleTo(existing, sessions.Who(http))) return Results.NotFound();
            if (RecordKinds.IsProtected(existing.Kind) && !records.IsUnlocked(http.Headers[UnlockHeader]))
                return Problem("Locked. An admin needs to unlock this with their PIN.", StatusCodes.Status403Forbidden);
            return records.Remove(id) ? Results.Ok(new { removed = true }) : Results.NotFound();
        });

        // Paid, watered, delivered, done.
        api.MapPost("/records/item/{id}/done", (string id, HttpRequest http, RecordsService records, MemberSessions sessions) =>
        {
            if (records.Get(id) is not { } existing || !RecordsService.VisibleTo(existing, sessions.Who(http))) return Results.NotFound();
            if (RecordKinds.IsProtected(existing.Kind) && !records.IsUnlocked(http.Headers[UnlockHeader]))
                return Problem("Locked. An admin needs to unlock this with their PIN.", StatusCodes.Status403Forbidden);
            if (existing.Kind == "wish")
            {
                // Bought: only someone else, unlocked as themselves, can say so (and it stays a surprise).
                var who = sessions.Who(http);
                if (who is null || who == existing.MemberId) return Problem("Unlock as someone else to mark a wish as bought.", StatusCodes.Status403Forbidden);
                var extra = existing.Extra.Where(e => e.Key != "boughtBy").ToDictionary(e => e.Key, e => e.Value);
                if (!existing.Done) extra["boughtBy"] = who;
                return Results.Ok(records.Save(existing with { Done = !existing.Done, Extra = extra }));
            }
            return Results.Ok(records.Complete(id, DateOnly.FromDateTime(DateTime.Now)));
        });

        // Doses to be reminded of today, and ticking one as taken. No PIN: neither says what the medicine is.
        api.MapGet("/medicines/doses", (RecordsService records) => Results.Ok(records.Doses(DateOnly.FromDateTime(DateTime.Now))));
        api.MapPost("/medicines/{id}/taken", (string id, DoseTaken request, RecordsService records) =>
            records.TakeDose(id, DateOnly.FromDateTime(DateTime.Now), request.Time ?? "", request.Taken ?? true) ? Results.Ok(new { saved = true }) : Results.NotFound());

        // Bills and medicines open for ten minutes after an admin's PIN.
        // The next bin day, for the lock screen ("Bins out tonight") and the assistant.
        api.MapGet("/bins/next", (RecordsService records) =>
        {
            var today = DateOnly.FromDateTime(DateTime.Now);
            return records.NextBins(today) is { } next
                ? Results.Ok(new { day = RecordsService.Day(next.Day), daysAway = next.Day.DayNumber - today.DayNumber, bins = next.Bins.Select(b => new { b.Title, colour = b.Extra.GetValueOrDefault("colour") }) })
                : Results.NoContent();
        });

        api.MapPost("/records/unlock", (AdminApproval request, HomeStore store, RecordsService records) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            var (token, until) = records.Unlock();
            return Results.Ok(new { token, until });
        });

        api.MapPost("/records/lock", (HttpRequest http, RecordsService records) =>
        {
            records.Lock(http.Headers[UnlockHeader]);
            return Results.Ok(new { locked = true });
        });

        // For the home screen: birthdays and countdowns, plants to water and parcels due this week.
        api.MapGet("/coming-up", (int? days, HttpRequest http, RecordsService records) =>
        {
            var today = DateOnly.FromDateTime(DateTime.Now);
            var items = records.ComingUp(today, Math.Clamp(days ?? 7, 1, 60), records.IsUnlocked(http.Headers[UnlockHeader]));
            return Results.Ok(items.Select(x => new { record = x.Record, due = RecordsService.Day(x.Due), days = x.Due.DayNumber - today.DayNumber }));
        });

        // Rewards still to be given: bought with points, or earned from chores and streaks.
        api.MapGet("/rewards/owed", (RecordsService records, OrganiserService organiser) => Results.Ok(records.Owed(organiser)));

        api.MapPost("/rewards/given", (OwedRequest request, RecordsService records, OrganiserService organiser) =>
            records.Give(organiser, request.MemberId ?? "", request.Reward ?? "") ? Results.Ok(new { given = true }) : Results.NotFound());

        api.MapPut("/rewards/from", (OwedRequest request, HomeStore store, RecordsService records) =>
        {
            if (request.MemberId is null || store.GetMember(request.MemberId) is null || request.FromId is not null && store.GetMember(request.FromId) is null)
                return Problem("That family member was not found.");
            if (string.IsNullOrWhiteSpace(request.Reward) || request.Reward.Length > 400) return Problem("Choose a reward.");
            records.ComesFrom(request.MemberId, request.Reward, request.FromId);
            return Results.Ok(new { saved = true });
        });

        // A grown-up agrees to the reward, so spending points needs an admin's PIN.
        api.MapPost("/rewards/{id}/redeem", (string id, RedeemRequest request, HomeStore store, RecordsService records) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            if (request.MemberId is null || store.GetMember(request.MemberId) is null) return Problem("Choose who is spending their points.");
            var (redemption, error) = records.Redeem(id, request.MemberId);
            return error is not null ? Problem(error) : Results.Ok(redemption);
        });

        api.MapPost("/rewards/redemptions/{id}/undo", (string id, AdminApproval request, HomeStore store, RecordsService records) =>
        {
            if (!IsAdminApproved(store, request.AdminGrevId, request.AdminPin))
                return Problem("An admin needs to approve this.", StatusCodes.Status403Forbidden);
            return records.Undo(id) ? Results.Ok(new { undone = true }) : Results.NotFound();
        });
    }

    private static (FamilyRecord? Record, string? Error) ValidateRecord(string kind, RecordRequest r, string id, HomeStore store, string? viewer)
    {
        var title = r.Title?.Trim() ?? "";
        if (title.Length == 0) return (null, kind == "note" ? "Write the message." : "Give it a name.");
        if (title.Length > (kind == "note" ? 300 : 80)) return (null, "That's too long.");
        var body = string.IsNullOrWhiteSpace(r.Body) ? null : r.Body.Trim();
        if (body is { Length: > 1000 } && kind != "recipe") return (null, "Notes must be 1000 characters or fewer.");
        if (body is { Length: > 3000 }) return (null, "Keep the ingredients to 3000 characters or fewer.");
        var date = string.IsNullOrWhiteSpace(r.Date) ? null : r.Date.Trim();
        if (date is not null && RecordsService.Parse(date) is null) return (null, "Dates must look like 2026-12-03.");
        if (kind is "countdown" && date is null) return (null, "Choose the date.");
        if (kind is "bin" && date is null) return (null, "Choose the next collection day.");
        if (kind is "reminder" && date is null) return (null, "Choose the day.");
        var repeat = string.IsNullOrWhiteSpace(r.Repeat) ? "none" : r.Repeat;
        if (!RecordKinds.Repeats.Contains(repeat)) return (null, "Repeat must be none, weekly, fortnightly, monthly or yearly.");
        if (r.Amount is < 0 or > 10_000_000 || r.Amount is double a && double.IsNaN(a)) return (null, "That amount doesn't look right.");
        if (kind == "reward" && r.Amount is not (>= 1 and <= 1000)) return (null, "Rewards cost between 1 and 1000 points.");
        if (r.MemberId is not null && store.GetMember(r.MemberId) is null) return (null, "That family member was not found.");
        var allowed = RecordKinds.ExtraFields.GetValueOrDefault(kind) ?? [];
        var extra = new Dictionary<string, string>();
        foreach (var (key, value) in r.Extra ?? [])
        {
            if (!allowed.Contains(key)) return (null, $"Unknown field: {key}.");
            if (string.IsNullOrWhiteSpace(value)) continue;
            var most = key switch { "method" => 10000, "link" or "photo" => 600, _ => 200 };
            if (value.Length > most) return (null, $"Keep the {(key == "method" ? "steps" : key)} to {most} characters or fewer.");
            extra[key] = value.Trim();
        }
        if (extra.ContainsKey("private"))
        {
            if (viewer is null) return (null, "Unlock as yourself to make something private.");
            if (extra.ContainsKey("to")) return (null, "A message for someone can't be private to you.");
            extra["private"] = viewer;
        }
        if (kind is "reminder" or "alarm" && (!extra.TryGetValue("time", out var time) || !System.Text.RegularExpressions.Regex.IsMatch(time, @"^(?:[01]\d|2[0-3]):[0-5]\d$")))
            return (null, "Choose the time, e.g. 15:00.");
        if (kind == "bag" && !extra.ContainsKey("days")) return (null, "Choose the days it's needed.");
        if (extra.TryGetValue("to", out var to) && store.GetMember(to) is null) return (null, "That family member was not found.");
        if (extra.TryGetValue("days", out var days) && days.Split(',') is var parts && (parts.Length > 7 || parts.Any(d => d is not ("0" or "1" or "2" or "3" or "4" or "5" or "6"))))
            return (null, "Choose the days it's needed.");
        if (kind == "plant" && extra.TryGetValue("everyDays", out var every) && (!int.TryParse(every, out var n) || n is < 1 or > 365))
            return (null, "Water every 1 to 365 days.");
        if (extra.TryGetValue("remind", out var remind))
        {
            var times = remind.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Distinct().Order(StringComparer.Ordinal).ToList();
            if (times.Count > 8 || times.Any(t => !System.Text.RegularExpressions.Regex.IsMatch(t, @"^(?:[01]\d|2[0-3]):[0-5]\d$"))) return (null, "Choose up to eight times, e.g. 08:00.");
            extra["remind"] = string.Join(',', times);
        }
        var now = DateTimeOffset.UtcNow;
        return (new FamilyRecord(id, kind, title, body, date, repeat, r.Amount, r.MemberId, r.Pinned ?? false, r.Done ?? false, extra, now, now), null);
    }
}

public sealed record RecordRequest(string? Title, string? Body, string? Date, string? Repeat, double? Amount, string? MemberId,
    bool? Pinned, bool? Done, Dictionary<string, string>? Extra);

public sealed record DoseTaken(string? Time, bool? Taken);

public sealed record OwedRequest(string? MemberId, string? Reward, string? FromId);

public sealed record RedeemRequest(string? MemberId, string? AdminGrevId, string? AdminPin);
