using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using GrevOS.Agent.Data;
using Microsoft.AspNetCore.Routing.Template;

namespace GrevOS.Agent.Assistant;

/// <summary>
/// Lets the AI do anything the tablet can: it lists Grev Home's own API (worked out from the app itself, so it never
/// falls behind) and calls it in-process as whoever is asking, so their private things and the admin PIN rules still
/// apply. A few calls that could lock the family out or do lasting harm are kept for people on the screen.
/// </summary>
public sealed partial class TabletControl(IServiceProvider services, MemberSessions sessions)
{
    private const int MostText = 3000;
    private readonly Dictionary<string, string> _sessions = [];
    private readonly Lock _gate = new();

    /// <summary>Calls the AI may not make: power, setup and installing, accounts and people, connections, the AI itself.</summary>
    [GeneratedRegex(@"^(POST|PUT|DELETE|PATCH) /api/(ai(/|$)|setup|installer|power|updates/install|server|members(/|$)|wifi/(forget|disconnect|connect)|store/[^/]+/remove|files/delete|apps/terminal|dots/[^/]+/remove|dots/pair|records/(lock|unlock)|grevdad|remote|screen$|display/sleep|smarthome(/remove)?$|calendar/sources/[^/]+$|calendar/accounts|guest$)", RegexOptions.IgnoreCase)]
    private static partial Regex Kept();

    /// <summary>Calls that send a stream or a file rather than an answer: no use to the AI, and a live stream never ends. And how somebody feels is between them and the grown-ups.</summary>
    [GeneratedRegex(@"^\w+ /api/(stream|files/raw|photos/[^/]+(/video)?$|media/pictures/[^/]+/file|media/local|media/library|notes/media|board$|feelings|news/speak)", RegexOptions.IgnoreCase)]
    private static partial Regex Streams();

    private static bool Refused(string call) => Kept().IsMatch(call) || Streams().IsMatch(call);

    private sealed record Route(string Method, string Path, RouteEndpoint Endpoint, string Area, string Shape, int Parameters);

    private List<Route>? _routes;

    private List<Route> Routes()
    {
        if (_routes is not null) return _routes;
        var isService = services.GetService<Microsoft.Extensions.DependencyInjection.IServiceProviderIsService>();
        var routes = new List<Route>();
        foreach (var source in services.GetServices<EndpointDataSource>())
        foreach (var endpoint in source.Endpoints.OfType<RouteEndpoint>())
        {
            var path = "/" + (endpoint.RoutePattern.RawText ?? "").TrimStart('/');
            if (!path.StartsWith("/api/", StringComparison.Ordinal)) continue;
            var methods = endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"];
            var area = path.Split('/', StringSplitOptions.RemoveEmptyEntries).ElementAtOrDefault(1) ?? "";
            var shape = Shape(endpoint, path, isService);
            foreach (var method in methods)
            {
                if (Refused($"{method} {path}")) continue;
                routes.Add(new Route(method, path, endpoint, area, shape, endpoint.RoutePattern.Parameters.Count));
            }
        }
        return _routes = [.. routes.OrderBy(r => r.Path, StringComparer.Ordinal).ThenBy(r => r.Method, StringComparer.Ordinal)];
    }

