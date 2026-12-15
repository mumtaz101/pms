using System.Text.Json;
using System.Text.Json.Nodes;
using Pms.Api.Auth;
using Pms.Api.Db;

namespace Pms.Api.Domain;

/// <summary>Front desk: arrivals / in-house / departures lists, check-in, check-out and the night audit.</summary>
public class FrontDeskService(Db.Db db, ReservationsService reservations)
{
    static Task Audit(Tx c, int pid, int user, int id, string action, object detail) => ReservationsService.Audit(c, pid, user, id, action, detail);

    public async Task<List<Row>> List(int pid, IQueryCollection f)
    {
        string? F(string k) => f.TryGetValue(k, out var v) && !string.IsNullOrEmpty(v) ? v.ToString() : null;
        var bd = (await db.One("SELECT business_date FROM properties WHERE id = @pid", new { pid }) ?? throw ApiException.NotFound()).Str("business_date");
        var args = new Dapper.DynamicParameters(new { pid, bd });
        var where = new List<string> { "re.property_id = @pid" };
        where.Add(F("tab") switch
        {
            "arrivals" => "re.arrival = @bd AND re.status IN ('tentative', 'confirmed', 'in_house')",
            "inhouse" => "re.status = 'in_house'",
            "departures" => "((re.status = 'in_house' AND re.departure <= @bd) OR (re.status = 'checked_out' AND re.departure = @bd))",
            _ => "1 = 1",
        });
        if (F("q") is string q)
        {
            args.Add("q", "%" + q + "%");
            where.Add(@"(re.guest_name LIKE @q OR re.res_no LIKE @q OR re.phone LIKE @q OR re.company LIKE @q
                        OR EXISTS (SELECT 1 FROM reservation_rooms rr JOIN rooms r ON r.id = rr.room_id WHERE rr.reservation_id = re.id AND r.number LIKE @q))");
        }
        var order = F("tab") == "all" || F("tab") is null ? "re.arrival DESC, re.id DESC" : "re.status, re.arrival, re.id";
        return await db.Q(
            $@"SELECT TOP 300 re.id, re.res_no, re.status, re.guest_name, re.phone, re.company, re.source, re.arrival, re.departure, re.grand_total,
                      re.checked_in_at, re.checked_out_at, DATEDIFF(day, re.arrival, re.departure) AS nights,
                      (SELECT COUNT(*) FROM reservation_rooms rr WHERE rr.reservation_id = re.id AND rr.status = 'active') AS rooms,
                      (SELECT COUNT(*) FROM reservation_rooms rr WHERE rr.reservation_id = re.id AND rr.status = 'active' AND rr.room_id IS NULL) AS unassigned,
                      (SELECT STRING_AGG(x.code, ', ') FROM (SELECT DISTINCT rt.code FROM reservation_rooms rr JOIN room_types rt ON rt.id = rr.room_type_id
                         WHERE rr.reservation_id = re.id) x) AS types,
                      (SELECT STRING_AGG(r.number + ':' + r.hk_status, ', ') WITHIN GROUP (ORDER BY r.number) FROM reservation_rooms rr JOIN rooms r ON r.id = rr.room_id
                         WHERE rr.reservation_id = re.id AND rr.status = 'active') AS room_hk,
                      fo.id AS folio_id, fo.status AS folio_status,
                      (SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM folio_lines l WHERE l.folio_id = fo.id) AS balance
                 FROM reservations re LEFT JOIN folios fo ON fo.reservation_id = re.id
                WHERE {string.Join(" AND ", where)} ORDER BY {order}", args);
    }

    public async Task<object> Counts(int pid)
    {
        var r = await db.One(
            @"SELECT p.business_date,
                     (SELECT COUNT(*) FROM reservations re WHERE re.property_id = p.id AND re.arrival = p.business_date AND re.status IN ('tentative', 'confirmed')) AS arrivals_due,
                     (SELECT COUNT(*) FROM reservations re WHERE re.property_id = p.id AND re.arrival = p.business_date AND re.status = 'in_house') AS arrived,
                     (SELECT COUNT(*) FROM reservations re WHERE re.property_id = p.id AND re.status = 'in_house') AS in_house,
                     (SELECT COUNT(*) FROM reservations re WHERE re.property_id = p.id AND re.status = 'in_house' AND re.departure <= p.business_date) AS departures_due,
                     (SELECT COUNT(*) FROM reservations re WHERE re.property_id = p.id AND re.status = 'checked_out' AND re.departure = p.business_date) AS departed
                FROM properties p WHERE p.id = @pid", new { pid });
        return r ?? throw ApiException.NotFound();
    }

    /// <summary>Why a reservation cannot be checked in now. level block = never; override = a user with reservations.override may go on.</summary>
    async Task<List<Issue>> CheckInIssues(Tx c, int pid, Row res, string bd)
    {
        var issues = new List<Issue>();
        var st = res.Str("status");
        if (st is not ("tentative" or "confirmed")) { issues.Add(new("block", null, $"Reservation is {st.Replace('_', ' ')}")); return issues; }
        if (res.Str("arrival") != bd)
            issues.Add(new("block", null, Dates.Lt(bd, res.Str("arrival"))
                ? $"Arrival is {res.Str("arrival")}, business date is {bd}. Change the arrival date first."
                : $"Arrival was {res.Str("arrival")}. Change the arrival to today or mark it no-show."));
        var lines = await c.Q(
            @"SELECT rr.id, rr.room_id, r.number, r.hk_status, rt.name AS type_name FROM reservation_rooms rr
                JOIN room_types rt ON rt.id = rr.room_type_id LEFT JOIN rooms r ON r.id = rr.room_id
               WHERE rr.reservation_id = @id AND rr.status = 'active' ORDER BY rr.id", new { id = res.Int("id") });
        var n = 0;
        foreach (var l in lines)
        {
            n++;
            if (l["room_id"] is null) { issues.Add(new("block", n, $"Room {n} ({l.Str("type_name")}): assign a room number first")); continue; }
            var no = l.Str("number");
            var occ = await c.One(
                @"SELECT TOP 1 re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
                   WHERE rr.room_id = @room AND rr.status = 'active' AND re.status = 'in_house' AND re.id <> @id",
                new { room = l.Int("room_id"), id = res.Int("id") });
            if (occ is not null) issues.Add(new("block", n, $"Room {no} is still occupied ({occ.Str("res_no")} has not checked out)"));
            if (l.Str("hk_status") == "dirty") issues.Add(new("override", n, $"Room {no} is dirty"));
        }
        return issues;
    }

    /// <summary>Reservation + folio summary + check-in issues for the front desk detail card.</summary>
    public async Task<Row> Detail(int pid, int id)
    {
        var res = await reservations.Get(pid, id);
        await using var conn = await db.Open();
        var c = new Tx(conn, null);
        var bd = (await c.One("SELECT business_date FROM properties WHERE id = @pid", new { pid }))!.Str("business_date");
        var folio = await c.One(
            @"SELECT f.id, f.folio_no, f.status, COALESCE((SELECT SUM(debit) FROM folio_lines l WHERE l.folio_id = f.id), 0) AS charges,
                     COALESCE((SELECT SUM(credit) FROM folio_lines l WHERE l.folio_id = f.id), 0) AS payments,
                     COALESCE((SELECT SUM(debit - credit) FROM folio_lines l WHERE l.folio_id = f.id), 0) AS balance
                FROM folios f WHERE f.reservation_id = @id", new { id });
        var hk = await c.Q(
            "SELECT rr.id AS line_id, r.id AS room_id, r.number, r.hk_status FROM reservation_rooms rr JOIN rooms r ON r.id = rr.room_id WHERE rr.reservation_id = @id",
            new { id });
        res["folio"] = folio;
        res["room_status"] = hk;
        res["business_date"] = bd;
        res["checkin_issues"] = await CheckInIssues(c, pid, res, bd);
        return res;
    }

    /// <summary>Opens the guest folio before arrival (for an advance deposit) or returns the one that exists.</summary>
    public Task<object> OpenFolio(int pid, int id, AuthUser user) => db.InTx<object>(async c =>
    {
        var res = await c.One("SELECT * FROM reservations WITH (UPDLOCK, ROWLOCK) WHERE id = @id AND property_id = @pid", new { id, pid })
            ?? throw ApiException.NotFound("Reservation not found");
        var f = await c.One("SELECT id FROM folios WHERE reservation_id = @id", new { id });
        if (f is not null) return new { folio_id = f.Int("id") };
        if (res.Str("status") is not ("tentative" or "confirmed" or "in_house")) throw ApiException.BadRequest("This reservation cannot get a folio");
        return new { folio_id = await FolioService.NewFolio(c, pid, "guest", id, res.Str("guest_name"), user.Id) };
    });

    /// <summary>
    /// Check-in: arrival = business date, every room assigned, not occupied; dirty room needs override.
    /// Opens the folio and can take a first payment / advance (payment: { code, amount, remark }).
    /// </summary>
    public Task<object> CheckIn(int pid, int id, AuthUser user, Access access, JsonObject? b) => db.InTx<object>(async c =>
    {
        await c.LockProperty(pid);
        var res = await c.One("SELECT * FROM reservations WITH (UPDLOCK, ROWLOCK) WHERE id = @id AND property_id = @pid", new { id, pid })
            ?? throw ApiException.NotFound("Reservation not found");
        var bd = (await c.One("SELECT business_date FROM properties WHERE id = @pid", new { pid }))!.Str("business_date");
        var issues = await CheckInIssues(c, pid, res, bd);
        var blocks = issues.Where(i => i.level == "block").ToList();
        if (blocks.Count > 0) throw ApiException.Conflict(string.Join("\n", blocks.Select(i => i.msg)), new { issues });
        if (issues.Count > 0)
        {
            if (!b.Truthy("override")) throw ApiException.Conflict(string.Join("\n", issues.Select(i => i.msg)), new { issues, needs_override = true });
            if (!access.Permissions.Contains("reservations.override")) throw ApiException.Forbidden("Only a manager can check in to a dirty room", new { issues });
        }
        var folio = await c.One("SELECT id FROM folios WHERE reservation_id = @id", new { id });
        var folioId = folio?.Int("id") ?? await FolioService.NewFolio(c, pid, "guest", id, res.Str("guest_name"), user.Id);
        await c.Exec("UPDATE reservations SET status = 'in_house', checked_in_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME() WHERE id = @id", new { id });
        await Audit(c, pid, user.Id, id, "check_in", new { folio = folioId, overridden = issues.Select(i => i.msg) });
        // First payment / advance goes through the normal posting (same checks as the Post charges dialog), same transaction.
        object? payment = null;
        if (b.Get("payment") is JsonObject p && p.Truthy("amount"))
            payment = await FolioService.PostTx(c, pid, folioId, user, p);
        return new { ok = true, folio_id = folioId, payment };
    });

    /// <summary>
    /// Check-out: folio balance must be zero. Early departure (before the departure date) needs early = true and
    /// shortens the stay to today so the room is free again. Rooms become dirty, the folio closes.
    /// </summary>
    public Task<object> CheckOut(int pid, int id, AuthUser user, JsonObject? b) => db.InTx<object>(async c =>
    {
        await c.LockProperty(pid);
        var res = await c.One("SELECT * FROM reservations WITH (UPDLOCK, ROWLOCK) WHERE id = @id AND property_id = @pid", new { id, pid })
            ?? throw ApiException.NotFound("Reservation not found");
        if (res.Str("status") != "in_house") throw ApiException.BadRequest("Only an in-house guest can check out");
        var bd = (await c.One("SELECT business_date FROM properties WHERE id = @pid", new { pid }))!.Str("business_date");
        var folio = await c.One("SELECT * FROM folios WITH (UPDLOCK, ROWLOCK) WHERE reservation_id = @id", new { id });
        var balance = folio is null ? 0 : await FolioService.Balance(c, folio.Int("id"));
        if (balance != 0)
            throw ApiException.Conflict(balance > 0 ? $"Balance due {balance:N2}. Take payment first." : $"Guest has a credit of {-balance:N2}. Refund it (999) first.",
                new { balance });
        var early = Dates.Lt(bd, res.Str("departure"));
        if (early && !b.Truthy("early"))
            throw ApiException.Conflict($"Departure is {res.Str("departure")}. This is an early check-out.", new { needs_early = true });
        // Stay ends today (a same-day check-out keeps one night): drop the unused nights so the rooms show free again.
        var newDep = Dates.Lt(res.Str("arrival"), bd) ? bd : Dates.Add(res.Str("arrival"), 1);
        if (early && Dates.Lt(newDep, res.Str("departure")))
        {
            await c.Exec(
                @"DELETE n FROM reservation_nights n JOIN reservation_rooms rr ON rr.id = n.reservation_room_id
                   WHERE rr.reservation_id = @id AND n.day >= @newDep", new { id, newDep });
            await c.Exec(
                @"UPDATE rr SET departure = @newDep, room_total = COALESCE((SELECT SUM(rate) FROM reservation_nights n WHERE n.reservation_room_id = rr.id), 0)
                    FROM reservation_rooms rr WHERE rr.reservation_id = @id AND rr.departure > @newDep", new { id, newDep });
            await c.Exec("UPDATE reservations SET departure = @newDep WHERE id = @id", new { id, newDep });
        }
        await c.Exec(
            @"UPDATE r SET hk_status = 'dirty' FROM rooms r JOIN reservation_rooms rr ON rr.room_id = r.id
               WHERE rr.reservation_id = @id AND rr.status = 'active'", new { id });
        if (folio is not null) await c.Exec("UPDATE folios SET status = 'closed', closed_at = SYSUTCDATETIME() WHERE id = @fid", new { fid = folio.Int("id") });
        await c.Exec("UPDATE reservations SET status = 'checked_out', checked_out_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME() WHERE id = @id", new { id });
        await Audit(c, pid, user.Id, id, "check_out", new { early, departure = early ? newDep : res.Str("departure") });
        return new { ok = true, early };
    });

    public async Task<object> SetHk(int pid, int roomId, AuthUser user, JsonObject? b)
    {
        var v = b.Str("hk_status");
        if (v is not ("clean" or "dirty" or "inspected")) throw ApiException.BadRequest("hk_status must be clean, dirty or inspected");
        var r = await db.One("UPDATE rooms SET hk_status = @v OUTPUT INSERTED.id, INSERTED.number, INSERTED.hk_status WHERE id = @roomId AND property_id = @pid",
            new { v, roomId, pid }) ?? throw ApiException.NotFound("Room not found");
        await db.Exec("INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES (@pid, @uid, 'room', @roomId, 'hk', @d)",
            new { pid, uid = user.Id, roomId, d = JsonSerializer.Serialize(new { hk_status = v }) });
        return r;
    }

    // ---------------- night audit ----------------

    /// <summary>What the night audit will do / what stops it.</summary>
    public async Task<object> AuditPreview(int pid)
    {
        await using var conn = await db.Open();
        return await Preview(new Tx(conn, null), pid);
    }

    static async Task<Dictionary<string, object?>> Preview(Tx c, int pid)
    {
        var bd = (await c.One("SELECT business_date FROM properties WHERE id = @pid", new { pid }) ?? throw ApiException.NotFound()).Str("business_date");
        var pendingArrivals = await c.Q(
            "SELECT id, res_no, guest_name, status FROM reservations WHERE property_id = @pid AND arrival <= @bd AND status IN ('tentative', 'confirmed') ORDER BY res_no",
            new { pid, bd });
        var pendingDepartures = await c.Q(
            "SELECT id, res_no, guest_name, departure FROM reservations WHERE property_id = @pid AND status = 'in_house' AND departure <= @bd ORDER BY res_no",
            new { pid, bd });
        var nights = await c.Q(
            @"SELECT re.id AS reservation_id, re.res_no, re.guest_name, rr.id AS line_id, r.number AS room,
                     COALESCE(n.rate, (SELECT TOP 1 n2.rate FROM reservation_nights n2 WHERE n2.reservation_room_id = rr.id ORDER BY n2.day DESC)) AS rate,
                     CASE WHEN EXISTS (SELECT 1 FROM folio_lines l WHERE l.reservation_room_id = rr.id AND l.room_night = @bd AND l.line_type = 'charge') THEN 1 ELSE 0 END AS posted
                FROM reservations re JOIN reservation_rooms rr ON rr.reservation_id = re.id AND rr.status = 'active'
                LEFT JOIN rooms r ON r.id = rr.room_id
                LEFT JOIN reservation_nights n ON n.reservation_room_id = rr.id AND n.day = @bd
               WHERE re.property_id = @pid AND re.status = 'in_house' AND re.departure > @bd
               ORDER BY r.number", new { pid, bd });
        return new()
        {
            ["business_date"] = bd,
            ["next_date"] = Dates.Add(bd, 1),
            ["pending_arrivals"] = pendingArrivals,
            ["pending_departures"] = pendingDepartures,
            ["room_nights"] = nights,
            ["to_post"] = nights.Count(n => n.Int("posted") == 0),
            ["room_revenue"] = nights.Where(n => n.Int("posted") == 0).Sum(n => n["rate"] is null ? 0 : n.Dec("rate")),
        };
    }

    /// <summary>
    /// Night audit: blocks while guests that should have left are still in house. Pending arrivals become no-show
    /// (no_shows = true; fee = 1st night, kept on the reservation). Posts 101 room charge (+ SC + tax) for tonight to every
    /// in-house room, then moves the business date one day forward.
    /// </summary>
    public Task<object> RunAudit(int pid, AuthUser user, JsonObject? b) => db.InTx<object>(async c =>
    {
        await c.LockProperty(pid);
        var p = await Preview(c, pid);
        var bd = (string)p["business_date"]!;
        if (((List<Row>)p["pending_departures"]!).Count is var pd and > 0)
            throw ApiException.Conflict($"{pd} guest(s) should have checked out today. Check them out or extend their stay first.", new { preview = p });
        var arrivals = (List<Row>)p["pending_arrivals"]!;
        if (arrivals.Count > 0 && !b.Truthy("no_shows"))
            throw ApiException.Conflict($"{arrivals.Count} arrival(s) have not checked in. Check them in, or run with 'mark as no-show'.", new { preview = p, needs_no_shows = true });
        foreach (var a in arrivals)
        {
            var id = a.Int("id");
            var fee = await c.Scalar<decimal>(
                @"SELECT COALESCE(SUM(n.rate), 0) FROM reservation_rooms rr JOIN reservation_nights n
                    ON n.reservation_room_id = rr.id AND n.day = rr.arrival WHERE rr.reservation_id = @id AND rr.status = 'active'", new { id });
            await c.Exec(
                @"UPDATE reservations SET status = 'no_show', cancel_type = 'no_show', cancel_reason = 'Night audit', cancel_fee = @fee,
                         cancelled_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME() WHERE id = @id", new { id, fee });
            await c.Exec("UPDATE reservation_rooms SET status = 'cancelled' WHERE reservation_id = @id", new { id });
            await Audit(c, pid, user.Id, id, "no_show", new { reason = "Night audit", fee });
        }
        var codes = await FolioService.Codes(c, pid);
        if (!codes.TryGetValue("101", out var room)) throw ApiException.BadRequest("Charge code 101 (room charge) is missing");
        var posted = 0; decimal revenue = 0;
        foreach (var n in (List<Row>)p["room_nights"]!)
        {
            if (n.Int("posted") == 1 || n["rate"] is null) continue;
            var resId = n.Int("reservation_id");
            var folio = await c.One("SELECT id FROM folios WHERE reservation_id = @resId", new { resId });
            var folioId = folio?.Int("id") ?? await FolioService.NewFolio(c, pid, "guest", resId, n.Str("guest_name"), user.Id);
            await FolioService.PostCharge(c, pid, folioId, codes, room, n.Dec("rate"), 0, null, null, user.Id, bd,
                $"Room {n.StrOrNull("room") ?? ""} · night {bd}".Replace("Room  ·", "Room ·"), bd, n.Int("line_id"));
            posted++; revenue += n.Dec("rate");
        }
        var next = Dates.Add(bd, 1);
        await c.Exec("UPDATE properties SET business_date = @next WHERE id = @pid", new { next, pid });
        await c.Exec("INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES (@pid, @uid, 'property', @pid, 'night_audit', @d)",
            new { pid, uid = user.Id, d = JsonSerializer.Serialize(new { business_date = bd, next, posted, revenue, no_shows = arrivals.Count }) });
        return new { ok = true, business_date = next, closed_date = bd, room_nights_posted = posted, room_revenue = revenue, no_shows = arrivals.Count };
    });
}
