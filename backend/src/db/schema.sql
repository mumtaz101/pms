-- Hotel PMS: Reservations + Availability module schema.
-- Every business table carries property_id (multi-tenant by property).
-- Idempotent: safe to run on every start.

CREATE TABLE IF NOT EXISTS properties (
  id               SERIAL PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  city             TEXT,
  currency         TEXT NOT NULL DEFAULT 'PKR',
  tax_rate         NUMERIC(6,4) NOT NULL DEFAULT 0.16,
  service_rate     NUMERIC(6,4) NOT NULL DEFAULT 0.10,
  business_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  next_res_no      INTEGER NOT NULL DEFAULT 10001,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id               SERIAL PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  is_admin         BOOLEAN NOT NULL DEFAULT false,
  active           BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RBAC: a user's rights are per property. role is a preset name,
-- permissions is the actual list of rights (option-wise, can be edited per user).
CREATE TABLE IF NOT EXISTS user_properties (
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  role             TEXT NOT NULL,
  permissions      TEXT[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, property_id)
);

CREATE TABLE IF NOT EXISTS room_types (
  id               SERIAL PRIMARY KEY,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code             TEXT NOT NULL,
  name             TEXT NOT NULL,
  max_adults       INTEGER NOT NULL DEFAULT 2,
  max_children     INTEGER NOT NULL DEFAULT 1,
  max_occupancy    INTEGER NOT NULL DEFAULT 3,
  color            TEXT NOT NULL DEFAULT '#2563eb',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  active           BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (property_id, code)
);

CREATE TABLE IF NOT EXISTS rooms (
  id               SERIAL PRIMARY KEY,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id     INTEGER NOT NULL REFERENCES room_types(id),
  number           TEXT NOT NULL,
  floor            TEXT,
  hk_status        TEXT NOT NULL DEFAULT 'clean',   -- clean | dirty | inspected
  active           BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (property_id, number)
);

CREATE TABLE IF NOT EXISTS rate_plans (
  id               SERIAL PRIMARY KEY,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  code             TEXT NOT NULL,
  name             TEXT NOT NULL,
  meal_plan        TEXT NOT NULL DEFAULT 'RO',       -- RO | BB | HB | FB
  cancel_policy    TEXT NOT NULL DEFAULT 'Free cancel 48h',
  refundable       BOOLEAN NOT NULL DEFAULT true,
  active           BOOLEAN NOT NULL DEFAULT true,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  UNIQUE (property_id, code)
);

-- Base price of a rate plan for a room type (weekday = Sun-Thu, weekend = Fri-Sat).
CREATE TABLE IF NOT EXISTS rate_plan_prices (
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  rate_plan_id     INTEGER NOT NULL REFERENCES rate_plans(id) ON DELETE CASCADE,
  room_type_id     INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  weekday_rate     NUMERIC(12,2) NOT NULL,
  weekend_rate     NUMERIC(12,2) NOT NULL,
  extra_adult      NUMERIC(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (rate_plan_id, room_type_id)
);

-- Date-specific rate override (wins over the base price).
CREATE TABLE IF NOT EXISTS daily_rates (
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  rate_plan_id     INTEGER NOT NULL REFERENCES rate_plans(id) ON DELETE CASCADE,
  room_type_id     INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  day              DATE NOT NULL,
  amount           NUMERIC(12,2) NOT NULL,
  PRIMARY KEY (rate_plan_id, room_type_id, day)
);

-- Restrictions per room type and date.
CREATE TABLE IF NOT EXISTS restrictions (
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id     INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  day              DATE NOT NULL,
  stop_sell        BOOLEAN NOT NULL DEFAULT false,
  cta              BOOLEAN NOT NULL DEFAULT false,   -- closed to arrival
  ctd              BOOLEAN NOT NULL DEFAULT false,   -- closed to departure
  min_stay         INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (room_type_id, day)
);

-- Out of order rooms. end_date is exclusive.
CREATE TABLE IF NOT EXISTS room_blocks (
  id               SERIAL PRIMARY KEY,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id          INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  start_date       DATE NOT NULL,
  end_date         DATE NOT NULL,
  reason           TEXT NOT NULL DEFAULT '',
  created_by       INTEGER REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date > start_date)
);

-- status: tentative | confirmed | in_house | checked_out | cancelled | no_show
CREATE TABLE IF NOT EXISTS reservations (
  id               SERIAL PRIMARY KEY,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  res_no           TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'confirmed',
  guest_name       TEXT NOT NULL,
  phone            TEXT,
  email            TEXT,
  company          TEXT,
  source           TEXT NOT NULL DEFAULT 'Direct',
  notes            TEXT,
  arrival          DATE NOT NULL,
  departure        DATE NOT NULL,
  room_total       NUMERIC(14,2) NOT NULL DEFAULT 0,
  service_total    NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_total        NUMERIC(14,2) NOT NULL DEFAULT 0,
  grand_total      NUMERIC(14,2) NOT NULL DEFAULT 0,
  cancel_type      TEXT,
  cancel_reason    TEXT,
  cancel_fee       NUMERIC(14,2),
  cancelled_at     TIMESTAMPTZ,
  created_by       INTEGER REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (property_id, res_no)
);
CREATE INDEX IF NOT EXISTS reservations_dates ON reservations (property_id, arrival, departure);

-- One line per room in the reservation. departure is exclusive.
CREATE TABLE IF NOT EXISTS reservation_rooms (
  id               SERIAL PRIMARY KEY,
  reservation_id   INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  property_id      INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id     INTEGER NOT NULL REFERENCES room_types(id),
  room_id          INTEGER REFERENCES rooms(id),
  rate_plan_id     INTEGER NOT NULL REFERENCES rate_plans(id),
  arrival          DATE NOT NULL,
  departure        DATE NOT NULL,
  adults           INTEGER NOT NULL DEFAULT 1,
  children         INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'active',    -- active | cancelled
  room_total       NUMERIC(14,2) NOT NULL DEFAULT 0,
  CHECK (departure > arrival)
);
CREATE INDEX IF NOT EXISTS reservation_rooms_dates ON reservation_rooms (property_id, room_type_id, arrival, departure);

-- Night by night price locked at booking time.
CREATE TABLE IF NOT EXISTS reservation_nights (
  reservation_room_id INTEGER NOT NULL REFERENCES reservation_rooms(id) ON DELETE CASCADE,
  day              DATE NOT NULL,
  rate             NUMERIC(12,2) NOT NULL,
  PRIMARY KEY (reservation_room_id, day)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id               SERIAL PRIMARY KEY,
  property_id      INTEGER REFERENCES properties(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id),
  entity           TEXT NOT NULL,
  entity_id        INTEGER,
  action           TEXT NOT NULL,
  detail           JSONB,
  at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_entity ON audit_log (entity, entity_id);
