using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Pms.Api.Auth;
using Pms.Api.Db;
using Pms.Api.Domain;

namespace Pms.Api.Controllers;

/// <summary>Guest folios and house accounts, posting, charge codes and outlets.</summary>
[Route("api/p/{pid:int}")]
public class FoliosController(FolioService svc, Db.Db db) : PmsController
{
    /// <summary>kind = guest | house, status = open | closed, q = name / folio no.</summary>
    [HttpGet("folios"), Perm("folio.view")]
    public Task<List<Row>> List(int pid) => svc.List(pid, Request.Query);

    [HttpPost("folios"), Perm("folio.house")]
    public async Task<IActionResult> CreateHouse(int pid, [FromBody] JsonObject? b) => Created201(await svc.CreateHouse(pid, CurrentUser, b));

    [HttpGet("folios/{id:int}"), Perm("folio.view")]
    public Task<Row> Get(int pid, int id) => svc.Get(pid, id);

    [HttpPost("folios/{id:int}/post"), Perm("folio.post")]
    public async Task<IActionResult> Post(int pid, int id, [FromBody] JsonObject? b) => Created201(await svc.Post(pid, id, CurrentUser, b));

    [HttpPost("folios/{id:int}/close"), Perm("folio.house")]
    public async Task<IActionResult> Close(int pid, int id) => Created201(await svc.CloseHouse(pid, id, CurrentUser));

    [HttpGet("folio-reasons"), Perm("folio.view")]
    public string[] Reasons() => FolioService.Reasons;

    // ---------- charge codes ----------
    [HttpGet("charge-codes"), Perm("folio.view")]
    public Task<List<Row>> Codes(int pid) => db.Q("SELECT * FROM charge_codes WHERE property_id = @pid ORDER BY code", new { pid });

    static readonly string[] Groups = ["room", "fb", "ev", "tax", "svc", "oth", "pay"];

    async Task<object> Read(int pid, JsonObject? b, string code)
    {
        var name = b.Required("name", "Name");
        var grp = b.Str("grp");
        if (grp is null || !Groups.Contains(grp)) throw ApiException.BadRequest("Group must be one of " + string.Join(", ", Groups));
        var kind = b.Str("kind");
        if (kind is not ("charge" or "payment" or "reversal")) throw ApiException.BadRequest("Type must be charge, payment or reversal");
        var known = (await db.Q("SELECT code, grp, kind FROM charge_codes WHERE property_id = @pid", new { pid })).ToDictionary(r => r.Str("code"));
        var taxes = (b.Str("taxes") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct().ToArray();
        foreach (var t in taxes)
            if (!known.TryGetValue(t, out var k) || k.Str("grp") != "tax" || k.Str("kind") != "charge" || t == code)
                throw ApiException.BadRequest($"{t} is not a tax / service charge code");
        var rev = b.StrOrNull("reversal_code");
        if (kind == "reversal") rev = null;
        else if (rev is null || !known.TryGetValue(rev, out var rk) || rk.Str("kind") != "reversal") throw ApiException.BadRequest("Pick the reversal code (199, 299, … 999)");
        var rate = b.Missing("rate") ? 0 : b.Num("rate");
        if (double.IsNaN(rate) || rate < 0 || rate > 100) throw ApiException.BadRequest("Rate must be a percent between 0 and 100");
        return new
        {
            pid, code, name, grp, kind, taxes = kind == "charge" ? string.Join(",", taxes) : "", rate = grp == "tax" ? (decimal)rate : 0m,
            outlet = kind == "charge" && b.Truthy("outlet_required"), rev, gl = (b.Str("gl") ?? "").Trim(),
            active = !(b.Get("active") is JsonValue v && v.GetValueKind() == System.Text.Json.JsonValueKind.False),
        };
    }

    [HttpPost("charge-codes"), Perm("chargecodes.edit")]
    public async Task<IActionResult> CreateCode(int pid, [FromBody] JsonObject? b)
    {
        var code = (b.Str("code") ?? "").Trim();
        if (code.Length is < 3 or > 4 || !code.All(char.IsAsciiDigit)) throw ApiException.BadRequest("Code is a 3 or 4 digit number");
        var args = await Read(pid, b, code);
        return Created201(await db.One(
            @"INSERT INTO charge_codes (property_id, code, name, grp, kind, taxes, rate, outlet_required, reversal_code, gl, active)
              OUTPUT INSERTED.* VALUES (@pid, @code, @name, @grp, @kind, @taxes, @rate, @outlet, @rev, @gl, @active)", args));
    }

    [HttpPut("charge-codes/{code}"), Perm("chargecodes.edit")]
    public async Task<Row> UpdateCode(int pid, string code, [FromBody] JsonObject? b)
    {
        var args = await Read(pid, b, code);
        return await db.One(
            @"UPDATE charge_codes SET name = @name, grp = @grp, kind = @kind, taxes = @taxes, rate = @rate, outlet_required = @outlet,
                     reversal_code = @rev, gl = @gl, active = @active
              OUTPUT INSERTED.* WHERE property_id = @pid AND code = @code", args) ?? throw ApiException.NotFound("Code not found");
    }

    // ---------- outlets ----------
    [HttpGet("outlets"), Perm("folio.view")]
    public Task<List<Row>> Outlets(int pid) => db.Q("SELECT * FROM outlets WHERE property_id = @pid ORDER BY active DESC, name", new { pid });

    [HttpPost("outlets"), Perm("chargecodes.edit")]
    public async Task<IActionResult> CreateOutlet(int pid, [FromBody] JsonObject? b) => Created201(await db.One(
        "INSERT INTO outlets (property_id, name) OUTPUT INSERTED.* VALUES (@pid, @name)", new { pid, name = b.Required("name", "Outlet name") }));

    [HttpPatch("outlets/{id:int}"), Perm("chargecodes.edit")]
    public async Task<Row> UpdateOutlet(int pid, int id, [FromBody] JsonObject? b) => await db.One(
        "UPDATE outlets SET name = COALESCE(@name, name), active = COALESCE(@active, active) OUTPUT INSERTED.* WHERE id = @id AND property_id = @pid",
        new { pid, id, name = b.StrOrNull("name")?.Trim(), active = b.Missing("active") ? (bool?)null : b.Truthy("active") })
        ?? throw ApiException.NotFound("Outlet not found");
}
