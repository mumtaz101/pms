# Demo Hotel PMS

A multi-property hotel PMS. Working modules:

1. **Reservations + Availability**: sign-in with per-property rights, property setup (room types, rooms, rate plans and prices), the availability grid with rates and restrictions, the room tape chart, and reservations (quote, create, modify, cancel).
2. **Front Desk + Folio**: Arrivals / In-house / Departures / All reservations, check-in (room checks, advance deposit), check-out (balance must be zero, early check-out), guest folios with charge codes 101–912, reversals (199 … 999) with manager PIN, house accounts, charge code master + outlets, and the night audit (room charges + business date roll).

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
| admin@demohotel.pk | Admin | Everything, both hotels. Manager PIN `1234` |
| bilal@demohotel.pk | Reservations | Book, modify, cancel, change rates/restrictions, both hotels. Sees front desk and folios, cannot post |
| manager@demohotel.pk | Duty Manager | All of the above + override, out of order, approve reversals (PIN `1234`), night audit |
| sara@demohotel.pk | Front Office | Book and modify, check-in / check-out, post charges and payments, house accounts. No cancel, no rates. **Lahore only** |

Each user can change their own PIN with **My PIN** in the top bar (needs their password).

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
4. Check the API: `node backend/scripts/smoke.mjs` (56 end-to-end checks; the API must be running). `SMOKE_AUDIT=1` adds a 57th check that runs a real night audit on the 2nd hotel, which moves its business date one day forward.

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

**Rates.** Each rate plan has a base weekday price and weekend price (Fri and Sat nights) per room type, plus an extra-adult charge above 2 adults. A date-wise override (set on the Availability screen) wins over the base price. Prices are locked night by night on the booking.

**Restrictions** per room type and date: stop-sell, closed to arrival (CTA), closed to departure (CTD), and minimum stay (checked on the arrival date). Breaking a restriction or overbooking needs the `reservations.override` right (Duty Manager and Admin). Then the user ticks "Override" and it is written to the history.

**Quote.** Room charges + 10% service charge + 16% sales tax on (room + service charge). The rates are set per property in Setup.

**Cancel.** The types are free, late (1st night fee) and no-show (1st night fee, only on or after arrival). The fee can be waived. A reason is required.

**Safety.** Bookings are saved one at a time per property (a SQL Server application lock, `sp_getapplock`), so two users cannot sell the last room twice. A room cannot be double-booked or booked while out of order. Every create, change, cancel and room move goes into `audit_log` and shows as History on the booking.

## Screens

- **Availability & rates**: room type × date heat-map (7/14/30 days), rates of the selected plan, SS/CTA/CTD/min-stay badges, totals, occupancy, arrivals/departures, revenue. Drag over cells to quote a stay, then book it or change rates and restrictions. **Rooms (tape chart)** shows bookings as bars per room. Click a bar to see it or move the room. Select free nights to book that room or put it out of order.
- **New booking**: guest & channel, one or more rooms (type, plan, dates, adults/children, room number), live quote with nights, SC and tax, and warnings.
- **Reservation list**: tabs for arrivals today, in house, future, tentative, cancelled and all, plus search.
- **Reservation**: the same form for changes, plus cancel/no-show and history.
- **Property setup**: property (tax, service charge, business date), room types, rooms, rate plans with prices.

## Not done yet (next steps)

- User management screen (add users, tick rights per option). For now users and rights come from the seed or SQL.
- Folio windows A/B split, folio transfer (deposit account → guest folio), room move during the stay, printable invoice / GRC templates, city ledger (AR) and GL export.
- Housekeeping module (room board for HK staff). For now front office marks rooms clean on the Front Desk card.
- Group blocks / allotments, waitlist, guest profiles, company accounts, blacklist, ID scan, GRC and print templates from the mockup.
- Channel manager / OTA connection and the booking engine.
- Rate restrictions per rate plan (now they are per room type), and occupancy-based pricing beyond the extra-adult charge.
- HTTPS: put Nginx or Caddy in front of port 3000 on the VPS.
- Automated tests are only the API smoke script. There are no unit or UI tests yet.

## Screenshots

![Availability](docs/availability.png)
![Tape chart](docs/tape-chart.png)
![New booking](docs/new-booking.png)


## Front Desk + Folio (module 2)

**Front Desk** (`/frontdesk`). Tabs: Arrivals (arrival = business date), In-house, Departures (due today), All reservations. Click a row: the guest card (Stay / Rate / Billing / Contact + estimate and balance) stays on top with the actions.

- **Check-in**: arrival must be the business date, every room assigned and not occupied by a guest who has not left. A dirty room needs a manager ("check in anyway") or housekeeping marks it clean. *Deposit & first postings* takes an advance (906) or another payment in the same step. The guest folio opens at check-in (or earlier with *Open folio (advance)*).
- **Check-out**: folio balance must be zero (take payment, or refund a credit with 999). Before the departure date it is an early check-out: the unused nights are released. The folio closes and the rooms become dirty.

**Folio** (`/folios/:id`). Charges left (debit), payments and credits right (credit), totals and balance. *Post charges* / *Take payment* use one code field (type the code or part of the name):

- A charge code adds its taxes itself: discount (907) first, service charge 303 (10%) on the net, then sales tax on net + service charge. 101 Room Charge = room + 10% SC + 16% tax, the same as the booking estimate. F&B codes (201–207) need an outlet.
- There is no Reverse button. Type the reversal code (199 Room, 299 F&B, 399 Tax & Service Charge, 499 Services, 599 Other, 699 Events, 999 Payment / Refund), pick the posting, a reason and the manager PIN. Nothing is deleted: a minus line goes to the same GL, and the linked discount, service charge and tax reverse in the same ratio.

**House accounts** (`/house-accounts`): non-guest accounts (walk-in restaurant sale, event deposit). They close when the balance is zero.

**Charge codes & outlets** (`/charge-codes`): the code master (group, type, taxes, outlet needed, reversal code, GL, active) and outlets per hotel. Editing needs `chargecodes.edit` (admin).

**Night audit** (`/night-audit`): stops while guests due out are still in house; pending arrivals can be marked no-show; posts tonight's 101 room charge (+ SC + tax) to every in-house room; moves the business date one day forward.

New tables: `charge_codes`, `outlets`, `folios`, `folio_lines`, `migrations`. On start the API adds the default codes and outlets to every hotel that has none, gives existing users the new rights of their role, and opens a folio (with the past room nights) for guests who are already in house. An existing database is upgraded in place; **Reset demo data** gives fresh demo data with arrivals and departures for today.
