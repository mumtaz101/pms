using Pms.Api.Db;

namespace Pms.Api.Domain;

public record DayCount(int total, int ooo, int booked, int avail, int arrivals, int departures, double revenue);
public record Rx(bool stop_sell, bool cta, bool ctd, int min_stay);

public static class Inventory
{
    /// <summary>Reservation statuses that hold a room.</summary>
    public static readonly string[] Holding = ["tentative", "confirmed", "in_house", "checked_out"];
    public static readonly Rx NoRx = new(false, false, false, 1);

    /// <summary>
    /// Rooms per type per night in [from, to). excludeRes leaves one reservation out
    /// (used when modifying it, so it does not block itself).
    /// </summary>
    public static async Task<Dictionary<int, Dictionary<string, DayCount>>> CountRooms(Tx db, int pid, string from, string to, int excludeRes = 0)
    {
        var days = Dates.Nights(from, to);
        var types = await db.Q("SELECT id FROM room_types WHERE property_id = @pid", new { pid });
        var tot = (await db.Q("SELECT room_type_id, COUNT(*) AS n FROM rooms WHERE property_id = @pid AND active = 1 GROUP BY room_type_id", new { pid }))
            .ToDictionary(r => r.Int("room_type_id"), r => r.Int("n"));
        var blocks = await db.Q(
            @"SELECT r.room_type_id, b.start_date, b.end_date FROM room_blocks b JOIN rooms r ON r.id = b.room_id AND r.active = 1
               WHERE b.property_id = @pid AND b.start_date < @to AND @from < b.end_date", new { pid, from, to });
        // Same window as the old query: lines touching [from, to] (also those that only arrive or depart on an edge day).
        var lines = await db.Q(
            @"SELECT rr.id, rr.room_type_id, rr.arrival, rr.departure FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
               WHERE rr.property_id = @pid AND rr.status = 'active' AND re.status IN @Holding AND re.id <> @excludeRes
                 AND rr.arrival <= @to AND rr.departure >= @from", new { pid, from, to, Holding, excludeRes });
        var revenue = await db.Q(
            @"SELECT rr.room_type_id, n.day, SUM(n.rate) AS r FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
                JOIN reservation_nights n ON n.reservation_room_id = rr.id
               WHERE rr.property_id = @pid AND rr.status = 'active' AND re.status IN @Holding AND re.id <> @excludeRes
                 AND rr.arrival <= @to AND rr.departure >= @from AND n.day >= @from AND n.day < @to
               GROUP BY rr.room_type_id, n.day", new { pid, from, to, Holding, excludeRes });
        var rev = revenue.ToDictionary(r => (r.Int("room_type_id"), r.Str("day")), r => Convert.ToDouble(r["r"]));

        var out_ = new Dictionary<int, Dictionary<string, DayCount>>();
        foreach (var t in types)
        {
            var tid = t.Int("id");
            var total = tot.GetValueOrDefault(tid);
            var m = out_[tid] = [];
            foreach (var d in days)
            {
                var ooo = blocks.Count(b => b.Int("room_type_id") == tid && Dates.Le(b.Str("start_date"), d) && Dates.Lt(d, b.Str("end_date")));
                int booked = 0, arr = 0, dep = 0;
                foreach (var l in lines)
                {
                    if (l.Int("room_type_id") != tid) continue;
                    var a = l.Str("arrival"); var e = l.Str("departure");
                    if (Dates.Le(a, d) && Dates.Lt(d, e)) booked++;
                    if (a == d) arr++;
                    if (e == d) dep++;
                }
                m[d] = new DayCount(total, ooo, booked, total - ooo - booked, arr, dep, rev.GetValueOrDefault((tid, d)));
            }
        }
        return out_;
    }

    /// <summary>Restrictions per type per day in [from, to] (inclusive, so departure-day CTD is covered).</summary>
    public static async Task<Func<int, string, Rx>> LoadRestrictions(Tx db, int pid, string from, string to)
    {
        var rows = await db.Q(
            "SELECT room_type_id, day, stop_sell, cta, ctd, min_stay FROM restrictions WHERE property_id = @pid AND day BETWEEN @from AND @to",
            new { pid, from, to });
        var m = rows.ToDictionary(r => (r.Int("room_type_id"), r.Str("day")),
            r => new Rx(r.Bool("stop_sell"), r.Bool("cta"), r.Bool("ctd"), r.Int("min_stay")));
        return (typeId, day) => m.GetValueOrDefault((typeId, day), NoRx);
    }

    public class Pricing(Dictionary<(int, int), Row> b, Dictionary<(int, int, string), decimal> o)
    {
        /// <summary>Nightly rate of a plan + room type on a day, or null if not priced.</summary>
        public decimal? Rate(int planId, int typeId, string day)
        {
            if (o.TryGetValue((planId, typeId, day), out var v)) return v;
            if (!b.TryGetValue((planId, typeId), out var p)) return null;
            return Dates.IsWeekend(day) ? p.Dec("weekend_rate") : p.Dec("weekday_rate");
        }

        public decimal ExtraAdult(int planId, int typeId) => b.TryGetValue((planId, typeId), out var p) ? p.Dec("extra_adult") : 0;

        public bool IsOverride(int planId, int typeId, string day) => o.ContainsKey((planId, typeId, day));
    }

    public static async Task<Pricing> LoadPricing(Tx db, int pid, string from, string to)
    {
        var bas = await db.Q("SELECT * FROM rate_plan_prices WHERE property_id = @pid", new { pid });
        var over = await db.Q(
            "SELECT rate_plan_id, room_type_id, day, amount FROM daily_rates WHERE property_id = @pid AND day >= @from AND day < @to",
            new { pid, from, to });
        return new Pricing(
            bas.ToDictionary(x => (x.Int("rate_plan_id"), x.Int("room_type_id"))),
            over.ToDictionary(x => (x.Int("rate_plan_id"), x.Int("room_type_id"), x.Str("day")), x => x.Dec("amount")));
    }
}
