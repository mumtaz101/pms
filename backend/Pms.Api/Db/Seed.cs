using System.Globalization;
using System.Text.Json;
using Pms.Api.Auth;
using Pms.Api.Domain;

namespace Pms.Api.Db;

/// <summary>Fills an empty database with two demo properties, users, rooms, rates and ~2 months of bookings.</summary>
public static class Seed
{
    static readonly string[] Names = ["Ahmed Khan", "Sara Malik", "Omar Farooq", "Hira Baig", "Zara Ali", "Imran Shah", "Ayesha Raza", "Bilal Ahmed",
        "Fatima Noor", "Usman Tariq", "Mark Davis", "Chen Li", "J. Meyer", "Nadia Hussain", "Kamran Akmal", "Sana Javed",
        "Ali Haider", "Maryam Qureshi", "Hamza Sheikh", "Rabia Anwar", "David Brown", "Yasir Mehmood", "Mehwish Iqbal"];
    static readonly string[] Sources = ["Direct", "Booking.com", "Walk-in", "Company", "Expedia", "Agent", "Agoda", "Direct", "Phone"];

    record TypeDef(string Code, string Name, int Rate, string Color, int A, int Ch, int O, int[] Rooms);
    record PropDef(string Code, string Name, string City, TypeDef[] Types);
    record PlanDef(string Code, string Name, string Meal, double F, string Pol, bool Ref);

    static int[] R(int a, int b) => Enumerable.Range(a, b - a + 1).ToArray();

