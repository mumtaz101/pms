using System.Text.Json;
using Pms.Api.Auth;
using Pms.Api.Db;

namespace Pms.Api.Domain;

/// <summary>
/// Module 2 start-up steps. Safe to run on every start:
/// default charge codes + outlets for every property that has none, one-time rights for existing users,
/// demo manager PINs, and a folio (with past room nights) for guests who are already in house.
/// </summary>
public static class FolioSetup
{
    public record CodeDef(string Code, string Name, string Grp, string Kind, string Taxes, decimal Rate, bool Outlet, string? Rev, string Gl);

    /// <summary>The agreed code list (101–912, reversal codes 199 / 299 / 399 / 499 / 599 / 699 / 999).</summary>
    public static readonly CodeDef[] DefaultCodes =
    [
        // Room. 101 takes service charge 10% and sales tax 16% on room + SC, same as the booking estimate.
        new("101", "Room Charge", "room", "charge", "303,301", 0, false, "199", "4100"),
        new("102", "Extra Bed", "room", "charge", "301", 0, false, "199", "4110"),
        new("103", "Early Check-in", "room", "charge", "301", 0, false, "199", "4120"),
        new("104", "Late Check-out", "room", "charge", "301", 0, false, "199", "4120"),
        new("105", "Day Use", "room", "charge", "301", 0, false, "199", "4130"),
        new("106", "No-Show", "room", "charge", "301", 0, false, "199", "4140"),
        new("107", "Cancellation Fee", "room", "charge", "301", 0, false, "199", "4140"),
        new("108", "Room Upgrade", "room", "charge", "301", 0, false, "199", "4100"),
        new("199", "Room Reversal", "room", "reversal", "", 0, false, null, "4100"),
        // F&B (outlet needed)
        new("201", "Food", "fb", "charge", "303,302", 0, true, "299", "4200"),
        new("202", "Beverage", "fb", "charge", "303,302", 0, true, "299", "4210"),
        new("203", "Room Service", "fb", "charge", "303,302", 0, true, "299", "4220"),
        new("204", "Mini Bar", "fb", "charge", "302", 0, true, "299", "4230"),
        new("205", "Banquet / Events", "fb", "charge", "303,302", 0, true, "299", "4240"),
        new("207", "Takeaway", "fb", "charge", "302", 0, true, "299", "4250"),
        new("299", "F&B Reversal", "fb", "reversal", "", 0, false, null, "4200"),
        // Events / halls
        new("221", "Board Room Rent", "ev", "charge", "306", 0, false, "699", "4300"),
        new("222", "Hall / Banquet Rent", "ev", "charge", "306", 0, false, "699", "4310"),
        new("223", "Equipment", "ev", "charge", "306", 0, false, "699", "4320"),
        new("224", "Event Setup / Decor", "ev", "charge", "306", 0, false, "699", "4330"),
        new("225", "Event Package", "ev", "charge", "303,302", 0, false, "699", "4340"),
        new("699", "Events Reversal", "ev", "reversal", "", 0, false, null, "4300"),
        // Tax and service charge
        new("301", "Sales Tax on Room", "tax", "charge", "", 16, false, "399", "2310"),
        new("302", "Sales Tax on F&B", "tax", "charge", "", 16, false, "399", "2320"),
        new("303", "Service Charge", "tax", "charge", "", 10, false, "399", "4600"),
        new("304", "Tourism / Municipal Tax", "tax", "charge", "", 2, false, "399", "2330"),
        new("305", "Withholding Tax", "tax", "charge", "", 0, false, "399", "2340"),
        new("306", "Sales Tax on Services", "tax", "charge", "", 16, false, "399", "2350"),
        new("399", "Tax & Service Charge Reversal", "tax", "reversal", "", 0, false, null, "2300"),
        // Services
        new("401", "Laundry", "svc", "charge", "306", 0, false, "499", "4400"),
        new("402", "Dry Cleaning", "svc", "charge", "306", 0, false, "499", "4410"),
        new("403", "Airport Pickup / Drop", "svc", "charge", "306", 0, false, "499", "4420"),
        new("404", "Transport", "svc", "charge", "306", 0, false, "499", "4420"),
        new("405", "Spa / Gym", "svc", "charge", "306", 0, false, "499", "4430"),
        new("406", "Internet / Wi-Fi", "svc", "charge", "306", 0, false, "499", "4440"),
        new("407", "Telephone", "svc", "charge", "306", 0, false, "499", "4450"),
        new("408", "Business Center (Print / Photocopy / Scan / Fax)", "svc", "charge", "306", 0, false, "499", "4460"),
        new("499", "Services Reversal", "svc", "reversal", "", 0, false, null, "4400"),
        // Other
        new("501", "Damage / Loss", "oth", "charge", "", 0, false, "599", "4900"),
        new("502", "Lost Key Card", "oth", "charge", "", 0, false, "599", "4900"),
        new("503", "Misc", "oth", "charge", "", 0, false, "599", "4990"),
        new("504", "Rounding", "oth", "charge", "", 0, false, "599", "4995"),
        new("505", "Security Deposit", "oth", "charge", "", 0, false, "599", "2410"),
        new("599", "Other Reversal", "oth", "reversal", "", 0, false, null, "4900"),
        // Payments
        new("901", "Cash", "pay", "payment", "", 0, false, "999", "1010"),
        new("902", "Card", "pay", "payment", "", 0, false, "999", "1020"),
        new("903", "Bank Transfer", "pay", "payment", "", 0, false, "999", "1030"),
        new("904", "Wallet (JazzCash / Easypaisa)", "pay", "payment", "", 0, false, "999", "1040"),
        new("905", "City Ledger", "pay", "payment", "", 0, false, "999", "1200"),
        new("906", "Advance Deposit", "pay", "payment", "", 0, false, "999", "2400"),
        new("907", "Discount / Allowance", "pay", "payment", "", 0, false, "999", "4950"),
        new("912", "Deposit Forfeit", "pay", "charge", "", 0, false, "599", "4960"),
        new("999", "Payment Reversal / Refund", "pay", "reversal", "", 0, false, null, "1010"),
    ];

