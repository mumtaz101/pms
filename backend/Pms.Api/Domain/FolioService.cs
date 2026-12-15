using System.Text.Json.Nodes;
using Pms.Api.Auth;
using Pms.Api.Db;

namespace Pms.Api.Domain;

/// <summary>
/// Folio posting. Charges go left (debit), payments right (credit). Nothing is deleted or edited:
/// a reversal (199, 299, 399, 499, 599, 699, 999) is a minus line, needs a manager PIN and a reason,
/// keeps the GL of the original line, and reverses the linked discount, service charge and tax in the same ratio.
/// </summary>
public class FolioService(Db.Db db)
{
    public static readonly string[] Reasons = ["Wrong room", "Wrong amount", "Guest complaint", "Duplicate posting", "Other"];

    public static async Task<int> NewFolio(Tx c, int pid, string kind, int? resId, string name, int? userId)
    {
        var no = await c.Scalar<int>("UPDATE properties SET next_folio_no = next_folio_no + 1 OUTPUT DELETED.next_folio_no WHERE id = @pid", new { pid });
        return await c.Scalar<int>(
            @"INSERT INTO folios (property_id, folio_no, kind, reservation_id, name, created_by) OUTPUT INSERTED.id
              VALUES (@pid, @no, @kind, @resId, @name, @userId)",
            new { pid, no = (kind == "house" ? "H-" : "F-") + no, kind, resId, name, userId });
    }

    public static async Task<Dictionary<string, Row>> Codes(Tx c, int pid) =>
        (await c.Q("SELECT * FROM charge_codes WHERE property_id = @pid", new { pid })).ToDictionary(r => r.Str("code"));

    static Task<int> Line(Tx c, object args) => c.Scalar<int>(
        @"INSERT INTO folio_lines (property_id, folio_id, business_date, code, description, grp, line_type, debit, credit, gl, parent_id, reverses_id,
                                   outlet, remark, reason, room_night, reservation_room_id, user_id, approved_by)
          OUTPUT INSERTED.id
          VALUES (@pid, @folioId, @bd, @code, @desc, @grp, @type, @debit, @credit, @gl, @parent, @reverses,
                  @outlet, @remark, @reason, @night, @rrId, @userId, @approver)", args);

    static object L(int pid, int folioId, string bd, Row code, string desc, string type, decimal debit, decimal credit, int? parent = null,
        int? reverses = null, string? outlet = null, string? remark = null, string? reason = null, string? night = null, int? rrId = null,
        int? userId = null, int? approver = null, string? codeOverride = null, string? gl = null) => new
    {
        pid, folioId, bd, code = codeOverride ?? code.Str("code"), desc, grp = code.Str("grp"), type, debit, credit, gl = gl ?? code.Str("gl"),
        parent, reverses, outlet, remark, reason, night, rrId, userId, approver,
    };

    /// <summary>Tax split of a charge: discount first, then service charge (303) on net, then the other taxes on net + SC.</summary>
    public static (decimal net, decimal sc, List<(Row code, decimal amt)> taxes) Calc(Dictionary<string, Row> codes, Row code, decimal amount, decimal disc)
    {
        var net = amount - disc;
        var list = code.Str("taxes").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(codes.ContainsKey).Select(t => codes[t]).ToList();
        var scCode = list.FirstOrDefault(t => t.Str("code") == "303");
        var sc = scCode is null ? 0 : Dates.Round2(net * scCode.Dec("rate") / 100);
        var taxes = list.Where(t => t.Str("code") != "303").Select(t => (t, Dates.Round2((net + sc) * t.Dec("rate") / 100))).Where(x => x.Item2 != 0).ToList();
        return (net, sc, taxes);
    }

    /// <summary>Posts a charge with its discount, service charge and tax lines. Returns the main line id.</summary>
    public static async Task<int> PostCharge(Tx c, int pid, int folioId, Dictionary<string, Row> codes, Row code, decimal amount, decimal disc,
        string? outlet, string? remark, int? userId, string bd, string? desc = null, string? night = null, int? rrId = null)
    {
        var (_, sc, taxes) = Calc(codes, code, amount, disc);
        var main = await Line(c, L(pid, folioId, bd, code, desc ?? code.Str("name"), "charge", amount, 0, outlet: outlet, remark: remark,
            night: night, rrId: rrId, userId: userId));
        if (disc > 0 && codes.TryGetValue("907", out var d907))
            await Line(c, L(pid, folioId, bd, d907, "Discount on " + code.Str("code") + " " + code.Str("name"), "disc", 0, disc, main, userId: userId));
        if (sc != 0) await Line(c, L(pid, folioId, bd, codes["303"], codes["303"].Str("name"), "sc", sc, 0, main, userId: userId));
        foreach (var (t, amt) in taxes) await Line(c, L(pid, folioId, bd, t, t.Str("name"), "tax", amt, 0, main, userId: userId));
        return main;
    }

