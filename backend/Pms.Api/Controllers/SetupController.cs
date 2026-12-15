using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Pms.Api.Auth;
using Pms.Api.Db;

namespace Pms.Api.Controllers;

/// <summary>Property setup: property, room types, rooms, rate plans, base prices and out-of-order blocks.</summary>
[Route("api")]
public class SetupController(Db.Db db) : PmsController
{
    static int Int(JsonObject? b, string k, string name, int min = 0, int? dflt = null)
    {
        var n = dflt is not null && b.Missing(k) ? dflt.Value : b.Num(k);
        if (!J.IsInt(n) || n < min || n > int.MaxValue) throw ApiException.BadRequest($"{name} must be a whole number ≥ {min}");
        return (int)n;
    }

    static decimal Money(JsonObject? b, string k, string name, decimal? dflt = null)
    {
        var n = dflt is not null && b.Missing(k) ? (double)dflt.Value : b.Num(k);
        if (double.IsNaN(n) || double.IsInfinity(n) || n < 0) throw ApiException.BadRequest($"{name} must be a positive amount");
        return (decimal)n;
    }

    static decimal Rate(JsonObject? b, string k, string name, decimal dflt)
    {
        var n = b.Missing(k) ? (double)dflt : b.Num(k);
        if (double.IsNaN(n) || n < 0 || n > 1) throw ApiException.BadRequest($"{name} must be between 0 and 1 (e.g. 0.16)");
        return (decimal)n;
    }

    // ---------- properties ----------
    [HttpPost("properties")]
    public async Task<IActionResult> CreateProperty([FromBody] JsonObject? b)
    {
        if (!CurrentUser.IsAdmin) throw ApiException.Forbidden("Only an admin can add a property");
        var bd = b.Str("business_date") ?? Dates.Today();
        if (!Dates.IsIso(bd)) throw ApiException.BadRequest("business_date must be YYYY-MM-DD");
        return Created201(await db.InTx(async c =>
        {
            var p = (await c.One(
            @"INSERT INTO properties (code, name, city, currency, tax_rate, service_rate, business_date)
              OUTPUT INSERTED.* VALUES (@code, @name, @city, @currency, @tax, @sc, @bd)",
            new
            {
                code = b.Required("code", "Code").ToUpperInvariant(), name = b.Required("name", "Name"), city = b.StrOrNull("city"),
                currency = b.StrOrNull("currency") ?? "PKR", tax = Rate(b, "tax_rate", "Tax rate", 0.16m),
                sc = Rate(b, "service_rate", "Service charge", 0.10m), bd,
            }))!;
            await Pms.Api.Domain.FolioSetup.SeedProperty(c, p.Int("id"));
            return p;
        }));
    }

    [HttpGet("p/{pid:int}"), Perm("setup.view")]
    public Task<Row?> GetProperty(int pid) => db.One("SELECT * FROM properties WHERE id = @pid", new { pid });

    [HttpPut("p/{pid:int}"), Perm("setup.edit")]
    public Task<Row?> UpdateProperty(int pid, [FromBody] JsonObject? b)
    {
        var bd = b.Str("business_date");
        if (bd is not null && !Dates.IsIso(bd)) throw ApiException.BadRequest("business_date must be YYYY-MM-DD");
        return db.One(
            @"UPDATE properties SET name = COALESCE(@name, name), city = COALESCE(@city, city),
                     tax_rate = COALESCE(@tax, tax_rate), service_rate = COALESCE(@sc, service_rate),
                     business_date = COALESCE(@bd, business_date)
              OUTPUT INSERTED.* WHERE id = @pid",
            new
            {
                pid, name = b.Str("name"), city = b.Str("city"),
                tax = b.Missing("tax_rate") ? (decimal?)null : Rate(b, "tax_rate", "Tax rate", 0),
                sc = b.Missing("service_rate") ? (decimal?)null : Rate(b, "service_rate", "Service charge", 0), bd,
            });
    }