    /// <summary>What a call takes: query words and the body's fields, from the handler's own parameters.</summary>
    private static string Shape(RouteEndpoint endpoint, string path, Microsoft.Extensions.DependencyInjection.IServiceProviderIsService? isService)
    {
        if (endpoint.Metadata.GetMetadata<MethodInfo>() is not { } handler) return "";
        var query = new List<string>();
        string? body = null;
        foreach (var p in handler.GetParameters())
        {
            var type = Nullable.GetUnderlyingType(p.ParameterType) ?? p.ParameterType;
            if (p.Name is null || typeof(HttpContext).IsAssignableFrom(type) || typeof(HttpRequest).IsAssignableFrom(type) || type == typeof(CancellationToken)) continue;
            if (path.Contains("{" + p.Name, StringComparison.OrdinalIgnoreCase)) continue;
            if (isService?.IsService(type) == true) continue;
            if (Simple(type)) { query.Add($"{p.Name}={TypeName(type)}"); continue; }
            body = "{" + string.Join(", ", type.GetProperties(BindingFlags.Public | BindingFlags.Instance).Select(x => $"{JsonNamingPolicy.CamelCase.ConvertName(x.Name)}: {TypeName(x.PropertyType)}")) + "}";
        }
        return (query.Count > 0 ? " ?" + string.Join("&", query) : "") + (body is null ? "" : " body " + body);
    }

    private static bool Simple(Type t) => t.IsPrimitive || t.IsEnum || t == typeof(string) || t == typeof(decimal) || t == typeof(DateTime) || t == typeof(DateOnly) || t == typeof(TimeOnly) || t == typeof(Guid);

