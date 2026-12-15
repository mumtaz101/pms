using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Pms.Api.Auth;
using Pms.Api.Domain;

namespace Pms.Api.Controllers;

[Route("api/p/{pid:int}")]
public class AvailabilityController(Db.Db db) : PmsController
{
    static (string from, string to, List<string> list) Range(string? from, string? days)
    {
        if (!Dates.IsIso(from)) throw ApiException.BadRequest("from must be YYYY-MM-DD");
        var n = days is null ? 14 : J.Num(JsonValue.Create(days));
        if (!J.IsInt(n) || n < 1 || n > 62) throw ApiException.BadRequest("days must be 1 to 62");
        var list = Enumerable.Range(0, (int)n).Select(i => Dates.Add(from!, i)).ToList();
        return (from!, Dates.Add(from!, (int)n), list);
    }

    static List<string> InclusiveDays(string? from, string? to)
    {
        if (!Dates.IsIso(from) || !Dates.IsIso(to) || Dates.Lt(to!, from!)) throw ApiException.BadRequest("Give from and to dates (to ≥ from)");
        if (Dates.Diff(from!, to!) > 366) throw ApiException.BadRequest("At most one year at a time");
        return Dates.Nights(from!, Dates.Add(to!, 1));
    }

    /// <summary>Room type × date grid: availability, counts, restrictions and rates of every plan.</summary>
    [HttpGet("availability"), Perm("availability.view")]
    public async Task<object> Grid(int pid, string? from, string? days)
    {
        var r = Range(from, days);
        await using var conn = await db.Open();
        var c = new Db.Tx(conn, null);
        var types = await c.Q("SELECT id, code, name, color, max_occupancy, max_adults FROM room_types WHERE property_id = @pid AND active = 1 ORDER BY sort_order, id", new { pid });
        var plans = await c.Q("SELECT id, code, name, meal_plan, cancel_policy FROM rate_plans WHERE property_id = @pid AND active = 1 ORDER BY sort_order, id", new { pid });
        var counts = await Inventory.CountRooms(c, pid, r.from, r.to);
        var rx = await Inventory.LoadRestrictions(c, pid, r.from, r.to);
        var pricing = await Inventory.LoadPricing(c, pid, r.from, r.to);
        var cells = new Dictionary<string, Dictionary<string, object>>();
        foreach (var t in types)
        {
            var tid = t.Int("id");
            var row = cells[tid.ToString()] = [];
            foreach (var d in r.list)
            {
                var rates = new Dictionary<string, decimal?>();
                var overrides = new List<int>();
                foreach (var p in plans)
                {
                    var planId = p.Int("id");
                    rates[planId.ToString()] = pricing.Rate(planId, tid, d);
                    if (pricing.IsOverride(planId, tid, d)) overrides.Add(planId);
                }
                var k = counts[tid][d];
                row[d] = new
                {
                    k.total, k.ooo, k.booked, k.avail, k.arrivals, k.departures, k.revenue,
                    rx = rx(tid, d), rates, overrides,
                };
            }
        }
        return new { days = r.list, types, plans, cells };
    }

