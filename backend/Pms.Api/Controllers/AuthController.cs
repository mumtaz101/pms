using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Pms.Api.Auth;

namespace Pms.Api.Controllers;

[Route("api/auth")]
public class AuthController(Db.Db db, Jwt jwt) : PmsController
{
    [Public, HttpPost("login")]
    public async Task<IActionResult> Login([FromBody] JsonObject? b)
    {
        var email = (b.Str("email") ?? "").Trim().ToLowerInvariant();
        var u = await db.One("SELECT id, email, name, is_admin, password_hash FROM users WHERE LOWER(email) = @email AND active = 1", new { email });
        if (u is null || !SafeVerify(b.Str("password") ?? "", u.Str("password_hash")))
            throw ApiException.Unauthorized("Wrong email or password");
        var user = new AuthUser(u.Int("id"), u.Str("email"), u.Str("name"), u.Bool("is_admin"));
        await db.Exec("INSERT INTO audit_log (user_id, entity, entity_id, action) VALUES (@id, 'user', @id, 'login')", new { id = user.Id });
        return Created201(new { token = jwt.Sign(user.Id), user = await Profile(user) });
    }

    [HttpGet("me")]
    public Task<object> Me() => Profile(CurrentUser);

    /// <summary>Set or change your own PIN (4–6 digits). Needs your password. Managers use it to approve reversals.</summary>
    [HttpPost("pin")]
    public async Task<IActionResult> SetPin([FromBody] JsonObject? b)
    {
        var u = await db.One("SELECT password_hash FROM users WHERE id = @id", new { id = CurrentUser.Id });
        if (u is null || !SafeVerify(b.Str("password") ?? "", u.Str("password_hash"))) throw ApiException.BadRequest("Password is wrong");
        var pin = (b.Str("pin") ?? "").Trim();
        if (pin.Length is < 4 or > 6 || !pin.All(char.IsAsciiDigit)) throw ApiException.BadRequest("PIN must be 4 to 6 digits");
        await db.Exec("UPDATE users SET pin_hash = @h WHERE id = @id", new { id = CurrentUser.Id, h = BCrypt.Net.BCrypt.HashPassword(pin, 10) });
        await db.Exec("INSERT INTO audit_log (user_id, entity, entity_id, action) VALUES (@id, 'user', @id, 'pin_set')", new { id = CurrentUser.Id });
        return Created201(new { ok = true });
    }

    static bool SafeVerify(string password, string hash)
    {
        try { return BCrypt.Net.BCrypt.Verify(password, hash); } catch { return false; }
    }

    /// <summary>User plus the properties they can open and their rights on each.</summary>
    async Task<object> Profile(AuthUser u)
    {
        List<Db.Row> properties;
        if (u.IsAdmin)
        {
            properties = await db.Q("SELECT id, code, name, city, business_date FROM properties ORDER BY id");
            foreach (var p in properties) { p["role"] = "admin"; p["permissions"] = Permissions.Keys; }
        }
        else
        {
            properties = await db.Q(
                @"SELECT p.id, p.code, p.name, p.city, p.business_date, up.role, up.permissions
                    FROM user_properties up JOIN properties p ON p.id = up.property_id
                   WHERE up.user_id = @id ORDER BY p.id", new { id = u.Id });
        }
        var hasPin = (await db.One("SELECT CASE WHEN pin_hash IS NULL THEN 0 ELSE 1 END AS p FROM users WHERE id = @id", new { id = u.Id }))?.Int("p") == 1;
        return new { id = u.Id, email = u.Email, name = u.Name, is_admin = u.IsAdmin, has_pin = hasPin, properties };
    }
}

[Route("api/health")]
public class HealthController : PmsController
{
    [Public, HttpGet]
    public object Health() => new { ok = true };
}
