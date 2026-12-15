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
        return new { id = u.Id, email = u.Email, name = u.Name, is_admin = u.IsAdmin, properties };
    }
}

[Route("api/health")]
public class HealthController : PmsController
{
    [Public, HttpGet]
    public object Health() => new { ok = true };
}
