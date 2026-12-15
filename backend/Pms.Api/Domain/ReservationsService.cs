using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Pms.Api.Auth;
using Pms.Api.Db;

namespace Pms.Api.Domain;

public record Issue(string level, int? line, string msg);  // level: block | override
public record NightPrice(string day, decimal rate);

public record LineInput(int room_type_id, int rate_plan_id, string arrival, string departure, int adults, int children, int? room_id);

public record QuoteLine(
    int room_type_id, int rate_plan_id, string arrival, string departure, int adults, int children, int? room_id,
    List<NightPrice> nights, decimal room_total, object room_type, object rate_plan, string? room_number);

public record Quote(
    string currency, double service_rate, double tax_rate, List<QuoteLine> lines, decimal room_total, decimal service,
    decimal tax, decimal grand_total, string arrival, string departure, List<Issue> issues, bool ok);

public partial class ReservationsService(Db.Db db)
{
    static readonly string[] Editable = ["tentative", "confirmed", "in_house"];
    public static readonly string[] Sources = ["Direct", "Walk-in", "Phone", "Email", "Company", "Agent", "Booking.com", "Expedia", "Agoda", "Website"];

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")] private static partial Regex EmailRe();

    /// <summary>
    /// Prices the room lines night by night and checks availability, restrictions, occupancy and room clashes.
    /// 'block' issues can never be saved; 'override' issues can be saved by a user with reservations.override.
    /// </summary>
    public async Task<Quote> QuoteAsync(Tx c, int pid, JsonNode? raw, int excludeRes = 0, string? originalArrival = null)
    {
        var prop = await c.One("SELECT * FROM properties WHERE id = @pid", new { pid }) ?? throw ApiException.NotFound("Property not found");
        if (raw is not JsonArray arr || arr.Count == 0) throw ApiException.BadRequest("Add at least one room");
        if (arr.Count > 20) throw ApiException.BadRequest("At most 20 rooms per reservation");
        var lines = arr.Select((n, i) =>
        {
            var l = n as JsonObject;
            var a = l.Str("arrival"); var d = l.Str("departure");
            if (!Dates.IsIso(a) || !Dates.IsIso(d)) throw ApiException.BadRequest($"Room {i + 1}: give arrival and departure dates");
            if (Dates.Le(d!, a!)) throw ApiException.BadRequest($"Room {i + 1}: departure must be after arrival");
            if (Dates.Diff(a!, d!) > 90) throw ApiException.BadRequest($"Room {i + 1}: at most 90 nights");
            static int ToInt(double x) => J.IsInt(x) && Math.Abs(x) < int.MaxValue ? (int)x : 0;
            var ad = l.Num("adults"); var ch = l.Num("children"); var rid = l.Num("room_id");
            return new LineInput(ToInt(l.Num("room_type_id")), ToInt(l.Num("rate_plan_id")), a!, d!,
                Math.Max(1, double.IsNaN(ad) || ad == 0 ? 1 : ToInt(ad)), Math.Max(0, double.IsNaN(ch) ? 0 : ToInt(ch)),
                l.Truthy("room_id") && ToInt(rid) != 0 ? ToInt(rid) : null);
        }).ToList();
        var from = lines.Min(l => l.arrival)!;
        var to = lines.Max(l => l.departure)!;

        var types = (await c.Q("SELECT * FROM room_types WHERE property_id = @pid", new { pid })).ToDictionary(t => t.Int("id"));
        var plans = (await c.Q("SELECT * FROM rate_plans WHERE property_id = @pid", new { pid })).ToDictionary(p => p.Int("id"));
        var rooms = (await c.Q("SELECT * FROM rooms WHERE property_id = @pid", new { pid })).ToDictionary(r => r.Int("id"));
        var counts = await Inventory.CountRooms(c, pid, from, to, excludeRes);
        var rx = await Inventory.LoadRestrictions(c, pid, from, to);
        var pricing = await Inventory.LoadPricing(c, pid, from, to);
        var used = new Dictionary<(int, string), int>();
        var issues = new List<Issue>();
        var outLines = new List<QuoteLine>();
        var businessDate = prop.Str("business_date");

        for (var i = 0; i < lines.Count; i++)
        {
            var l = lines[i];
            var n = i + 1;
            if (!types.TryGetValue(l.room_type_id, out var t)) throw ApiException.BadRequest($"Room {n}: pick a room type");
            if (!plans.TryGetValue(l.rate_plan_id, out var p)) throw ApiException.BadRequest($"Room {n}: pick a rate plan");
            var tid = t.Int("id"); var pidPlan = p.Int("id"); var tname = t.Str("name");
            var nights = Dates.Nights(l.arrival, l.departure);
            var isNewArrival = originalArrival is null || l.arrival != originalArrival;
            if (isNewArrival && Dates.Lt(l.arrival, businessDate))
                issues.Add(new("block", n, $"Room {n}: arrival is before the business date ({businessDate})"));
            if (l.adults > t.Int("max_adults") || l.children > t.Int("max_children") || l.adults + l.children > t.Int("max_occupancy"))
                issues.Add(new("block", n, $"Room {n}: {tname} takes max {t.Int("max_adults")} adults, {t.Int("max_children")} children, {t.Int("max_occupancy")} persons"));

            var r0 = rx(tid, l.arrival);
            if (r0.cta) issues.Add(new("override", n, $"Room {n}: {tname} is closed to arrival on {l.arrival}"));
            if (r0.min_stay > nights.Count) issues.Add(new("override", n, $"Room {n}: minimum stay is {r0.min_stay} nights from {l.arrival}"));
            if (rx(tid, l.departure).ctd) issues.Add(new("override", n, $"Room {n}: {tname} is closed to departure on {l.departure}"));

            var extra = Math.Max(0, l.adults - 2) * pricing.ExtraAdult(pidPlan, tid);
            var priced = new List<NightPrice>();
            List<string> noPrice = [], full = [], ss = [];
            foreach (var d in nights)
            {
                var bas = pricing.Rate(pidPlan, tid, d);
                if (bas is null) noPrice.Add(d);
                priced.Add(new(d, Dates.Round2((bas ?? 0) + extra)));
                used[(tid, d)] = used.GetValueOrDefault((tid, d)) + 1;
                var cnt = counts.GetValueOrDefault(tid)?.GetValueOrDefault(d);
                if (cnt is null || cnt.avail - used[(tid, d)] < 0) full.Add(d);
                if (rx(tid, d).stop_sell) ss.Add(d);
            }
            if (noPrice.Count > 0) issues.Add(new("block", n, $"Room {n}: {p.Str("code")} has no price for {tname}"));
            if (full.Count > 0) issues.Add(new("override", n, $"Room {n}: {tname} is sold out on {string.Join(", ", full)} (overbooking)"));
            if (ss.Count > 0) issues.Add(new("override", n, $"Room {n}: stop-sell on {string.Join(", ", ss)}"));

            string? roomNumber = null;
            if (l.room_id is int roomId)
            {
                if (!rooms.TryGetValue(roomId, out var room)) issues.Add(new("block", n, $"Room {n}: unknown room"));
                else
                {
                    roomNumber = room.Str("number");
                    if (room.Int("room_type_id") != tid) issues.Add(new("block", n, $"Room {n}: room {roomNumber} is not a {tname}"));
                    var clash = await c.One(
                        @"SELECT TOP 1 re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
                           WHERE rr.room_id = @roomId AND rr.status = 'active' AND re.status IN @Holding AND re.id <> @excludeRes
                             AND rr.arrival < @dep AND @arr < rr.departure",
                        new { roomId, Inventory.Holding, excludeRes, arr = l.arrival, dep = l.departure });
                    if (clash is not null) issues.Add(new("block", n, $"Room {n}: room {roomNumber} is taken by {clash.Str("res_no")}"));
                    var ooo = await c.One("SELECT TOP 1 reason FROM room_blocks WHERE room_id = @roomId AND start_date < @dep AND @arr < end_date",
                        new { roomId, arr = l.arrival, dep = l.departure });
                    if (ooo is not null) issues.Add(new("block", n, $"Room {n}: room {roomNumber} is out of order ({ooo.Str("reason")})"));
                    if (lines.Take(i).Any(o => o.room_id == roomId && Dates.Lt(o.arrival, l.departure) && Dates.Lt(l.arrival, o.departure)))
                        issues.Add(new("block", n, $"Room {n}: room {roomNumber} is used twice"));
                }
            }
            outLines.Add(new QuoteLine(l.room_type_id, l.rate_plan_id, l.arrival, l.departure, l.adults, l.children, l.room_id,
                priced, Dates.Round2(priced.Sum(x => x.rate)),
                new { id = tid, code = t.Str("code"), name = tname },
                new { id = pidPlan, code = p.Str("code"), name = p.Str("name"), cancel_policy = p.Str("cancel_policy"), refundable = p.Bool("refundable") },
                roomNumber));
        }
        // Service charge on room; tax on room + service charge (as in the mockup).
        var roomTotal = Dates.Round2(outLines.Sum(x => x.room_total));
        var serviceRate = prop.Dec("service_rate"); var taxRate = prop.Dec("tax_rate");
        var service = Dates.Round2(roomTotal * serviceRate);
        var tax = Dates.Round2((roomTotal + service) * taxRate);
        return new Quote(prop.Str("currency"), (double)serviceRate, (double)taxRate, outLines, roomTotal, service, tax,
            Dates.Round2(roomTotal + service + tax), from, to, issues, issues.Count == 0);
    }

