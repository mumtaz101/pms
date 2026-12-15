using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Pms.Api.Auth;
using Pms.Api.Domain;

namespace Pms.Api.Controllers;

[Route("api/p/{pid:int}/reservations")]
public class ReservationsController(ReservationsService svc, Db.Db db) : PmsController
{
    [HttpGet, Perm("reservations.view")]
    public Task<List<Db.Row>> List(int pid) => svc.List(pid, Request.Query);

    [HttpGet("sources"), Perm("reservations.view")]
    public string[] Sources() => ReservationsService.Sources;

    /// <summary>Price + check without saving. reservation_id = the booking being modified (it does not block itself).</summary>
    [HttpPost("quote"), Perm("reservations.view")]
    public async Task<IActionResult> Quote(int pid, [FromBody] JsonObject? b)
    {
        var rid = J.Num(b, "reservation_id") is var x && J.IsInt(x) && x > 0 && x < int.MaxValue ? (int)x : 0;
        string? originalArrival = null;
        if (rid != 0)
            originalArrival = (await db.One("SELECT arrival FROM reservations WHERE id = @rid AND property_id = @pid", new { rid, pid }))?.Str("arrival");
        await using var conn = await db.Open();
        return Created201(await svc.QuoteAsync(new Db.Tx(conn, null), pid, b.Get("lines"), rid, originalArrival));
    }

    [HttpPost, Perm("reservations.create")]
    public async Task<IActionResult> Create(int pid, [FromBody] JsonObject? b) =>
        Created201(await svc.Create(pid, CurrentUser, CurrentAccess, b));

    [HttpGet("{id:int}"), Perm("reservations.view")]
    public Task<Db.Row> Get(int pid, int id) => svc.Get(pid, id);

    [HttpPut("{id:int}"), Perm("reservations.modify")]
    public Task<Db.Row> Modify(int pid, int id, [FromBody] JsonObject? b) => svc.Modify(pid, id, CurrentUser, CurrentAccess, b);

    [HttpPost("{id:int}/cancel"), Perm("reservations.cancel")]
    public async Task<IActionResult> Cancel(int pid, int id, [FromBody] JsonObject? b) =>
        Created201(await svc.Cancel(pid, id, CurrentUser, b));

    [HttpPatch("{id:int}/rooms/{lineId:int}"), Perm("reservations.modify")]
    public Task<object> Assign(int pid, int id, int lineId, [FromBody] JsonObject? b)
    {
        int? roomId = b.Truthy("room_id") && J.Num(b, "room_id") is var r && J.IsInt(r) && r > 0 && r < int.MaxValue ? (int)r : null;
        return svc.AssignRoom(pid, id, lineId, CurrentUser, roomId);
    }
}