    private static string TypeName(Type t)
    {
        var inner = Nullable.GetUnderlyingType(t);
        if (inner is not null) return TypeName(inner) + "?";
        if (t == typeof(string)) return "text";
        if (t == typeof(bool)) return "true/false";
        if (t.IsPrimitive || t == typeof(decimal)) return "number";
        if (t.IsEnum) return string.Join("|", Enum.GetNames(t));
        if (t != typeof(string) && t.GetInterfaces().FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IEnumerable<>)) is { } list)
            return "[" + TypeName(list.GetGenericArguments()[0]) + "]";
        return Simple(t) ? t.Name : "{" + string.Join(", ", t.GetProperties().Take(12).Select(x => $"{JsonNamingPolicy.CamelCase.ConvertName(x.Name)}: {(Simple(Nullable.GetUnderlyingType(x.PropertyType) ?? x.PropertyType) ? TypeName(x.PropertyType) : "…")}")) + "}";
    }

    /// <summary>The areas, or every call in one area.</summary>
    public string Actions(string? area)
    {
        var routes = Routes();
        var areas = routes.Select(r => r.Area).Distinct().ToList();
        area = area?.Trim().ToLowerInvariant().Replace(" ", "");
        var chosen = string.IsNullOrEmpty(area) ? [] : routes.Where(r => r.Area.Equals(area, StringComparison.OrdinalIgnoreCase)).ToList();
        if (chosen.Count == 0)
            return $"Areas: {string.Join(", ", areas)}. Ask for one to see its calls.";
        var text = new StringBuilder($"Calls in {area} (use tablet_do; GET only looks):\n");
        foreach (var r in chosen) text.Append(r.Method).Append(' ').Append(r.Path).Append(r.Shape).Append('\n');
        return text.ToString();
    }

    /// <summary>Makes one call as whoever is asking (no one: the family). Returns its status and what it said.</summary>
    public async Task<(int Status, string Text)> CallAsync(string method, string path, string? body, string? memberId, CancellationToken ct)
    {
        method = method.Trim().ToUpperInvariant();
        var query = "";
        if (path.IndexOf('?') is var q and >= 0) (path, query) = (path[..q], path[q..]);
        path = "/" + path.Trim().TrimStart('/');
        if (!path.StartsWith("/api/", StringComparison.Ordinal)) path = "/api" + path;
        if (path.Contains("..", StringComparison.Ordinal)) return (400, "That isn't a Grev Home call.");
        if (Kept().IsMatch($"{method} {path}")) return (403, "Only someone at the screen can do that.");
        if (Streams().IsMatch($"{method} {path}")) return (403, "That sends a file or a stream, which the AI can't use.");
        var match = Routes()
            .Where(r => r.Method == method)
            .Select(r => (Route: r, Values: Match(r, path)))
            .Where(m => m.Values is not null)
            .OrderBy(m => m.Route.Parameters)
            .FirstOrDefault();
        if (match.Route is null) return (404, $"There's no {method} {path}. Use tablet_actions to see the calls.");

        await using var scope = services.CreateAsyncScope();
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        var request = context.Request;
        request.Method = method;
        request.Scheme = "http";
        request.Host = new HostString("127.0.0.1");
        request.Path = path;
        request.QueryString = new QueryString(query.Length > 1 ? query : "");
        if (memberId is not null) request.Headers[MemberSessions.Header] = Session(memberId);
        if (!string.IsNullOrWhiteSpace(body) && method != "GET")
        {
            try { JsonNode.Parse(body); } catch (JsonException) { return (400, "The body isn't valid JSON."); }
            var bytes = Encoding.UTF8.GetBytes(body);
            request.ContentType = "application/json";
            request.ContentLength = bytes.Length;
            request.Body = new MemoryStream(bytes);
            context.Features.Set<Microsoft.AspNetCore.Http.Features.IHttpRequestBodyDetectionFeature>(new HasBody());
        }
        // However the call answers, it stops after a little text or a few seconds, or when the question is cancelled.
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(ct);
        stop.CancelAfter(TimeSpan.FromSeconds(20));
        context.RequestAborted = stop.Token;
        var response = new Capped(MostText * 4, stop);
        context.Response.Body = response;
        foreach (var (key, value) in match.Values!) request.RouteValues[key] = value;
        context.SetEndpoint(match.Route.Endpoint);
        try
        {
            await match.Route.Endpoint.RequestDelegate!(context);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            if (response.Length == 0) return (504, "That call took too long.");
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            return (500, e is BadHttpRequestException ? "That call's details weren't right: " + e.Message : "That call failed.");
        }
        var text = Encoding.UTF8.GetString(response.ToArray());
        if (context.Response.ContentType is { } type && !type.Contains("json", StringComparison.OrdinalIgnoreCase) && !type.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
            text = $"({type}, {response.Length} bytes)";
        if (text.Length == 0 && context.Response.StatusCode is (400 or 415))
            text = "The details weren't in the shape this call takes. Check each one's type, and leave out any you don't need.";
        return (context.Response.StatusCode, text.Length > MostText ? text[..MostText] + "…" : text);
    }

    private static RouteValueDictionary? Match(Route route, string path)
    {
        var values = new RouteValueDictionary();
        var matcher = new TemplateMatcher(TemplateParser.Parse(route.Path.TrimStart('/')), new RouteValueDictionary());
        return matcher.TryMatch(path, values) ? values : null;
    }

    private string Session(string memberId)
    {
        lock (_gate)
        {
            if (_sessions.TryGetValue(memberId, out var session) && sessions.WhoFor(session) == memberId) return session;
            return _sessions[memberId] = sessions.Start(memberId);
        }
    }

    /// <summary>Keeps the first part of an answer, and stops the call once it has enough.</summary>
    private sealed class Capped(int most, CancellationTokenSource stop) : MemoryStream
    {
        public override void Write(byte[] buffer, int offset, int count) => Keep(buffer.AsSpan(offset, count));
        public override void Write(ReadOnlySpan<byte> buffer) => Keep(buffer);
        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken ct) { Keep(buffer.AsSpan(offset, count)); return Task.CompletedTask; }
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default) { Keep(buffer.Span); return ValueTask.CompletedTask; }

        private void Keep(ReadOnlySpan<byte> bytes)
        {
            var room = most - (int)Length;
            if (room > 0) { var kept = bytes[..Math.Min(room, bytes.Length)].ToArray(); base.Write(kept, 0, kept.Length); }
            if (bytes.Length >= room) stop.Cancel();
        }
    }

    /// <summary>Tells the API's body reading that this request has one (a real connection says so itself).</summary>
    private sealed class HasBody : Microsoft.AspNetCore.Http.Features.IHttpRequestBodyDetectionFeature
    {
        public bool CanHaveBody => true;
    }
}