    record Guest(string name, string? phone, string? email, string? company, string source, string? notes, string? id_no, string? vip);

    static Guest ReadGuest(JsonObject? b)
    {
        var name = (b.Str("guest_name") ?? "").Trim();
        if (name == "") throw ApiException.BadRequest("Guest name is required");
        var email = b.Truthy("email") ? b.Str("email")!.Trim() : null;
        if (email is not null && !EmailRe().IsMatch(email)) throw ApiException.BadRequest("Email looks wrong");
        var src = b.Str("source");
        var source = src is not null && Sources.Contains(src) ? src : "Direct";
        var vip = b.Str("vip") is "VIP-1" or "VIP-2" or "VIP-3" ? b.Str("vip") : null;
        var idNo = b.Truthy("id_no") ? b.Str("id_no")!.Trim() : null;
        if (idNo is { Length: > 60 }) throw ApiException.BadRequest("ID / passport number is too long");
        return new Guest(name, b.Truthy("phone") ? b.Str("phone")!.Trim() : null, email, b.StrOrNull("company"), source, b.StrOrNull("notes"), idNo, vip);
    }

    static void CheckIssues(Quote q, bool @override, Access access)
    {
        if (q.issues.Count == 0) return;
        var blocks = q.issues.Where(i => i.level == "block").ToList();
        if (blocks.Count > 0) throw ApiException.Conflict(string.Join("\n", blocks.Select(i => i.msg)), new { q.issues });
        if (!@override) throw ApiException.Conflict("Restrictions or no availability. A manager can override.", new { q.issues, needs_override = true });
        if (!access.Permissions.Contains("reservations.override"))
            throw ApiException.Forbidden("You have no right to override restrictions or overbook", new { q.issues });
    }