    /// <summary>Room × date tape chart: stays, out-of-order blocks and unassigned room lines.</summary>
    [HttpGet("tape-chart"), Perm("availability.view")]
    public async Task<object> Tape(int pid, string? from, string? days)
    {
        var r = Range(from, days);
        var rooms = await db.Q(
            @"SELECT r.id, r.number, r.floor, r.hk_status, r.room_type_id, rt.code AS type_code
                FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
               WHERE r.property_id = @pid AND r.active = 1 ORDER BY rt.sort_order, rt.id, r.number", new { pid });
        var stays = await db.Q(
            @"SELECT rr.id AS line_id, rr.room_id, rr.room_type_id, rr.arrival, rr.departure, rr.adults, rr.children,
                     re.id AS reservation_id, re.res_no, re.status, re.guest_name, re.source, rp.code AS plan_code
                FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
                JOIN rate_plans rp ON rp.id = rr.rate_plan_id
               WHERE rr.property_id = @pid AND rr.status = 'active' AND re.status IN @Holding
                 AND rr.arrival < @to AND @from < rr.departure
               ORDER BY rr.arrival, rr.id", new { pid, r.from, r.to, Inventory.Holding });
        var blocks = await db.Q(
            @"SELECT id, room_id, start_date, end_date, reason FROM room_blocks
               WHERE property_id = @pid AND start_date < @to AND @from < end_date", new { pid, r.from, r.to });
        return new
        {
            days = r.list, rooms,
            stays = stays.Where(s => s["room_id"] is not null),
            unassigned = stays.Where(s => s["room_id"] is null),
            blocks,
        };
    }

    /// <summary>Set restrictions for room types over a date range (inclusive). Only the fields sent are changed.</summary>
    [HttpPut("availability/restrictions"), Perm("availability.edit")]
    public async Task<object> SetRestrictions(int pid, [FromBody] JsonObject? b)
    {
        var days = InclusiveDays(b.Str("from"), b.Str("to"));
        var typeIds = await OwnTypes(pid, b.Get("room_type_ids"));
        bool? F(string k) => b.Missing(k) ? null : b.Truthy(k);
        int? ms = null;
        if (!b.Missing("min_stay"))
        {
            var v = b.Num("min_stay");
            if (!J.IsInt(v) || v < 1 || v > 30) throw ApiException.BadRequest("Min stay must be 1 to 30");
            ms = (int)v;
        }
        var user = CurrentUser;
        await db.InTx(async c =>
        {
            foreach (var t in typeIds)
                foreach (var d in days)
                    await c.Exec(
                        @"MERGE restrictions WITH (HOLDLOCK) AS x
                          USING (SELECT @t AS room_type_id, CAST(@d AS date) AS day) AS s ON x.room_type_id = s.room_type_id AND x.day = s.day
                          WHEN MATCHED THEN UPDATE SET stop_sell = COALESCE(@ss, x.stop_sell), cta = COALESCE(@cta, x.cta),
                                                       ctd = COALESCE(@ctd, x.ctd), min_stay = COALESCE(@ms, x.min_stay)
                          WHEN NOT MATCHED THEN INSERT (property_id, room_type_id, day, stop_sell, cta, ctd, min_stay)
                               VALUES (@pid, @t, @d, COALESCE(@ss, 0), COALESCE(@cta, 0), COALESCE(@ctd, 0), COALESCE(@ms, 1));",
                        new { pid, t, d, ss = F("stop_sell"), cta = F("cta"), ctd = F("ctd"), ms });
            await c.Exec("INSERT INTO audit_log (property_id, user_id, entity, action, detail) VALUES (@pid, @uid, 'restrictions', 'update', @detail)",
                new { pid, uid = user.Id, detail = b?.ToJsonString() ?? "{}" });
            return 0;
        });
        return new { ok = true, updated = typeIds.Count * days.Count };
    }

    /// <summary>Override the nightly rate of a plan for room types over a date range (inclusive). amount null = back to base price.</summary>
    [HttpPut("availability/rates"), Perm("availability.edit")]
    public async Task<object> SetRates(int pid, [FromBody] JsonObject? b)
    {
        var days = InclusiveDays(b.Str("from"), b.Str("to"));
        var typeIds = await OwnTypes(pid, b.Get("room_type_ids"));
        var planNum = b.Num("rate_plan_id");
        var plan = J.IsInt(planNum) && Math.Abs(planNum) < int.MaxValue
            ? await db.One("SELECT id FROM rate_plans WHERE id = @id AND property_id = @pid", new { id = (int)planNum, pid }) : null;
        if (plan is null) throw ApiException.BadRequest("Pick a rate plan");
        var planId = plan.Int("id");
        decimal? amount = null;
        if (!b.Missing("amount") && b.Str("amount") != "")
        {
            var a = b.Num("amount");
            if (double.IsNaN(a) || double.IsInfinity(a) || a <= 0) throw ApiException.BadRequest("Rate must be more than 0");
            amount = (decimal)a;
        }
        var user = CurrentUser;
        await db.InTx(async c =>
        {
            foreach (var t in typeIds)
                foreach (var d in days)
                {
                    if (amount is null)
                        await c.Exec("DELETE FROM daily_rates WHERE rate_plan_id = @planId AND room_type_id = @t AND day = @d", new { planId, t, d });
                    else
                        await c.Exec(
                            @"MERGE daily_rates WITH (HOLDLOCK) AS x
                              USING (SELECT @planId AS rate_plan_id, @t AS room_type_id, CAST(@d AS date) AS day) AS s
                                 ON x.rate_plan_id = s.rate_plan_id AND x.room_type_id = s.room_type_id AND x.day = s.day
                              WHEN MATCHED THEN UPDATE SET amount = @amount
                              WHEN NOT MATCHED THEN INSERT (property_id, rate_plan_id, room_type_id, day, amount) VALUES (@pid, @planId, @t, @d, @amount);",
                            new { pid, planId, t, d, amount });
                }
            await c.Exec("INSERT INTO audit_log (property_id, user_id, entity, action, detail) VALUES (@pid, @uid, 'rates', 'update', @detail)",
                new { pid, uid = user.Id, detail = b?.ToJsonString() ?? "{}" });
            return 0;
        });
        return new { ok = true, updated = typeIds.Count * days.Count };
    }

    async Task<List<int>> OwnTypes(int pid, JsonNode? ids)
    {
        if (ids is not JsonArray a || a.Count == 0) throw ApiException.BadRequest("Pick at least one room type");
        var nums = a.Select(x => J.Num(x)).ToList();
        if (nums.Any(n => !J.IsInt(n) || Math.Abs(n) >= int.MaxValue)) throw ApiException.BadRequest("Unknown room type");
        var list = nums.Select(n => (int)n).ToList();
        var rows = await db.Q("SELECT id FROM room_types WHERE property_id = @pid AND id IN @list", new { pid, list });
        if (rows.Count != a.Count) throw ApiException.BadRequest("Unknown room type");
        return rows.Select(r => r.Int("id")).ToList();
    }
}
