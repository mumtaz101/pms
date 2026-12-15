using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Pms.Api.Auth;
using Pms.Api.Db;
using Pms.Api.Domain;

namespace Pms.Api.Controllers;

/// <summary>Front desk: lists, check-in / check-out, housekeeping status, night audit.</summary>
[Route("api/p/{pid:int}")]
public class FrontDeskController(FrontDeskService svc) : PmsController
{
    /// <summary>tab = arrivals | inhouse | departures | all, q = search (name, res no., phone, company, room).</summary>
    [HttpGet("frontdesk"), Perm("frontdesk.view")]
    public Task<List<Row>> List(int pid) => svc.List(pid, Request.Query);

    [HttpGet("frontdesk/counts"), Perm("frontdesk.view")]
    public Task<object> Counts(int pid) => svc.Counts(pid);

    [HttpGet("frontdesk/{id:int}"), Perm("frontdesk.view")]
    public Task<Row> Detail(int pid, int id) => svc.Detail(pid, id);

    [HttpPost("reservations/{id:int}/folio"), Perm("folio.post")]
    public async Task<IActionResult> OpenFolio(int pid, int id) => Created201(await svc.OpenFolio(pid, id, CurrentUser));

    [HttpPost("reservations/{id:int}/checkin"), Perm("frontdesk.checkin")]
    public async Task<IActionResult> CheckIn(int pid, int id, [FromBody] JsonObject? b)
    {
        // A first payment / charge with check-in also needs the posting right.
        if (b.Get("payment") is JsonObject p && p.Truthy("amount") && !CurrentAccess.Permissions.Contains("folio.post"))
            throw ApiException.Forbidden("No access: " + Permissions.All["folio.post"]);
        return Created201(await svc.CheckIn(pid, id, CurrentUser, CurrentAccess, b));
    }

    [HttpPost("reservations/{id:int}/checkout"), Perm("frontdesk.checkout")]
    public async Task<IActionResult> CheckOut(int pid, int id, [FromBody] JsonObject? b) => Created201(await svc.CheckOut(pid, id, CurrentUser, b));

    [HttpPatch("rooms/{roomId:int}/hk"), Perm("rooms.hk")]
    public Task<object> Hk(int pid, int roomId, [FromBody] JsonObject? b) => svc.SetHk(pid, roomId, CurrentUser, b);

    [HttpGet("night-audit"), Perm("frontdesk.view")]
    public Task<object> AuditPreview(int pid) => svc.AuditPreview(pid);

    [HttpPost("night-audit"), Perm("nightaudit.run")]
    public async Task<IActionResult> RunAudit(int pid, [FromBody] JsonObject? b) => Created201(await svc.RunAudit(pid, CurrentUser, b));
}