    static async Task SaveLines(Tx c, int pid, int resId, List<QuoteLine> lines)
    {
        foreach (var l in lines)
        {
            var id = await c.Scalar<int>(
                @"INSERT INTO reservation_rooms (reservation_id, property_id, room_type_id, room_id, rate_plan_id, arrival, departure, adults, children, room_total)
                  OUTPUT INSERTED.id VALUES (@resId, @pid, @room_type_id, @room_id, @rate_plan_id, @arrival, @departure, @adults, @children, @room_total)",
                new { resId, pid, l.room_type_id, l.room_id, l.rate_plan_id, l.arrival, l.departure, l.adults, l.children, l.room_total });
            foreach (var n in l.nights)
                await c.Exec("INSERT INTO reservation_nights (reservation_room_id, day, rate) VALUES (@id, @day, @rate)", new { id, n.day, n.rate });
        }
    }

    public static Task Audit(Tx c, int pid, int user, int id, string action, object detail) =>
        c.Exec("INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES (@pid, @user, 'reservation', @id, @action, @detail)",
            new { pid, user, id, action, detail = JsonSerializer.Serialize(detail) });

    public Task<Row> Create(int pid, AuthUser user, Access access, JsonObject? b)
    {
        var g = ReadGuest(b);
        var status = b.Str("status") == "tentative" ? "tentative" : "confirmed";
        return db.InTx(async c =>
        {
            // One booking at a time per property, so two clerks cannot sell the last room twice.
            await c.LockProperty(pid);
            var q = await QuoteAsync(c, pid, b.Get("lines"));
            CheckIssues(q, b.Truthy("override"), access);
            var no = await c.Scalar<int>("UPDATE properties SET next_res_no = next_res_no + 1 OUTPUT DELETED.next_res_no WHERE id = @pid", new { pid });
            var res = (await c.One(
                @"INSERT INTO reservations (property_id, res_no, status, guest_name, phone, email, company, source, notes, id_no, vip, arrival, departure,
                                            room_total, service_total, tax_total, grand_total, created_by)
                  OUTPUT INSERTED.*
                  VALUES (@pid, @resNo, @status, @name, @phone, @email, @company, @source, @notes, @id_no, @vip, @arrival, @departure,
                          @room_total, @service, @tax, @grand_total, @uid)",
                new { pid, resNo = "R-" + no, status, g.name, g.phone, g.email, g.company, g.source, g.notes, g.id_no, g.vip, q.arrival, q.departure,
                    q.room_total, q.service, q.tax, q.grand_total, uid = user.Id }))!;
            await SaveLines(c, pid, res.Int("id"), q.lines);
            await Audit(c, pid, user.Id, res.Int("id"), "create", new { status, total = q.grand_total, overridden = q.issues.Select(i => i.msg) });
            return res;
        });
    }

    public Task<Row> Modify(int pid, int id, AuthUser user, Access access, JsonObject? b)
    {
        var g = ReadGuest(b);
        return db.InTx(async c =>
        {
            await c.LockProperty(pid);
            var cur = await c.One("SELECT * FROM reservations WITH (UPDLOCK, ROWLOCK) WHERE id = @id AND property_id = @pid", new { id, pid })
                ?? throw ApiException.NotFound("Reservation not found");
            var curStatus = cur.Str("status");
            if (!Editable.Contains(curStatus)) throw ApiException.BadRequest($"A {curStatus.Replace('_', ' ')} reservation cannot be changed");
            var q = await QuoteAsync(c, pid, b.Get("lines"), id, cur.Str("arrival"));
            if (curStatus == "in_house" && q.lines.Any(l => l.arrival != cur.Str("arrival")))
                throw ApiException.BadRequest("Guest is in house: arrival date cannot change");
            CheckIssues(q, b.Truthy("override"), access);
            var status = curStatus;
            var want = b.Str("status");
            if (curStatus != "in_house" && want is "tentative" or "confirmed") status = want;
            var res = (await c.One(
                @"UPDATE reservations SET status = @status, guest_name = @name, phone = @phone, email = @email, company = @company, source = @source,
                         notes = @notes, id_no = @id_no, vip = @vip, arrival = @arrival, departure = @departure, room_total = @room_total, service_total = @service,
                         tax_total = @tax, grand_total = @grand_total, updated_at = SYSUTCDATETIME()
                  OUTPUT INSERTED.*
                  WHERE id = @id AND property_id = @pid",
                new { id, pid, status, g.name, g.phone, g.email, g.company, g.source, g.notes, g.id_no, g.vip, q.arrival, q.departure,
                    q.room_total, q.service, q.tax, q.grand_total }))!;
            await c.Exec("DELETE FROM reservation_rooms WHERE reservation_id = @id", new { id });
            await SaveLines(c, pid, id, q.lines);
            await Audit(c, pid, user.Id, id, "modify", new
            {
                from = new { arrival = cur.Str("arrival"), departure = cur.Str("departure"), total = cur["grand_total"], status = curStatus },
                to = new { q.arrival, q.departure, total = q.grand_total, status },
                overridden = q.issues.Select(i => i.msg),
            });
            return res;
        });
    }

    /// <summary>Cancel or no-show. Fee = first night of each room for late cancel / no-show, unless waived.</summary>
    public Task<Row> Cancel(int pid, int id, AuthUser user, JsonObject? b)
    {
        var type = b.Str("type") is "free" or "late" or "no_show" ? b.Str("type")! : null;
        if (type is null) throw ApiException.BadRequest("Pick cancel type: free, late or no_show");
        var reason = (b.Str("reason") ?? "").Trim();
        if (reason == "") throw ApiException.BadRequest("Reason is required");
        return db.InTx(async c =>
        {
            var cur = await c.One(
                @"SELECT re.*, p.business_date FROM reservations re WITH (UPDLOCK, ROWLOCK) JOIN properties p ON p.id = re.property_id
                   WHERE re.id = @id AND re.property_id = @pid", new { id, pid }) ?? throw ApiException.NotFound("Reservation not found");
            var st = cur.Str("status");
            if (st is not ("tentative" or "confirmed")) throw ApiException.BadRequest($"A {st.Replace('_', ' ')} reservation cannot be cancelled");
            if (type == "no_show" && Dates.Lt(cur.Str("business_date"), cur.Str("arrival"))) throw ApiException.BadRequest("No-show only on or after the arrival date");
            var first = await c.Scalar<decimal>(
                @"SELECT COALESCE(SUM(n.rate), 0) FROM reservation_rooms rr JOIN reservation_nights n
                    ON n.reservation_room_id = rr.id AND n.day = rr.arrival WHERE rr.reservation_id = @id AND rr.status = 'active'", new { id });
            var waive = b.Truthy("waive");
            var fee = type == "free" || waive ? 0 : first;
            var res = (await c.One(
                @"UPDATE reservations SET status = @status, cancel_type = @type, cancel_reason = @reason, cancel_fee = @fee,
                         cancelled_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
                  OUTPUT INSERTED.* WHERE id = @id AND property_id = @pid",
                new { id, pid, status = type == "no_show" ? "no_show" : "cancelled", type, reason, fee }))!;
            await c.Exec("UPDATE reservation_rooms SET status = 'cancelled' WHERE reservation_id = @id", new { id });
            await Audit(c, pid, user.Id, id, type == "no_show" ? "no_show" : "cancel", new { type, reason, fee, waived = waive });
            return res;
        });
    }

    /// <summary>Assign, move or un-assign the room of one line (tape chart room move).</summary>
    public Task<object> AssignRoom(int pid, int id, int lineId, AuthUser user, int? roomId) => db.InTx<object>(async c =>
    {
        await c.LockProperty(pid);
        var l = await c.One(
            @"SELECT rr.*, re.status AS res_status FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
               WHERE rr.id = @lineId AND rr.reservation_id = @id AND rr.property_id = @pid", new { lineId, id, pid })
            ?? throw ApiException.NotFound("Room line not found");
        if (!Editable.Contains(l.Str("res_status")) || l.Str("status") != "active") throw ApiException.BadRequest("This reservation cannot be changed");
        if (roomId is int rid)
        {
            var room = await c.One("SELECT * FROM rooms WHERE id = @rid AND property_id = @pid AND active = 1", new { rid, pid })
                ?? throw ApiException.BadRequest("Unknown room");
            if (room.Int("room_type_id") != l.Int("room_type_id"))
                throw ApiException.BadRequest("Room is a different room type. Change the room type in the booking form instead.");
            var clash = await c.One(
                @"SELECT TOP 1 re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
                   WHERE rr.room_id = @rid AND rr.id <> @lineId AND rr.status = 'active' AND re.status IN @Holding
                     AND rr.arrival < @dep AND @arr < rr.departure",
                new { rid, lineId, Inventory.Holding, arr = l.Str("arrival"), dep = l.Str("departure") });
            if (clash is not null) throw ApiException.Conflict($"Room {room.Str("number")} is taken by {clash.Str("res_no")}");
            var ooo = await c.One("SELECT TOP 1 1 AS x FROM room_blocks WHERE room_id = @rid AND start_date < @dep AND @arr < end_date",
                new { rid, arr = l.Str("arrival"), dep = l.Str("departure") });
            if (ooo is not null) throw ApiException.Conflict($"Room {room.Str("number")} is out of order in these dates");
        }
        await c.Exec("UPDATE reservation_rooms SET room_id = @roomId WHERE id = @lineId", new { lineId, roomId });
        await Audit(c, pid, user.Id, id, "room_move", new { line = lineId, from = l["room_id"], to = roomId });
        return new { ok = true };
    });

    public Task<List<Row>> List(int pid, IQueryCollection f)
    {
        var where = new List<string> { "re.property_id = @pid" };
        var args = new Dapper.DynamicParameters(new { pid });
        string? F(string k) => f.TryGetValue(k, out var v) && !string.IsNullOrEmpty(v) ? v.ToString() : null;
        if (F("q") is string q)
        {
            args.Add("q", "%" + q + "%");
            where.Add("(re.guest_name LIKE @q OR re.res_no LIKE @q OR re.phone LIKE @q OR re.company LIKE @q OR re.id_no LIKE @q)");
        }
        if (F("status") is string s) { args.Add("statuses", s.Split(',')); where.Add("re.status IN @statuses"); }
        if (Dates.IsIso(F("from"))) { args.Add("from", F("from")); where.Add("re.departure > @from"); }
        if (Dates.IsIso(F("to"))) { args.Add("to", F("to")); where.Add("re.arrival <= @to"); }
        if (Dates.IsIso(F("arrival"))) { args.Add("arrival", F("arrival")); where.Add("re.arrival = @arrival"); }
        return db.Q(
            $@"SELECT TOP 300 re.id, re.res_no, re.status, re.guest_name, re.phone, re.email, re.company, re.source, re.notes, re.id_no, re.vip,
                      re.arrival, re.departure, re.room_total, re.grand_total, re.cancel_fee,
                      (SELECT SUM(rr.adults) FROM reservation_rooms rr WHERE rr.reservation_id = re.id AND rr.status = re_line_status.s) AS adults,
                      (SELECT SUM(rr.children) FROM reservation_rooms rr WHERE rr.reservation_id = re.id AND rr.status = re_line_status.s) AS children,
                      (SELECT STRING_AGG(x.code, ', ') FROM (SELECT DISTINCT rp.code FROM reservation_rooms rr JOIN rate_plans rp ON rp.id = rr.rate_plan_id
                         WHERE rr.reservation_id = re.id) x) AS plans,
                      (SELECT STRING_AGG(x.meal_plan, ', ') FROM (SELECT DISTINCT rp.meal_plan FROM reservation_rooms rr JOIN rate_plans rp ON rp.id = rr.rate_plan_id
                         WHERE rr.reservation_id = re.id) x) AS meal_plans,
                      DATEDIFF(day, re.arrival, re.departure) AS nights,
                      (SELECT COUNT(*) FROM reservation_rooms rr WHERE rr.reservation_id = re.id AND rr.status = 'active') AS rooms,
                      (SELECT STRING_AGG(x.code, ', ') FROM (SELECT DISTINCT rt.code FROM reservation_rooms rr JOIN room_types rt ON rt.id = rr.room_type_id
                         WHERE rr.reservation_id = re.id) x) AS types,
                      (SELECT STRING_AGG(r.number, ', ') WITHIN GROUP (ORDER BY r.number) FROM reservation_rooms rr JOIN rooms r ON r.id = rr.room_id
                         WHERE rr.reservation_id = re.id) AS room_numbers
                 FROM reservations re
                 CROSS APPLY (SELECT CASE WHEN re.status IN ('cancelled', 'no_show') THEN 'cancelled' ELSE 'active' END AS s) re_line_status
                WHERE {string.Join(" AND ", where)}
                ORDER BY re.arrival, re.id", args);
    }

    public async Task<Row> Get(int pid, int id)
    {
        var res = await db.One("SELECT * FROM reservations WHERE id = @id AND property_id = @pid", new { id, pid })
            ?? throw ApiException.NotFound("Reservation not found");
        var lines = await db.Q(
            @"SELECT rr.*, rt.code AS type_code, rt.name AS type_name, rp.code AS plan_code, rp.name AS plan_name, rp.cancel_policy, r.number AS room_number,
                     (SELECT CONVERT(char(10), n.day, 23) AS day, n.rate FROM reservation_nights n WHERE n.reservation_room_id = rr.id
                       ORDER BY n.day FOR JSON PATH) AS nights
                FROM reservation_rooms rr JOIN room_types rt ON rt.id = rr.room_type_id JOIN rate_plans rp ON rp.id = rr.rate_plan_id
                LEFT JOIN rooms r ON r.id = rr.room_id
               WHERE rr.reservation_id = @id ORDER BY rr.id", new { id });
        var history = await db.Q(
            @"SELECT a.action, a.detail, a.at, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
               WHERE a.entity = 'reservation' AND a.entity_id = @id ORDER BY a.at DESC, a.id DESC", new { id });
        res["nights"] = Math.Max(0, Dates.Diff(res.Str("arrival"), res.Str("departure")));
        res["lines"] = lines;
        res["history"] = history;
        return res;
    }
}
