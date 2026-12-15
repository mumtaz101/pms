# Demo Hotel PMS: Reservations + Availability (module 1)

The first working module of the hotel PMS. It covers sign-in with per-property rights, property setup (room types, rooms, rate plans and prices), the availability grid with rates and restrictions, the room tape chart, and reservations (quote, create, modify, cancel).

| Part | Tech | Folder |
|---|---|---|
| Web app | Next.js 16 / React 19 | `frontend/` |
| API | ASP.NET Core, .NET 10 LTS (C#, Dapper) | `backend/Pms.sln` → `backend/Pms.Api/` |
| Database | SQL Server 2022 (Express, Developer, LocalDB or Azure SQL) | created by `backend/Pms.Api/Db/schema.sql` |
| Deploy | Docker Compose | `docker-compose.yml` |

## Run it (server or laptop with Docker)

```bash
cp .env.example .env        # then change DB_PASSWORD and JWT_SECRET
docker compose up -d --build
```

SQL Server runs in Docker on x64 machines only (not ARM / Raspberry Pi) and needs at least 2 GB RAM.
`DB_PASSWORD` must be a strong password (8+ characters, upper + lower case, digit, symbol), or SQL Server will not start.

Open **http://SERVER-IP:3000**. The first start creates the tables and loads demo data:
two hotels (Demo Hotel Lahore, Demo Hotel Islamabad), rooms, rate plans and about 2 months of bookings around today's date.

Demo users (password `demo123`):

| Email | Role | Can do |
|---|---|---|
| admin@demohotel.pk | Admin | Everything, both hotels |
| bilal@demohotel.pk | Reservations | Book, modify, cancel, change rates/restrictions, both hotels |
| manager@demohotel.pk | Duty Manager | All of the above + override restrictions/overbook + out of order |
| sara@demohotel.pk | Front Office | View, book and modify. No cancel, no rates. **Lahore only** |

For a live hotel set `SEED=false` in `.env` **before the first start** (or delete the demo users), and change the passwords.

Useful commands:

```bash
docker compose logs -f backend          # API logs
docker compose down                     # stop (data is kept in the mssqldata volume)
docker compose down -v                  # stop AND delete the database
```

## Run on Windows with Visual Studio (development)

Needs **Visual Studio 2026** (Community is fine) with the **ASP.NET and web development** workload. It brings the .NET 10 SDK and SQL Server **LocalDB**. You also need **Node.js 22** for the web app.

1. Open `backend/Pms.sln` in Visual Studio.
2. Press **F5** (profile `Pms.Api`). The API starts on **http://localhost:4000**, creates the database `pms` in LocalDB, creates the tables and loads demo data. The browser opens `/api/health` and shows `{"ok":true}`.
3. In a terminal: `cd frontend`, then `npm install` and `npm run dev`. Open **http://localhost:3000** and sign in as `admin@demohotel.pk` / `demo123`.
4. Check the API: `node backend/scripts/smoke.mjs` (20 end-to-end checks; the API must be running).

The connection string is in `backend/Pms.Api/appsettings.json` (`ConnectionStrings:Pms`). The default is LocalDB:

```
Server=(localdb)\MSSQLLocalDB;Database=pms;Trusted_Connection=True;TrustServerCertificate=True
```

For SQL Server Express or a full SQL Server instead, change it, for example
`Server=.\SQLEXPRESS;Database=pms;Trusted_Connection=True;TrustServerCertificate=True`, or with a SQL login
`Server=localhost,1433;Database=pms;User Id=sa;Password=...;TrustServerCertificate=True`.
The database is created on first start if the login is allowed to create databases; otherwise create an empty database `pms` first.
You can look at the tables in SQL Server Object Explorer (View menu) or SSMS.

To wipe the database and reload demo data: choose the **Reset demo data** profile next to the green Run button and press F5 (or `dotnet run --project backend/Pms.Api -- --reset-demo`). It drops all PMS tables, recreates them, loads demo data and exits.

Settings (in `appsettings.json` or as environment variables): `ConnectionStrings:Pms` (env `ConnectionStrings__Pms`), `JWT_SECRET`, `SEED` (`false` = no demo data), `SEED_BUSINESS_DATE`, `CORS_ORIGIN`.

Without Visual Studio (any OS with the .NET 10 SDK): `dotnet run --project backend/Pms.Api` does the same as F5.

## How it works

**Multi-property.** Every table has `property_id`. All API routes are `/api/p/:propertyId/...`, and the API checks on every call that the user has that property.

**Rights (RBAC).** A user's rights are stored per property as a list of option-wise permissions (`user_properties.permissions`). Roles (Admin, Duty Manager, Reservations, Front Office) are presets that fill this list. A menu item without the right shows grey and says "No access". The list of rights is in `backend/Pms.Api/Auth/Auth.cs` (`Permissions`).

**Availability.** Per room type and night: active rooms − out of order − booked (tentative, confirmed, in house, checked out). Overbooking shows red with a negative number.

**Rates.** Each rate plan has a base weekday price and weekend price (Fri and Sat nights) per room type, plus an extra-adult charge above 2 adults. A date-wise override (set on the Rates & Restrictions screen) wins over the base price. Prices are locked night by night on the booking.

**Restrictions** per room type and date: stop-sell, closed to arrival (CTA), closed to departure (CTD), and minimum stay (checked on the arrival date). Breaking a restriction or overbooking needs the `reservations.override` right (Duty Manager and Admin). Then the user ticks "Override" and it is written to the history.

**Quote.** Room charges + 10% service charge + 16% sales tax on (room + service charge). The rates are set per property in Setup.

**Cancel.** The types are free, late (1st night fee) and no-show (1st night fee, only on or after arrival). The fee can be waived. A reason is required.

**Safety.** Bookings are saved one at a time per property (a SQL Server application lock, `sp_getapplock`), so two users cannot sell the last room twice. A room cannot be double-booked or booked while out of order. Every create, change, cancel and room move goes into `audit_log` and shows as History on the booking.

## Screens

The look follows the "Enterprise PMS" mockup: navy header (property switch, quick find, SQL Server status, business date, + New Booking) and a white module tab bar. Tabs a user has no right for are greyed out.

- **Dashboard**: occupancy, in-house, arrivals and departures due, ADR, RevPAR, housekeeping readiness, room category inventory with BAR tariff, arrivals due today and in-house guests.
- **Tape Chart**: 10-day room matrix with category cards. Click a bar to open the reservation, click a free cell to book that room. **Rates & Restrictions** opens the full grid (7/14/30 days, rates per plan, SS/CTA/CTD/min stay, room moves, out of order).
- **New Booking** (2-step dialog, from anywhere): guest, status, VIP, CNIC/passport, mobile, company, one or more rooms with dates, category and room number; then rate plan, source, pax, email, notes and the live estimate (room, SC, tax, total) with restriction warnings.
- **Reservations & Files**: KPI strip, status filters, search (conf #, guest, CNIC, phone, company), cards or table view, Confirm / Slip / Edit / Cancel.
- **Guest profile**: guest and stay details, rooms with night-by-night tariff, totals, history, confirmation slip print, cancel / no-show.
- **In-House Guests** and **Housekeeping** (HK status per room, "Mark all dirty clean").
- **Master Data & Setup**: hotel profile (name, city, service charge, tax, business date), room categories, rooms, rate plans & tariffs, SQL Server link status.
- **Group Reservations**, **Folio & Cashiering**, **Reports & Night Audit**: placeholders, they come with the next modules.

## Not done yet (next steps)

- User management screen (add users, tick rights per option). For now users and rights come from the seed or SQL.
- Check-in / check-out, folio, payments and deposits (Front Desk module). The `in_house` / `checked_out` statuses exist but are only set by demo data.
- Night audit (rolling the business date). For now the business date is changed in Master Data.
- Group blocks / allotments, waitlist, guest profiles, company accounts, blacklist, ID scan, GRC and print templates from the mockup.
- Channel manager / OTA connection and the booking engine.
- Rate restrictions per rate plan (now they are per room type), and occupancy-based pricing beyond the extra-adult charge.
- HTTPS: put Nginx or Caddy in front of port 3000 on the VPS.
- Automated tests are only the API smoke script. There are no unit or UI tests yet.

## Screenshots

![Dashboard](docs/dashboard.png)
![Tape chart](docs/tape-chart.png)
![Reservations](docs/reservations.png)
![New booking](docs/new-booking.png)
![Rates & Restrictions](docs/availability.png)