    public static async Task IfEmpty(Db db, ILogger log, string? businessDate = null)
    {
        await using var conn = await db.Open();
        if (await new Tx(conn, null).Scalar<int>("SELECT COUNT(*) FROM properties") > 0) return;
        log.LogInformation("Empty database: loading demo data");
        var bd = businessDate ?? Dates.Today();
        long seed = 7;
        double Rnd() { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483646.0; }
        T Pick<T>(T[] a) => a[(int)Math.Floor(Rnd() * a.Length)];

        await db.InTx(async c =>
        {
            // ---- users ----
            var hash = BCrypt.Net.BCrypt.HashPassword("demo123", 10);
            Task<int> User(string email, string name, bool admin = false) => c.Scalar<int>(
                "INSERT INTO users (email, name, password_hash, is_admin) OUTPUT INSERTED.id VALUES (@email, @name, @hash, @admin)",
                new { email, name, hash, admin });
            await User("admin@demohotel.pk", "Admin", true);
            var bilal = await User("bilal@demohotel.pk", "Bilal (Reservations)");
            var sara = await User("sara@demohotel.pk", "Sara (Front Office)");
            var dm = await User("manager@demohotel.pk", "Usman (Duty Manager)");

            PropDef[] props =
            [
                new("DHL", "Demo Hotel Lahore", "Lahore", [
                    new("DK", "Deluxe King", 18000, "#2563eb", 2, 1, 3, [.. R(101, 110), .. R(201, 210)]),
                    new("TW", "Twin", 16500, "#0d9488", 2, 1, 3, R(301, 315)),
                    new("EX", "Executive Suite", 32000, "#7c3aed", 3, 1, 3, R(401, 408)),
                    new("FS", "Family Suite", 40000, "#db2777", 2, 2, 4, R(501, 505)),
                ]),
                new("DHI", "Demo Hotel Islamabad", "Islamabad", [
                    new("DK", "Deluxe King", 20000, "#2563eb", 2, 1, 3, R(101, 110)),
                    new("TW", "Twin", 18000, "#0d9488", 2, 1, 3, R(201, 206)),
                    new("EX", "Executive Suite", 35000, "#7c3aed", 3, 1, 3, R(301, 304)),
                ]),
            ];
            PlanDef[] plans =
            [
                new("BAR", "BAR · Room only", "RO", 1, "Free cancel 48h", true),
                new("BB", "Bed & breakfast", "BB", 1.12, "Free cancel 48h · breakfast for 2", true),
                new("CORP", "Corporate (CORP-15)", "BB", 0.85, "Company billing · contract rate", true),
                new("NRF", "Non-refundable", "RO", 0.9, "Prepaid, no refund", false),
            ];
            // Same as JavaScript Math.round(n / 100) * 100 (halves round up).
            static decimal R100(double n) => (decimal)(Math.Floor(n / 100 + 0.5) * 100);

            for (var pi = 0; pi < props.Length; pi++)
            {
                var P = props[pi];
                var pid = await c.Scalar<int>("INSERT INTO properties (code, name, city, business_date) OUTPUT INSERTED.id VALUES (@Code, @Name, @City, @bd)",
                    new { P.Code, P.Name, P.City, bd });
                Task Up(int user, string role) => c.Exec(
                    "INSERT INTO user_properties (user_id, property_id, role, permissions) VALUES (@user, @pid, @role, @perms)",
                    new { user, pid, role, perms = JsonSerializer.Serialize(Permissions.RolePresets[role]) });
                await Up(bilal, "reservations");
                await Up(dm, "duty_manager");
                if (pi == 0) await Up(sara, "front_office");

                var typeIds = new Dictionary<string, int>();
                var rooms = new List<(int id, int type, int no)>();
                for (var i = 0; i < P.Types.Length; i++)
                {
                    var t = P.Types[i];
                    var id = await c.Scalar<int>(
                        @"INSERT INTO room_types (property_id, code, name, max_adults, max_children, max_occupancy, color, sort_order)
                          OUTPUT INSERTED.id VALUES (@pid, @Code, @Name, @A, @Ch, @O, @Color, @i)", new { pid, t.Code, t.Name, t.A, t.Ch, t.O, t.Color, i });
                    typeIds[t.Code] = id;
                    foreach (var no in t.Rooms)
                    {
                        var rid = await c.Scalar<int>(
                            "INSERT INTO rooms (property_id, room_type_id, number, floor, hk_status) OUTPUT INSERTED.id VALUES (@pid, @id, @no, @floor, @hk)",
                            new { pid, id, no = no.ToString(CultureInfo.InvariantCulture), floor = (no / 100).ToString(CultureInfo.InvariantCulture),
                                hk = Pick(["clean", "clean", "dirty", "inspected", "clean"]) });
                        rooms.Add((rid, id, no));
                    }
                }
                var planIds = new Dictionary<string, int>();
                for (var i = 0; i < plans.Length; i++)
                {
                    var p = plans[i];
                    var id = await c.Scalar<int>(
                        @"INSERT INTO rate_plans (property_id, code, name, meal_plan, cancel_policy, refundable, sort_order)
                          OUTPUT INSERTED.id VALUES (@pid, @Code, @Name, @Meal, @Pol, @Ref, @i)", new { pid, p.Code, p.Name, p.Meal, p.Pol, p.Ref, i });
                    planIds[p.Code] = id;
                    foreach (var t in P.Types)
                    {
                        var wd = R100(t.Rate * p.F);
                        await c.Exec(
                            @"INSERT INTO rate_plan_prices (property_id, rate_plan_id, room_type_id, weekday_rate, weekend_rate, extra_adult)
                              VALUES (@pid, @id, @tid, @wd, @we, 3000)", new { pid, id, tid = typeIds[t.Code], wd, we = R100((double)wd * 1.1) });
                    }
                }
                // Peak season: +20% on BAR and BB for 11 nights starting in 8 days.
                foreach (var d in Dates.Nights(Dates.Add(bd, 8), Dates.Add(bd, 19)))
                    foreach (var t in P.Types)
                        foreach (var code in new[] { "BAR", "BB" })
                        {
                            var p = plans.First(x => x.Code == code);
                            await c.Exec("INSERT INTO daily_rates (property_id, rate_plan_id, room_type_id, day, amount) VALUES (@pid, @plan, @tid, @d, @amount)",
                                new { pid, plan = planIds[code], tid = typeIds[t.Code], d, amount = R100(t.Rate * p.F * 1.2) });
                        }
                // Restrictions (field names are fixed strings below, never user input).
                async Task Rx(string code, string d, string f, object v)
                {
                    if (!typeIds.TryGetValue(code, out var tid)) return;
                    await c.Exec(
                        $@"MERGE restrictions AS x USING (SELECT @tid AS room_type_id, CAST(@d AS date) AS day) AS s
                             ON x.room_type_id = s.room_type_id AND x.day = s.day
                           WHEN MATCHED THEN UPDATE SET {f} = @v
                           WHEN NOT MATCHED THEN INSERT (property_id, room_type_id, day, {f}) VALUES (@pid, @tid, @d, @v);",
                        new { pid, tid, d, v });
                }
                foreach (var t in P.Types) { await Rx(t.Code, Dates.Add(bd, 10), "min_stay", 2); await Rx(t.Code, Dates.Add(bd, 17), "min_stay", 2); }
                await Rx("FS", Dates.Add(bd, 17), "stop_sell", true);
                await Rx("TW", Dates.Add(bd, 17), "cta", true);
                await Rx("EX", Dates.Add(bd, 11), "cta", true);
                await Rx("DK", Dates.Add(bd, 18), "ctd", true);

                // Out of order
                (int no, int a, int b, string why)[] ooo = [(pi > 0 ? 203 : 305, 3, 8, "AC compressor repair"), (pi > 0 ? 104 : 503, 10, 14, "Bathroom renovation"), (208, 5, 7, "Carpet replacement")];
                var blocks = new List<(int room, string a, string b)>();
                foreach (var (no, a, b, why) in ooo)
                {
                    var r = rooms.FirstOrDefault(x => x.no == no);
                    if (r.id == 0) continue;
                    await c.Exec("INSERT INTO room_blocks (property_id, room_id, start_date, end_date, reason) VALUES (@pid, @room, @a, @b, @why)",
                        new { pid, room = r.id, a = Dates.Add(bd, a), b = Dates.Add(bd, b), why });
                    blocks.Add((r.id, Dates.Add(bd, a), Dates.Add(bd, b)));
                }

                // Bookings: walk each room from 5 days ago to 60 days ahead.
                var pricing = await Inventory.LoadPricing(c, pid, Dates.Add(bd, -10), Dates.Add(bd, 80));
                var busy = new Dictionary<int, List<(string a, string b)>>();
                bool Free(int room, string a, string b) =>
                    !(busy.TryGetValue(room, out var l) && l.Any(x => Dates.Lt(x.a, b) && Dates.Lt(a, x.b)))
                    && !blocks.Any(k => k.room == room && Dates.Lt(k.a, b) && Dates.Lt(a, k.b));
                var resNo = 10001 + pi * 50000;
                foreach (var r in rooms)
                {
                    var d = -3 - (int)Math.Floor(Rnd() * 3);
                    while (d < 60)
                    {
                        var day = Dates.Add(bd, d);
                        var weekend = Dates.IsWeekend(day);
                        var prob = 0.28 + (weekend ? 0.2 : 0) + (d >= 8 && d < 19 ? 0.3 : 0) - (d > 40 ? 0.15 : 0);
                        if (Rnd() < prob)
                        {
                            var L = 2 + (int)Math.Floor(Rnd() * 4); if (Rnd() < 0.15) L += 3;
                            var e = d + L;
                            while (e > d + 1 && !Free(r.id, day, Dates.Add(bd, e))) e--;
                            var dep = Dates.Add(bd, e);
                            if (Free(r.id, day, dep))
                            {
                                if (!busy.TryGetValue(r.id, out var bl)) busy[r.id] = bl = [];
                                bl.Add((day, dep));
                                // Leaving today = still in house (to check out); arriving today = confirmed (to check in).
                                var status = Dates.Lt(dep, bd) ? "checked_out" : Dates.Lt(day, bd) ? "in_house" : Rnd() < 0.12 ? "tentative" : "confirmed";
                                var source = Pick(Sources);
                                var plan = source == "Company" ? "CORP" : Pick(["BAR", "BB", "BAR", "NRF"]);
                                var adults = 1 + (int)Math.Floor(Rnd() * 2);
                                var nights = Dates.Nights(day, dep).Select(n => (day: n, rate: pricing.Rate(planIds[plan], r.type, n)!.Value)).ToList();
                                var roomTotal = Dates.Round2(nights.Sum(n => n.rate));
                                var sc = Dates.Round2(roomTotal * 0.1m); var tax = Dates.Round2((roomTotal + sc) * 0.16m);
                                var name = source == "Company" ? Pick(["NBP Corporate", "Engro Corp", "Systems Ltd", "Jazz"]) + " · " + Pick(Names) : Pick(Names);
                                var unassigned = status == "confirmed" && d > 20 && Rnd() < 0.15;
                                var phone = "+92 3" + ((long)Math.Floor(Rnd() * 1e9)).ToString("D9", CultureInfo.InvariantCulture);
                                var res = await c.Scalar<int>(
                                    @"INSERT INTO reservations (property_id, res_no, status, guest_name, phone, source, company, arrival, departure,
                                                                room_total, service_total, tax_total, grand_total)
                                      OUTPUT INSERTED.id VALUES (@pid, @no, @status, @name, @phone, @source, @company, @day, @dep, @roomTotal, @sc, @tax, @grand)",
                                    new { pid, no = "R-" + resNo++, status, name, phone, source, company = source == "Company" ? name.Split(" · ")[0] : null,
                                        day, dep, roomTotal, sc, tax, grand = Dates.Round2(roomTotal + sc + tax) });
                                var line = await c.Scalar<int>(
                                    @"INSERT INTO reservation_rooms (reservation_id, property_id, room_type_id, room_id, rate_plan_id, arrival, departure, adults, room_total)
                                      OUTPUT INSERTED.id VALUES (@res, @pid, @type, @room, @plan, @day, @dep, @adults, @roomTotal)",
                                    new { res, pid, r.type, room = unassigned ? (int?)null : r.id, plan = planIds[plan], day, dep, adults, roomTotal });
                                foreach (var n in nights)
                                    await c.Exec("INSERT INTO reservation_nights (reservation_room_id, day, rate) VALUES (@line, @day, @rate)", new { line, n.day, n.rate });
                                d = e + (Rnd() < 0.5 ? 0 : 1);
                                continue;
                            }
                        }
                        d++;
                    }
                }
                await c.Exec("UPDATE properties SET next_res_no = @resNo WHERE id = @pid", new { pid, resNo });
            }
            return 0;
        });
        log.LogInformation("Demo data loaded. Sign in as admin@demohotel.pk / demo123");
    }
}
