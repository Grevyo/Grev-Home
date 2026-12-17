using System.Globalization;
using GrevOS.Agent.Data;
using GrevOS.Agent.Family;

public static partial class AgentHost
{
    private static void MapSchoolApi(RouteGroupBuilder api)
    {
        // ---- school: homework, lunches and holidays --------------------------------------------------

        api.MapGet("/school", (SchoolService school) => Results.Ok(new
        {
            homework = school.ListHomework(),
            lunches = school.Lunches(),
            breaks = school.Breaks(),
            menu = school.Menu(),
            subjects = SchoolService.Subjects,
        }));

        api.MapPost("/school/homework", (HomeworkRequest request, HomeStore store, SchoolService school) =>
        {
            if (request.MemberId is null || store.GetMember(request.MemberId) is null) return Problem("Choose whose homework it is.");
            if (request.Subject is null || !SchoolService.Subjects.Contains(request.Subject)) return Problem("Choose the subject.");
            var title = request.Title?.Trim() ?? "";
            if (title.Length is 0 or > 100) return Problem("Say what the homework is (100 letters at most).");
            if (!DateOnly.TryParseExact(request.Due, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var due)) return Problem("Choose when it's due.");
            return Results.Ok(school.AddHomework(request.MemberId, request.Subject, title, due));
        });

        api.MapPost("/school/homework/{id}/done", (string id, DoneRequest request, SchoolService school) =>
            school.SetHomeworkDone(id, request.Done) is { } h ? Results.Ok(h) : Results.NotFound());

        api.MapDelete("/school/homework/{id}", (string id, SchoolService school) => school.RemoveHomework(id) ? Results.Ok() : Results.NotFound());

        api.MapPut("/school/lunches/{memberId}/{day:int}", (string memberId, int day, LunchRequest request, HomeStore store, SchoolService school) =>
        {
            if (store.GetMember(memberId) is null) return Results.NotFound();
            if (day is < 1 or > 5) return Problem("Lunches are for Monday to Friday.");
            if (request.Lunch is not null && !SchoolService.LunchKinds.Contains(request.Lunch)) return Problem("Choose packed lunch, school dinner or home.");
            school.SetLunch(memberId, day, request.Lunch);
            return Results.Ok(school.Lunches());
        });

        // School's lunch menu: several days at once (from a photo), or one changed by hand. No food clears a day.
        api.MapPut("/school/menu", (SchoolMenuRequest request, SchoolService school) =>
        {
            if (request.Days is not { Count: > 0 and <= 60 } days) return Problem("Choose the days.");
            var set = new List<(DateOnly, string?)>();
            foreach (var d in days)
            {
                if (!DateOnly.TryParseExact(d.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) return Problem("Choose the day.");
                if (d.Food is { Length: > 160 }) return Problem("Keep each lunch to 160 letters.");
                set.Add((day, d.Food));
            }
            school.SetMenu(set);
            return Results.Ok(school.Menu());
        });

        api.MapPost("/school/breaks", (SchoolBreakRequest request, SchoolService school) =>
        {
            var title = request.Title?.Trim() ?? "";
            if (title.Length is 0 or > 60) return Problem("Give the holiday a short name, like Half term.");
            if (!DateOnly.TryParseExact(request.From, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var from)) return Problem("Choose the first day off.");
            var to = from;
            if (request.To is { Length: > 0 } && !DateOnly.TryParseExact(request.To, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out to)) return Problem("Choose the last day off.");
            if (to < from) return Problem("The last day off is before the first.");
            if (to.DayNumber - from.DayNumber > 120) return Problem("A school holiday is at most four months.");
            return Results.Ok(school.AddBreak(title, from, to));
        });

        api.MapDelete("/school/breaks/{id}", (string id, SchoolService school) => school.RemoveBreak(id) ? Results.Ok() : Results.NotFound());
    }
}

public sealed record HomeworkRequest(string? MemberId, string? Subject, string? Title, string? Due);
public sealed record DoneRequest(bool Done);
public sealed record LunchRequest(string? Lunch);
public sealed record SchoolMenuRequest(IReadOnlyList<SchoolMenuDay>? Days);
public sealed record SchoolBreakRequest(string? Title, string? From, string? To);