    public static readonly string[] DefaultOutlets = ["Restaurant 1", "Restaurant 2", "Coffee Shop", "Room Service", "Banquet", "Mini Bar"];

    /// <summary>Charge codes, outlets and a walk-in house account for one property (only what is missing).</summary>
    public static async Task SeedProperty(Tx c, int pid)
    {
        if (await c.Scalar<int>("SELECT COUNT(*) FROM charge_codes WHERE property_id = @pid", new { pid }) > 0) return;
        foreach (var d in DefaultCodes)
            await c.Exec(
                @"INSERT INTO charge_codes (property_id, code, name, grp, kind, taxes, rate, outlet_required, reversal_code, gl)
                  VALUES (@pid, @Code, @Name, @Grp, @Kind, @Taxes, @Rate, @Outlet, @Rev, @Gl)",
                new { pid, d.Code, d.Name, d.Grp, d.Kind, d.Taxes, d.Rate, d.Outlet, d.Rev, d.Gl });
        foreach (var o in DefaultOutlets)
            await c.Exec("IF NOT EXISTS (SELECT 1 FROM outlets WHERE property_id = @pid AND name = @o) INSERT INTO outlets (property_id, name) VALUES (@pid, @o)", new { pid, o });
        await FolioService.NewFolio(c, pid, "house", null, "Walk-in sales (restaurant / coffee shop)", null);
    }

    public static async Task Ensure(Pms.Api.Db.Db db, ILogger log)
    {
        await db.InTx(async c =>
        {
            foreach (var p in await c.Q("SELECT id FROM properties"))
                await SeedProperty(c, p.Int("id"));

            if (await Once(c, "m2_rights"))
            {
                // Existing users keep their rights and get the new module 2 rights that their role preset has.
                foreach (var up in await c.Q("SELECT user_id, property_id, role, permissions FROM user_properties"))
                {
                    if (!Permissions.RolePresets.TryGetValue(up.Str("role"), out var preset)) continue;
                    var cur = JsonSerializer.Deserialize<string[]>(up["permissions"]!.ToString()!) ?? [];
                    var add = preset.Where(p => Permissions.Module2.Contains(p) && !cur.Contains(p)).ToArray();
                    if (add.Length == 0) continue;
                    await c.Exec("UPDATE user_properties SET permissions = @perms WHERE user_id = @u AND property_id = @p",
                        new { perms = JsonSerializer.Serialize(cur.Concat(add).ToArray()), u = up.Int("user_id"), p = up.Int("property_id") });
                }
                // Demo manager PIN 1234 for the demo admin and duty manager (change it from the user menu).
                var pin = BCrypt.Net.BCrypt.HashPassword("1234", 10);
                await c.Exec("UPDATE users SET pin_hash = @pin WHERE pin_hash IS NULL AND email IN ('admin@demohotel.pk', 'manager@demohotel.pk')", new { pin });
                log.LogInformation("Module 2: front desk / folio rights given to existing users");
            }

            // Guests already in house (demo data, or booked before module 2) get a folio with their past room nights.
            var inHouse = await c.Q(
                @"SELECT re.id, re.property_id, re.guest_name, re.res_no, p.business_date FROM reservations re JOIN properties p ON p.id = re.property_id
                   WHERE re.status = 'in_house' AND NOT EXISTS (SELECT 1 FROM folios f WHERE f.reservation_id = re.id)");
            foreach (var r in inHouse)
            {
                var pid = r.Int("property_id");
                var folioId = await FolioService.NewFolio(c, pid, "guest", r.Int("id"), r.Str("guest_name"), null);
                var nights = await c.Q(
                    @"SELECT rr.id AS line_id, n.day, n.rate FROM reservation_rooms rr JOIN reservation_nights n ON n.reservation_room_id = rr.id
                       WHERE rr.reservation_id = @id AND rr.status = 'active' AND n.day < @bd ORDER BY n.day, rr.id",
                    new { id = r.Int("id"), bd = r.Str("business_date") });
                var codes = await FolioService.Codes(c, pid);
                foreach (var n in nights)
                    await FolioService.PostCharge(c, pid, folioId, codes, codes["101"], n.Dec("rate"), 0, null, null, null,
                        n.Str("day"), "Room night " + n.Str("day"), n.Str("day"), n.Int("line_id"));
            }
            if (inHouse.Count > 0) log.LogInformation("Opened folios for {N} in-house reservations", inHouse.Count);
            return 0;
        });
    }

    static async Task<bool> Once(Tx c, string name)
    {
        if (await c.Scalar<int>("SELECT COUNT(*) FROM migrations WHERE name = @name", new { name }) > 0) return false;
        await c.Exec("INSERT INTO migrations (name) VALUES (@name)", new { name });
        return true;
    }
}
