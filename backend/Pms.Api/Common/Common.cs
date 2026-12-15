using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Pms.Api;

/// <summary>
/// An error the client should see. Body = { statusCode, message, error, ...extra } (same shape as the old NestJS API,
/// so the frontend reads body.message, body.issues and body.needs_override unchanged).
/// </summary>
public class ApiException(int status, string message, object? extra = null) : Exception(message)
{
    public int Status { get; } = status;
    public object? Extra { get; } = extra;

    public static ApiException BadRequest(string m, object? extra = null) => new(400, m, extra);
    public static ApiException Unauthorized(string m) => new(401, m);
    public static ApiException Forbidden(string m, object? extra = null) => new(403, m, extra);
    public static ApiException NotFound(string m = "Not Found") => new(404, m);
    public static ApiException Conflict(string m, object? extra = null) => new(409, m, extra);
}

/// <summary>All business dates are plain 'YYYY-MM-DD' strings; departure dates are exclusive.</summary>
public static partial class Dates
{
    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}$")] private static partial Regex IsoRe();

    static DateOnly P(string iso) => DateOnly.ParseExact(iso, "yyyy-MM-dd", CultureInfo.InvariantCulture);
    static string S(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public static bool IsIso(string? s) =>
        s is not null && IsoRe().IsMatch(s) && DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    public static string Add(string iso, int n) => S(P(iso).AddDays(n));
    public static int Diff(string a, string b) => P(b).DayNumber - P(a).DayNumber;
    public static string Today() => S(DateOnly.FromDateTime(DateTime.UtcNow));

    /// <summary>Nights from arrival (incl.) to departure (excl.).</summary>
    public static List<string> Nights(string arrival, string departure)
    {
        var o = new List<string>();
        for (var d = arrival; string.CompareOrdinal(d, departure) < 0; d = Add(d, 1)) o.Add(d);
        return o;
    }

    /// <summary>Friday and Saturday nights use the weekend rate.</summary>
    public static bool IsWeekend(string iso) => P(iso).DayOfWeek is DayOfWeek.Friday or DayOfWeek.Saturday;

    public static decimal Round2(decimal n) => Math.Round(n, 2, MidpointRounding.AwayFromZero);

    public static bool Lt(string a, string b) => string.CompareOrdinal(a, b) < 0;
    public static bool Le(string a, string b) => string.CompareOrdinal(a, b) <= 0;
}

/// <summary>Loose reads of a JSON body, with the same rules the old TypeScript code used (Number(), !!v, ...).</summary>
public static class J
{
    public static JsonNode? Get(this JsonObject? o, string k) => o is not null && o.TryGetPropertyValue(k, out var v) ? v : null;

    /// <summary>True when the key is missing or null.</summary>
    public static bool Missing(this JsonObject? o, string k) => o.Get(k) is null;

    /// <summary>JavaScript Number(v): missing -> NaN, null/"" -> 0, true -> 1, "12" -> 12.</summary>
    public static double Num(JsonNode? v, bool missing = false)
    {
        if (v is null) return missing ? double.NaN : 0;
        if (v is not JsonValue jv) return double.NaN;
        return jv.GetValueKind() switch
        {
            JsonValueKind.Number => jv.GetValue<double>(),
            JsonValueKind.True => 1,
            JsonValueKind.False => 0,
            JsonValueKind.String => jv.GetValue<string>().Trim() is var s && s == "" ? 0
                : double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : double.NaN,
            _ => double.NaN,
        };
    }

    public static double Num(this JsonObject? o, string k) => Num(o.Get(k), o.Missing(k));

    public static bool IsInt(double d) => !double.IsNaN(d) && !double.IsInfinity(d) && Math.Floor(d) == d;

    /// <summary>JavaScript !!v.</summary>
    public static bool Truthy(JsonNode? v)
    {
        if (v is null) return false;
        if (v is not JsonValue jv) return true;
        return jv.GetValueKind() switch
        {
            JsonValueKind.False or JsonValueKind.Null => false,
            JsonValueKind.Number => jv.GetValue<double>() != 0,
            JsonValueKind.String => jv.GetValue<string>() != "",
            _ => true,
        };
    }

    public static bool Truthy(this JsonObject? o, string k) => Truthy(o.Get(k));

    /// <summary>String(v) for scalars; null when missing / null.</summary>
    public static string? Str(JsonNode? v) => v switch
    {
        null => null,
        JsonValue jv when jv.GetValueKind() == JsonValueKind.String => jv.GetValue<string>(),
        _ => v.ToJsonString(),
    };

    public static string? Str(this JsonObject? o, string k) => Str(o.Get(k));

    /// <summary>v || null for strings (empty string counts as missing).</summary>
    public static string? StrOrNull(this JsonObject? o, string k) => o.Truthy(k) ? o.Str(k) : null;

    public static string Required(this JsonObject? o, string k, string name)
    {
        var s = o.Str(k)?.Trim();
        if (string.IsNullOrEmpty(s)) throw ApiException.BadRequest($"{name} is required");
        return s;
    }
}