    public static async Task<decimal> Balance(Tx c, int folioId) =>
        await c.Scalar<decimal>("SELECT COALESCE(SUM(debit - credit), 0) FROM folio_lines WHERE folio_id = @folioId", new { folioId });

    /// <summary>User whose PIN this is and who may approve reversals on the property (admin, or folio.reverse).</summary>
    public static async Task<int?> Approver(Tx c, int pid, string? pin)
    {
        if (string.IsNullOrEmpty(pin)) return null;
        var users = await c.Q(
            @"SELECT u.id, u.pin_hash, u.is_admin, up.permissions FROM users u LEFT JOIN user_properties up ON up.user_id = u.id AND up.property_id = @pid
               WHERE u.active = 1 AND u.pin_hash IS NOT NULL AND (u.is_admin = 1 OR up.user_id IS NOT NULL)", new { pid });
        foreach (var u in users)
        {
            var may = u.Bool("is_admin") || (u["permissions"] is JsonArray a && a.Any(x => x?.GetValue<string>() == "folio.reverse"));
            if (!may) continue;
            try { if (BCrypt.Net.BCrypt.Verify(pin, u.Str("pin_hash"))) return u.Int("id"); } catch { /* bad hash */ }
        }
        return null;
    }

    static decimal Amount(JsonObject? b, string k, string name, bool allowZero = false)
    {
        var n = b.Num(k);
        if (b.Missing(k) && allowZero) return 0;
        if (double.IsNaN(n) || double.IsInfinity(n) || n < 0 || (!allowZero && n == 0) || n > 1e9)
            throw ApiException.BadRequest($"{name}: enter an amount{(allowZero ? "" : " above 0")}");
        var d = (decimal)n;
        if (Dates.Round2(d) != d) throw ApiException.BadRequest($"{name}: at most 2 decimals");
        return d;
    }

    /// <summary>
    /// One posting from the Post charges dialog. Body: code, amount, discount?, outlet?, remark?,
    /// and for a reversal code: reverses_id (line to reverse), reason, pin (manager).
    /// </summary>
    public Task<object> Post(int pid, int folioId, AuthUser user, JsonObject? b) => db.InTx(c => PostTx(c, pid, folioId, user, b));

    public static async Task<object> PostTx(Tx c, int pid, int folioId, AuthUser user, JsonObject? b)
    {
        var folio = await c.One("SELECT * FROM folios WITH (UPDLOCK, ROWLOCK) WHERE id = @folioId AND property_id = @pid", new { folioId, pid })
            ?? throw ApiException.NotFound("Folio not found");
        if (folio.Str("status") != "open") throw ApiException.BadRequest("This folio is closed");
        var bd = (await c.One("SELECT business_date FROM properties WHERE id = @pid", new { pid }))!.Str("business_date");
        var codes = await Codes(c, pid);
        var codeStr = (b.Str("code") ?? "").Trim();
        if (!codes.TryGetValue(codeStr, out var code)) throw ApiException.BadRequest($"Code {codeStr} is not in the charge code list");
        if (!code.Bool("active")) throw ApiException.BadRequest($"Code {codeStr} is disabled");
        var amount = Amount(b, "amount", "Amount");
        var remark = b.StrOrNull("remark")?.Trim();
        if (remark?.Length > 400) throw ApiException.BadRequest("Remark is too long");
        var kind = code.Str("kind");
        int mainId;
        string msg;

        if (kind == "charge")
        {
            var disc = Amount(b, "discount", "Discount", allowZero: true);
            if (disc >= amount) throw ApiException.BadRequest("Discount must be less than the amount");
            string? outlet = null;
            if (code.Bool("outlet_required"))
            {
                outlet = b.StrOrNull("outlet")?.Trim();
                if (outlet is null) throw ApiException.BadRequest($"Code {codeStr} needs an outlet");
                if (await c.One("SELECT id FROM outlets WHERE property_id = @pid AND name = @outlet AND active = 1", new { pid, outlet }) is null)
                    throw ApiException.BadRequest("Unknown outlet " + outlet);
            }
            mainId = await PostCharge(c, pid, folioId, codes, code, amount, disc, outlet, remark, user.Id, bd);
            msg = $"{codeStr} {code.Str("name")}: {amount:N0} posted";
        }
        else if (kind == "payment")
        {
            mainId = await Line(c, L(pid, folioId, bd, code, code.Str("name"), "payment", 0, amount, remark: remark, userId: user.Id));
            msg = $"{codeStr} {code.Str("name")}: {amount:N0} received";
        }
        else
        {
            // Reversal: no Reverse button; the user types the reversal code and picks the posting.
            var rid = b.Num("reverses_id");
            if (!J.IsInt(rid) || rid <= 0 || rid > int.MaxValue) throw ApiException.BadRequest("Pick the posting to reverse");
            var orig = await c.One("SELECT * FROM folio_lines WHERE id = @id AND folio_id = @folioId", new { id = (int)rid, folioId })
                ?? throw ApiException.BadRequest("That posting is not on this folio");
            var origType = orig.Str("line_type");
            if (origType is not ("charge" or "payment")) throw ApiException.BadRequest("Only a charge or a payment can be reversed");
            var origCode = codes.GetValueOrDefault(orig.Str("code"));
            if (origCode?.StrOrNull("reversal_code") != codeStr)
                throw ApiException.BadRequest($"{orig.Str("code")} is reversed with code {origCode?.StrOrNull("reversal_code") ?? "?"}, not {codeStr}");
            var full = origType == "charge" ? orig.Dec("debit") : orig.Dec("credit");
            var left = full - orig.Dec("reversed");
            if (amount > left) throw ApiException.BadRequest($"At most {left:N2} is left to reverse on this posting");
            var reason = b.Str("reason");
            if (reason is null || !Reasons.Contains(reason)) throw ApiException.BadRequest("Pick a reason: " + string.Join(", ", Reasons));
            if (reason == "Other" && remark is null) throw ApiException.BadRequest("Write a remark when the reason is Other");
            var approver = await Approver(c, pid, b.Str("pin")) ?? throw ApiException.Forbidden("Manager PIN is wrong");
            await c.Exec("UPDATE folio_lines SET reversed = reversed + @amount WHERE id = @id", new { amount, id = orig.Int("id") });

            if (origType == "payment")
            {
                mainId = await Line(c, L(pid, folioId, bd, code, "Refund / reversal · " + orig.Str("description"), "refund", 0, -amount,
                    reverses: orig.Int("id"), remark: remark, reason: reason, userId: user.Id, approver: approver, gl: orig.Str("gl")));
            }
            else
            {
                // Same GL as the original (contra). Linked discount / SC / tax reverse in the same ratio.
                var ratio = amount / full;
                mainId = await Line(c, L(pid, folioId, bd, code, "Reversal · " + orig.Str("description"), "rev", -amount, 0,
                    reverses: orig.Int("id"), outlet: orig.StrOrNull("outlet"), remark: remark, reason: reason,
                    night: orig.StrOrNull("room_night"), rrId: orig["reservation_room_id"] as int?, userId: user.Id, approver: approver, gl: orig.Str("gl")));
                var kids = await c.Q("SELECT * FROM folio_lines WHERE parent_id = @id AND line_type IN ('disc', 'sc', 'tax') ORDER BY id", new { id = orig.Int("id") });
                // The last part of a full reversal takes whatever is left, so rounding never leaves cents behind.
                var closing = amount == left;
                foreach (var k in kids)
                {
                    var isDisc = k.Str("line_type") == "disc";
                    var kFull = isDisc ? k.Dec("credit") : k.Dec("debit");
                    var part = closing ? kFull - k.Dec("reversed") : Math.Min(kFull - k.Dec("reversed"), Dates.Round2(kFull * ratio));
                    if (part == 0) continue;
                    await c.Exec("UPDATE folio_lines SET reversed = reversed + @part WHERE id = @id", new { part, id = k.Int("id") });
                    var rcode = isDisc ? code : codes["399"];
                    await Line(c, L(pid, folioId, bd, rcode, "Reversal · " + k.Str("description"), "rev_child", isDisc ? 0 : -part, isDisc ? -part : 0,
                        parent: mainId, reverses: k.Int("id"), reason: reason, userId: user.Id, approver: approver, gl: k.Str("gl")));
                }
            }
            msg = $"{codeStr} {code.Str("name")}: {amount:N0} reversed";
        }
        await c.Exec(
            "INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES (@pid, @uid, 'folio', @folioId, 'post', @detail)",
            new { pid, uid = user.Id, folioId, detail = System.Text.Json.JsonSerializer.Serialize(new { code = codeStr, amount, line = mainId }) });
        return new { ok = true, line_id = mainId, message = msg, balance = await Balance(c, folioId) };
    }

    public async Task<Row> Get(int pid, int folioId)
    {
        var f = await db.One(
            @"SELECT f.*, re.res_no, re.status AS res_status, re.arrival, re.departure, re.phone, re.company, re.source, re.grand_total AS estimate,
                     (SELECT STRING_AGG(r.number, ', ') FROM reservation_rooms rr JOIN rooms r ON r.id = rr.room_id
                       WHERE rr.reservation_id = re.id AND rr.status = 'active') AS room_numbers
                FROM folios f LEFT JOIN reservations re ON re.id = f.reservation_id
               WHERE f.id = @folioId AND f.property_id = @pid", new { folioId, pid }) ?? throw ApiException.NotFound("Folio not found");
        var lines = await db.Q(
            @"SELECT l.id, l.business_date, l.code, l.description, l.grp, l.line_type, l.debit, l.credit, l.gl, l.parent_id, l.reverses_id, l.reversed,
                     l.outlet, l.remark, l.reason, l.room_night, l.created_at, u.name AS user_name, a.name AS approved_by_name
                FROM folio_lines l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users a ON a.id = l.approved_by
               WHERE l.folio_id = @folioId ORDER BY COALESCE(l.parent_id, l.id), l.id", new { folioId });
        // For a reversal line, count it under the type of the line it reverses (so tax reversals lower the tax total, etc.).
        var byId = lines.ToDictionary(l => l.Int("id"));
        string T(Row l) => l.Str("line_type") switch
        {
            "rev" => "charge",
            "refund" => "payment",
            "rev_child" when l["reverses_id"] is int r && byId.TryGetValue(r, out var o) => o.Str("line_type"),
            var t => t,
        };
        string C(Row l) => l.Str("line_type") == "refund" && l["reverses_id"] is int r && byId.TryGetValue(r, out var o) ? o.Str("code") : l.Str("code");
        decimal Sum(Func<Row, bool> f, string col) => lines.Where(f).Sum(l => l.Dec(col));
        var charges = Sum(_ => true, "debit");
        var payments = Sum(_ => true, "credit");
        f["lines"] = lines;
        f["totals"] = new
        {
            charges, payments, balance = charges - payments,
            gross = Sum(l => T(l) == "charge", "debit"),
            service_charge = Sum(l => T(l) == "sc", "debit"),
            tax = Sum(l => T(l) == "tax", "debit"),
            discount = Sum(l => T(l) == "disc" || (T(l) == "payment" && C(l) == "907"), "credit"),
            deposit = Sum(l => T(l) == "payment" && C(l) == "906", "credit"),
            paid = Sum(l => T(l) == "payment" && C(l) is not ("906" or "907"), "credit"),
        };
        return f;
    }

    public Task<List<Row>> List(int pid, IQueryCollection f)
    {
        string? F(string k) => f.TryGetValue(k, out var v) && !string.IsNullOrEmpty(v) ? v.ToString() : null;
        var where = new List<string> { "f.property_id = @pid" };
        var args = new Dapper.DynamicParameters(new { pid });
        if (F("kind") is "guest" or "house") { args.Add("kind", F("kind")); where.Add("f.kind = @kind"); }
        if (F("status") is "open" or "closed") { args.Add("status", F("status")); where.Add("f.status = @status"); }
        if (F("q") is string q) { args.Add("q", "%" + q + "%"); where.Add("(f.name LIKE @q OR f.folio_no LIKE @q)"); }
        return db.Q(
            $@"SELECT TOP 300 f.id, f.folio_no, f.kind, f.name, f.status, f.reservation_id, f.created_at, f.closed_at,
                      COALESCE((SELECT SUM(debit) FROM folio_lines l WHERE l.folio_id = f.id), 0) AS charges,
                      COALESCE((SELECT SUM(credit) FROM folio_lines l WHERE l.folio_id = f.id), 0) AS payments,
                      COALESCE((SELECT SUM(debit - credit) FROM folio_lines l WHERE l.folio_id = f.id), 0) AS balance
                 FROM folios f WHERE {string.Join(" AND ", where)} ORDER BY f.status DESC, f.id DESC", args);
    }

    public async Task<Row> CreateHouse(int pid, AuthUser user, JsonObject? b)
    {
        var name = b.Required("name", "Account name");
        if (name.Length > 200) throw ApiException.BadRequest("Name is too long");
        var id = await db.InTx(c => NewFolio(c, pid, "house", null, name, user.Id));
        return await Get(pid, id);
    }

    /// <summary>Close a house account. Balance must be zero.</summary>
    public Task<object> CloseHouse(int pid, int folioId, AuthUser user) => db.InTx<object>(async c =>
    {
        var f = await c.One("SELECT * FROM folios WITH (UPDLOCK, ROWLOCK) WHERE id = @folioId AND property_id = @pid", new { folioId, pid })
            ?? throw ApiException.NotFound("Folio not found");
        if (f.Str("kind") != "house") throw ApiException.BadRequest("A guest folio closes at check-out");
        if (f.Str("status") != "open") throw ApiException.BadRequest("Already closed");
        var bal = await Balance(c, folioId);
        if (bal != 0) throw ApiException.Conflict($"Balance is {bal:N2}. Settle it to zero first.", new { balance = bal });
        await c.Exec("UPDATE folios SET status = 'closed', closed_at = SYSUTCDATETIME() WHERE id = @folioId", new { folioId });
        return new { ok = true };
    });
}