    // ---------- room types ----------
    [HttpGet("p/{pid:int}/room-types"), Perm("availability.view")]
    public Task<List<Row>> RoomTypes(int pid) => db.Q(
        @"SELECT rt.*, (SELECT COUNT(*) FROM rooms r WHERE r.room_type_id = rt.id AND r.active = 1) AS room_count
            FROM room_types rt WHERE property_id = @pid ORDER BY sort_order, id", new { pid });

    [HttpPost("p/{pid:int}/room-types"), Perm("setup.edit")]
    public async Task<IActionResult> CreateRoomType(int pid, [FromBody] JsonObject? b) => Created201(await db.One(
        @"INSERT INTO room_types (property_id, code, name, max_adults, max_children, max_occupancy, color, sort_order)
          OUTPUT INSERTED.* VALUES (@pid, @code, @name, @ma, @mc, @mo, @color, @so)",
        new
        {
            pid, code = b.Required("code", "Code").ToUpperInvariant(), name = b.Required("name", "Name"),
            ma = Int(b, "max_adults", "Max adults", 1, 2), mc = Int(b, "max_children", "Max children", 0, 0),
            mo = Int(b, "max_occupancy", "Max occupancy", 1, 3), color = b.StrOrNull("color") ?? "#2563eb",
            so = Int(b, "sort_order", "Sort order", 0, 0),
        }));

    [HttpPut("p/{pid:int}/room-types/{id:int}"), Perm("setup.edit")]
    public async Task<Row> UpdateRoomType(int pid, int id, [FromBody] JsonObject? b) => await db.One(
        @"UPDATE room_types SET name = @name, max_adults = @ma, max_children = @mc, max_occupancy = @mo, color = @color,
                 sort_order = @so, active = @active
          OUTPUT INSERTED.* WHERE id = @id AND property_id = @pid",
        new
        {
            pid, id, name = b.Required("name", "Name"), ma = Int(b, "max_adults", "Max adults", 1),
            mc = Int(b, "max_children", "Max children"), mo = Int(b, "max_occupancy", "Max occupancy", 1),
            color = b.StrOrNull("color") ?? "#2563eb", so = Int(b, "sort_order", "Sort order", 0, 0), active = !IsFalse(b, "active"),
        }) ?? throw ApiException.NotFound();

    // ---------- rooms ----------
    [HttpGet("p/{pid:int}/rooms"), Perm("availability.view")]
    public Task<List<Row>> Rooms(int pid) => db.Q(
        @"SELECT r.*, rt.code AS type_code, rt.name AS type_name FROM rooms r
            JOIN room_types rt ON rt.id = r.room_type_id
           WHERE r.property_id = @pid ORDER BY rt.sort_order, r.number", new { pid });

    [HttpPost("p/{pid:int}/rooms"), Perm("setup.edit")]
    public async Task<IActionResult> CreateRoom(int pid, [FromBody] JsonObject? b)
    {
        var typeId = await OwnType(pid, b);
        return Created201(await db.One(
            "INSERT INTO rooms (property_id, room_type_id, number, floor, hk_status) OUTPUT INSERTED.* VALUES (@pid, @typeId, @number, @floor, @hk)",
            new { pid, typeId, number = b.Required("number", "Room number"), floor = b.StrOrNull("floor"), hk = Hk(b) }));
    }

    [HttpPut("p/{pid:int}/rooms/{id:int}"), Perm("setup.edit")]
    public async Task<Row> UpdateRoom(int pid, int id, [FromBody] JsonObject? b)
    {
        var typeId = await OwnType(pid, b);
        return await db.One(
            @"UPDATE rooms SET room_type_id = @typeId, number = @number, floor = @floor, hk_status = @hk, active = @active
              OUTPUT INSERTED.* WHERE id = @id AND property_id = @pid",
            new { pid, id, typeId, number = b.Required("number", "Room number"), floor = b.StrOrNull("floor"), hk = Hk(b), active = !IsFalse(b, "active") })
            ?? throw ApiException.NotFound();
    }

    static bool IsFalse(JsonObject? b, string k) => b.Get(k) is JsonValue v && v.GetValueKind() == JsonValueKind.False;

    static string Hk(JsonObject? b)
    {
        var v = b.StrOrNull("hk_status") ?? "clean";
        if (v is not ("clean" or "dirty" or "inspected")) throw ApiException.BadRequest("hk_status must be clean, dirty or inspected");
        return v;
    }

    async Task<int> OwnType(int pid, JsonObject? b)
    {
        var n = b.Num("room_type_id");
        var t = J.IsInt(n) && Math.Abs(n) < int.MaxValue
            ? await db.One("SELECT id FROM room_types WHERE id = @id AND property_id = @pid", new { id = (int)n, pid }) : null;
        if (t is null) throw ApiException.BadRequest("Pick a room type of this property");
        return t.Int("id");
    }

    // ---------- rate plans + base prices ----------
    [HttpGet("p/{pid:int}/rate-plans"), Perm("availability.view")]
    public async Task<object> RatePlans(int pid)
    {
        var plans = await db.Q("SELECT * FROM rate_plans WHERE property_id = @pid ORDER BY sort_order, id", new { pid });
        var prices = await db.Q("SELECT * FROM rate_plan_prices WHERE property_id = @pid", new { pid });
        foreach (var p in plans) p["prices"] = prices.Where(x => x.Int("rate_plan_id") == p.Int("id")).ToList();
        return plans;
    }

    [HttpPost("p/{pid:int}/rate-plans"), Perm("setup.edit")]
    public async Task<IActionResult> CreateRatePlan(int pid, [FromBody] JsonObject? b) => Created201(await db.InTx(async c =>
    {
        var p = (await c.One(
            @"INSERT INTO rate_plans (property_id, code, name, meal_plan, cancel_policy, refundable, sort_order)
              OUTPUT INSERTED.* VALUES (@pid, @code, @name, @meal, @pol, @refundable, @so)",
            new
            {
                pid, code = b.Required("code", "Code").ToUpperInvariant(), name = b.Required("name", "Name"),
                meal = b.StrOrNull("meal_plan") ?? "RO", pol = b.StrOrNull("cancel_policy") ?? "Free cancel 48h",
                refundable = !IsFalse(b, "refundable"), so = Int(b, "sort_order", "Sort order", 0, 0),
            }))!;
        await SavePrices(c, pid, p.Int("id"), b.Get("prices"));
        return p;
    }));

    [HttpPut("p/{pid:int}/rate-plans/{id:int}"), Perm("setup.edit")]
    public Task<Row> UpdateRatePlan(int pid, int id, [FromBody] JsonObject? b) => db.InTx(async c =>
    {
        var p = await c.One(
            @"UPDATE rate_plans SET name = @name, meal_plan = @meal, cancel_policy = @pol, refundable = @refundable, active = @active, sort_order = @so
              OUTPUT INSERTED.* WHERE id = @id AND property_id = @pid",
            new
            {
                pid, id, name = b.Required("name", "Name"), meal = b.StrOrNull("meal_plan") ?? "RO", pol = b.StrOrNull("cancel_policy") ?? "",
                refundable = !IsFalse(b, "refundable"), active = !IsFalse(b, "active"), so = Int(b, "sort_order", "Sort order", 0, 0),
            }) ?? throw ApiException.NotFound();
        await SavePrices(c, pid, id, b.Get("prices"));
        return p;
    });

    static async Task SavePrices(Tx c, int pid, int planId, JsonNode? prices)
    {
        if (prices is not JsonArray arr) return;
        foreach (var node in arr)
        {
            var x = node as JsonObject;
            var tn = x.Num("room_type_id");
            var t = J.IsInt(tn) && Math.Abs(tn) < int.MaxValue
                ? await c.One("SELECT id FROM room_types WHERE id = @id AND property_id = @pid", new { id = (int)tn, pid }) : null;
            if (t is null) throw ApiException.BadRequest("Unknown room type in prices");
            var wd = Money(x, "weekday_rate", "Weekday rate");
            var we = x.Missing("weekend_rate") ? wd : Money(x, "weekend_rate", "Weekend rate");
            var ea = Money(x, "extra_adult", "Extra adult", 0);
            await c.Exec(
                @"MERGE rate_plan_prices WITH (HOLDLOCK) AS x
                  USING (SELECT @planId AS rate_plan_id, @typeId AS room_type_id) AS s ON x.rate_plan_id = s.rate_plan_id AND x.room_type_id = s.room_type_id
                  WHEN MATCHED THEN UPDATE SET weekday_rate = @wd, weekend_rate = @we, extra_adult = @ea
                  WHEN NOT MATCHED THEN INSERT (property_id, rate_plan_id, room_type_id, weekday_rate, weekend_rate, extra_adult)
                       VALUES (@pid, @planId, @typeId, @wd, @we, @ea);",
                new { pid, planId, typeId = t.Int("id"), wd, we, ea });
        }
    }

    // ---------- out of order ----------
    [HttpPost("p/{pid:int}/room-blocks"), Perm("rooms.outoforder")]
    public async Task<IActionResult> CreateBlock(int pid, [FromBody] JsonObject? b)
    {
        var start = b.Str("start_date"); var end = b.Str("end_date");
        if (!Dates.IsIso(start) || !Dates.IsIso(end) || Dates.Le(end!, start!)) throw ApiException.BadRequest("Give a start and a later end date");
        var rn = b.Num("room_id");
        var room = J.IsInt(rn) && Math.Abs(rn) < int.MaxValue
            ? await db.One("SELECT id FROM rooms WHERE id = @id AND property_id = @pid", new { id = (int)rn, pid }) : null;
        if (room is null) throw ApiException.BadRequest("Unknown room");
        var roomId = room.Int("id");
        var clash = await db.One(
            @"SELECT TOP 1 re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
               WHERE rr.room_id = @roomId AND rr.status = 'active' AND re.status IN ('tentative','confirmed','in_house')
                 AND rr.arrival < @end AND @start < rr.departure", new { roomId, start, end });
        if (clash is not null) throw ApiException.BadRequest($"Room has reservation {clash.Str("res_no")} in these dates. Move it first.");
        var reason = b.Required("reason", "Reason");
        var uid = CurrentUser.Id;
        var r = (await db.One(
            @"INSERT INTO room_blocks (property_id, room_id, start_date, end_date, reason, created_by)
              OUTPUT INSERTED.* VALUES (@pid, @roomId, @start, @end, @reason, @uid)", new { pid, roomId, start, end, reason, uid }))!;
        await db.Exec("INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES (@pid, @uid, 'room_block', @id, 'create', @detail)",
            new { pid, uid, id = r.Int("id"), detail = b?.ToJsonString() ?? "{}" });
        return Created201(r);
    }

    [HttpDelete("p/{pid:int}/room-blocks/{id:int}"), Perm("rooms.outoforder")]
    public async Task<object> DeleteBlock(int pid, int id)
    {
        var r = await db.One("DELETE FROM room_blocks OUTPUT DELETED.* WHERE id = @id AND property_id = @pid", new { id, pid })
            ?? throw ApiException.NotFound();
        await db.Exec("INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES (@pid, @uid, 'room_block', @id, 'delete', @detail)",
            new { pid, uid = CurrentUser.Id, id, detail = JsonSerializer.Serialize(r) });
        return new { ok = true };
    }
}
