using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using Pms.Api.Db;

namespace Pms.Api.Auth;

/// <summary>Option-wise rights. A user's list is stored per property in user_properties.permissions.</summary>
public static class Permissions
{
    public static readonly IReadOnlyDictionary<string, string> All = new Dictionary<string, string>
    {
        ["availability.view"] = "See availability grid and tape chart",
        ["availability.edit"] = "Change rates and restrictions (stop-sell, CTA, CTD, min stay)",
        ["rooms.outoforder"] = "Put rooms out of order / back in order",
        ["reservations.view"] = "See reservations",
        ["reservations.create"] = "Create reservations",
        ["reservations.modify"] = "Modify reservations and move rooms",
        ["reservations.cancel"] = "Cancel reservations",
        ["reservations.override"] = "Book over restrictions or overbook (manager)",
        ["setup.view"] = "See property setup",
        ["setup.edit"] = "Change property, room types, rooms, rate plans and prices",
        ["frontdesk.view"] = "See front desk lists (arrivals, in-house, departures)",
        ["frontdesk.checkin"] = "Check guests in",
        ["frontdesk.checkout"] = "Check guests out",
        ["rooms.hk"] = "Change housekeeping status (clean / dirty / inspected)",
        ["folio.view"] = "See guest folios and house accounts",
        ["folio.post"] = "Post charges and payments",
        ["folio.reverse"] = "Approve reversals and refunds with manager PIN",
        ["folio.house"] = "Open and close house accounts",
        ["chargecodes.edit"] = "Change charge codes and outlets",
        ["nightaudit.run"] = "Run night audit (post room charges, roll business date)",
    };

    /// <summary>Rights added with module 2. Existing users get the ones their role preset has (one-time step at start).</summary>
    public static readonly string[] Module2 = ["frontdesk.view", "frontdesk.checkin", "frontdesk.checkout", "rooms.hk", "folio.view",
        "folio.post", "folio.reverse", "folio.house", "chargecodes.edit", "nightaudit.run"];

    public static readonly string[] Keys = [.. All.Keys];

    /// <summary>Presets applied when a user is given a role on a property.</summary>
    public static readonly Dictionary<string, string[]> RolePresets = new()
    {
        ["admin"] = Keys,
        ["duty_manager"] = [.. Keys.Where(p => p is not ("setup.edit" or "chargecodes.edit"))],
        ["reservations"] = ["availability.view", "availability.edit", "reservations.view", "reservations.create",
            "reservations.modify", "reservations.cancel", "setup.view", "frontdesk.view", "folio.view"],
        ["front_office"] = ["availability.view", "reservations.view", "reservations.create", "reservations.modify", "setup.view",
            "frontdesk.view", "frontdesk.checkin", "frontdesk.checkout", "rooms.hk", "folio.view", "folio.post", "folio.house"],
    };
}

public record AuthUser(int Id, string Email, string Name, bool IsAdmin);
public record Access(int PropertyId, string Role, string[] Permissions);

/// <summary>Route needs no login.</summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Class)]
public class PublicAttribute : Attribute;

/// <summary>Route needs this right on the property in the {pid} route value.</summary>
[AttributeUsage(AttributeTargets.Method)]
public class PermAttribute(string perm) : Attribute
{
    public string Perm { get; } = Permissions.All.ContainsKey(perm) ? perm : throw new ArgumentException("Unknown permission " + perm);
}

public class Jwt
{
    readonly SymmetricSecurityKey key;
    readonly JsonWebTokenHandler handler = new();

    public Jwt(IConfiguration cfg, ILogger<Jwt> log)
    {
        var secret = cfg["JWT_SECRET"];
        if (string.IsNullOrEmpty(secret))
        {
            secret = "dev-only-change-me";
            log.LogWarning("JWT_SECRET is not set: using a development secret. Set it before going live.");
        }
        // HS256 needs a 256-bit key; hashing lets any secret length work.
        key = new SymmetricSecurityKey(SHA256.HashData(Encoding.UTF8.GetBytes(secret)));
    }

    public string Sign(int userId) => handler.CreateToken(new SecurityTokenDescriptor
    {
        Claims = new Dictionary<string, object> { ["sub"] = userId },
        Expires = DateTime.UtcNow.AddHours(12),
        SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256),
    });

    public async Task<int?> Verify(string token)
    {
        if (string.IsNullOrEmpty(token)) return null;
        var r = await handler.ValidateTokenAsync(token, new TokenValidationParameters
        {
            IssuerSigningKey = key, ValidateIssuer = false, ValidateAudience = false, ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30),
        });
        if (!r.IsValid || !r.Claims.TryGetValue("sub", out var sub)) return null;
        return int.TryParse(Convert.ToString(sub), out var id) ? id : null;
    }
}

/// <summary>
/// Global filter: checks the JWT, then (for routes with {pid}) checks that the user has access
/// to that property and holds the right named by [Perm].
/// </summary>
public class AuthFilter(Jwt jwt, Pms.Api.Db.Db db) : IAsyncAuthorizationFilter
{
    public async Task OnAuthorizationAsync(AuthorizationFilterContext ctx)
    {
        var meta = ctx.ActionDescriptor.EndpointMetadata;
        if (meta.OfType<PublicAttribute>().Any()) return;
        var http = ctx.HttpContext;
        var h = http.Request.Headers.Authorization.ToString();
        var sub = await jwt.Verify(h.StartsWith("Bearer ") ? h[7..] : "");
        if (sub is null) throw ApiException.Unauthorized("Please sign in");
        var u = await db.One("SELECT id, email, name, is_admin FROM users WHERE id = @sub AND active = 1", new { sub });
        if (u is null) throw ApiException.Unauthorized("User not active");
        var user = new AuthUser(u.Int("id"), u.Str("email"), u.Str("name"), u.Bool("is_admin"));
        http.Items["user"] = user;

        if (!ctx.RouteData.Values.TryGetValue("pid", out var pidRaw)) return;
        if (!int.TryParse(Convert.ToString(pidRaw), out var pid)) throw ApiException.Forbidden("Bad property");
        Access? access = null;
        if (user.IsAdmin)
        {
            if (await db.One("SELECT id FROM properties WHERE id = @pid", new { pid }) is not null)
                access = new Access(pid, "admin", Permissions.Keys);
        }
        else
        {
            var r = await db.One("SELECT role, permissions FROM user_properties WHERE user_id = @uid AND property_id = @pid",
                new { uid = user.Id, pid });
            if (r is not null)
                access = new Access(pid, r.Str("role"), JsonSerializer.Deserialize<string[]>(r["permissions"]!.ToString()!) ?? []);
        }
        if (access is null) throw ApiException.Forbidden("No access to this property");
        http.Items["access"] = access;
        var need = meta.OfType<PermAttribute>().FirstOrDefault()?.Perm;
        if (need is not null && !access.Permissions.Contains(need)) throw ApiException.Forbidden("No access: " + Permissions.All[need]);
    }
}

/// <summary>Base for API controllers: current user / access from the AuthFilter, and 201 for POST like before.</summary>
public abstract class PmsController : ControllerBase
{
    protected AuthUser CurrentUser => (AuthUser)HttpContext.Items["user"]!;
    protected Access CurrentAccess => (Access)HttpContext.Items["access"]!;
    protected static ObjectResult Created201(object? body) => new(body) { StatusCode = 201 };
}
