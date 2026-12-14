# Demo Hotel PMS: Reservations + Availability (module 1)

The first working module of the hotel PMS. It covers sign-in with per-property rights, property setup (room types, rooms, rate plans and prices), the availability grid with rates and restrictions, the room tape chart, and reservations (quote, create, modify, cancel).

| Part | Tech | Folder |
|---|---|---|
| Web app | Next.js 16 / React 19 | `frontend/` |
| API | NestJS 11 (Node 22) | `backend/` |
| Database | PostgreSQL 16 | created by `backend/src/db/schema.sql` |
| Deploy | Docker Compose | `docker-compose.yml` |

## Run it (server or laptop with Docker)

```bash
cp .env.example .env        # then change DB_PASSWORD and JWT_SECRET
docker compose up -d --build
```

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
docker compose down                     # stop (data is kept in the pgdata volume)
docker compose down -v                  # stop AND delete the database
```

## Run without Docker (development)

Needs Node 22 and a PostgreSQL database `pms` (user `pms`, password `pms`) on localhost.

```bash
cd backend  && npm install && npm run dev        # API on :4000, creates tables + demo data
cd frontend && npm install && npm run dev        # web on :3000, forwards /api to :4000
cd backend  && node scripts/smoke.mjs            # 20 end-to-end API checks
npm run seed -- --reset                          # (in backend, after build) wipe and reload demo data
```

## How it works

**Multi-property.** Every table has `property_id`. All API routes are `/api/p/:propertyId/...`, and the API checks on every call that the user has that property.

**Rights (RBAC).** A user's rights are stored per property as a list of option-wise permissions (`user_properties.permissions`). Roles (Admin, Duty Manager, Reservations, Front Office) are presets that fill this list. A menu item without the right shows grey and says "No access". The list of rights is in `backend/src/auth/permissions.ts`.

**Availability.** Per room type and night: active rooms − out of order − booked (tentative, confirmed, in house, checked out). Overbooking shows red with a negative number.

**Rates.** Each rate plan has a base weekday price and weekend price (Fri and Sat nights) per room type, plus an extra-adult charge above 2 adults. A date-wise override (set on the Availability screen) wins over the base price. Prices are locked night by night on the booking.

**Restrictions** per room type and date: stop-sell, closed to arrival (CTA), closed to departure (CTD), and minimum stay (checked on the arrival date). Breaking a restriction or overbooking needs the `reservations.override` right (Duty Manager and Admin). Then the user ticks "Override" and it is written to the history.

**Quote.** Room charges + 10% service charge + 16% sales tax on (room + service charge). The rates are set per property in Setup.

**Cancel.** The types are free, late (1st night fee) and no-show (1st night fee, only on or after arrival). The fee can be waived. A reason is required.

**Safety.** Bookings are saved one at a time per property (a database lock), so two users cannot sell the last room twice. A room cannot be double-booked or booked while out of order. Every create, change, cancel and room move goes into `audit_log` and shows as History on the booking.

## Screens

- **Availability & rates**: room type × date heat-map (7/14/30 days), rates of the selected plan, SS/CTA/CTD/min-stay badges, totals, occupancy, arrivals/departures, revenue. Drag over cells to quote a stay, then book it or change rates and restrictions. **Rooms (tape chart)** shows bookings as bars per room. Click a bar to see it or move the room. Select free nights to book that room or put it out of order.
- **New booking**: guest & channel, one or more rooms (type, plan, dates, adults/children, room number), live quote with nights, SC and tax, and warnings.
- **Reservation list**: tabs for arrivals today, in house, future, tentative, cancelled and all, plus search.
- **Reservation**: the same form for changes, plus cancel/no-show and history.
- **Property setup**: property (tax, service charge, business date), room types, rooms, rate plans with prices.

## Not done yet (next steps)

- User management screen (add users, tick rights per option). For now users and rights come from the seed or SQL.
- Check-in / check-out, folio, payments and deposits (Front Desk module). The `in_house` / `checked_out` statuses exist but are only set by demo data.
- Night audit (rolling the business date). For now the business date is changed in Setup.
- Group blocks / allotments, waitlist, guest profiles, company accounts, blacklist, ID scan, GRC and print templates from the mockup.
- Channel manager / OTA connection and the booking engine.
- Rate restrictions per rate plan (now they are per room type), and occupancy-based pricing beyond the extra-adult charge.
- HTTPS: put Nginx or Caddy in front of port 3000 on the VPS.
- Automated tests are only the API smoke script. There are no unit or UI tests yet.

## Screenshots

![Availability](docs/availability.png)
![Tape chart](docs/tape-chart.png)
![New booking](docs/new-booking.png)
