-- Hotel PMS: Reservations + Availability module schema (SQL Server 2019+ / Azure SQL / LocalDB).
-- Every business table carries property_id (multi-tenant by property).
-- Idempotent: safe to run on every start. Batches are split on lines that say GO.
-- Dates are DATE ('YYYY-MM-DD'); departure / end dates are exclusive. Times are UTC (DATETIME2).
-- Only some foreign keys cascade, because SQL Server does not allow two cascade paths to one table.

IF OBJECT_ID('dbo.properties') IS NULL
CREATE TABLE dbo.properties (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  code             NVARCHAR(20)  NOT NULL UNIQUE,
  name             NVARCHAR(200) NOT NULL,
  city             NVARCHAR(100) NULL,
  currency         NVARCHAR(10)  NOT NULL DEFAULT 'PKR',
  tax_rate         DECIMAL(6,4)  NOT NULL DEFAULT 0.16,
  service_rate     DECIMAL(6,4)  NOT NULL DEFAULT 0.10,
  business_date    DATE          NOT NULL DEFAULT CAST(SYSUTCDATETIME() AS DATE),
  next_res_no      INT           NOT NULL DEFAULT 10001,
  created_at       DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.users') IS NULL
CREATE TABLE dbo.users (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  email            NVARCHAR(320) NOT NULL UNIQUE,
  name             NVARCHAR(200) NOT NULL,
  password_hash    NVARCHAR(100) NOT NULL,
  is_admin         BIT           NOT NULL DEFAULT 0,
  active           BIT           NOT NULL DEFAULT 1,
  created_at       DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- RBAC: a user's rights are per property. role is a preset name,
-- permissions is the actual list of rights as a JSON array (option-wise, can be edited per user).
IF OBJECT_ID('dbo.user_properties') IS NULL
CREATE TABLE dbo.user_properties (
  user_id          INT NOT NULL REFERENCES dbo.users(id) ON DELETE CASCADE,
  property_id      INT NOT NULL REFERENCES dbo.properties(id) ON DELETE CASCADE,
  role             NVARCHAR(50)  NOT NULL,
  permissions      NVARCHAR(MAX) NOT NULL DEFAULT '[]' CHECK (ISJSON(permissions) = 1),
  PRIMARY KEY (user_id, property_id)
);
GO

IF OBJECT_ID('dbo.room_types') IS NULL
CREATE TABLE dbo.room_types (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  property_id      INT NOT NULL REFERENCES dbo.properties(id) ON DELETE CASCADE,
  code             NVARCHAR(20)  NOT NULL,
  name             NVARCHAR(200) NOT NULL,
  max_adults       INT NOT NULL DEFAULT 2,
  max_children     INT NOT NULL DEFAULT 1,
  max_occupancy    INT NOT NULL DEFAULT 3,
  color            NVARCHAR(20)  NOT NULL DEFAULT '#2563eb',
  sort_order       INT NOT NULL DEFAULT 0,
  active           BIT NOT NULL DEFAULT 1,
  CONSTRAINT uq_room_types UNIQUE (property_id, code)
);
GO

IF OBJECT_ID('dbo.rooms') IS NULL
CREATE TABLE dbo.rooms (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  property_id      INT NOT NULL REFERENCES dbo.properties(id) ON DELETE CASCADE,
  room_type_id     INT NOT NULL REFERENCES dbo.room_types(id),
  number           NVARCHAR(20)  NOT NULL,
  floor            NVARCHAR(20)  NULL,
  hk_status        NVARCHAR(20)  NOT NULL DEFAULT 'clean',   -- clean | dirty | inspected
  active           BIT NOT NULL DEFAULT 1,
  CONSTRAINT uq_rooms UNIQUE (property_id, number)
);
GO

IF OBJECT_ID('dbo.rate_plans') IS NULL
CREATE TABLE dbo.rate_plans (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  property_id      INT NOT NULL REFERENCES dbo.properties(id) ON DELETE CASCADE,
  code             NVARCHAR(20)  NOT NULL,
  name             NVARCHAR(200) NOT NULL,
  meal_plan        NVARCHAR(10)  NOT NULL DEFAULT 'RO',       -- RO | BB | HB | FB
  cancel_policy    NVARCHAR(400) NOT NULL DEFAULT 'Free cancel 48h',
  refundable       BIT NOT NULL DEFAULT 1,
  active           BIT NOT NULL DEFAULT 1,
  sort_order       INT NOT NULL DEFAULT 0,
  CONSTRAINT uq_rate_plans UNIQUE (property_id, code)
);
GO

-- Base price of a rate plan for a room type (weekday = Sun-Thu, weekend = Fri-Sat nights).
IF OBJECT_ID('dbo.rate_plan_prices') IS NULL
CREATE TABLE dbo.rate_plan_prices (
  property_id      INT NOT NULL REFERENCES dbo.properties(id),
  rate_plan_id     INT NOT NULL REFERENCES dbo.rate_plans(id) ON DELETE CASCADE,
  room_type_id     INT NOT NULL REFERENCES dbo.room_types(id),
  weekday_rate     DECIMAL(12,2) NOT NULL,
  weekend_rate     DECIMAL(12,2) NOT NULL,
  extra_adult      DECIMAL(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (rate_plan_id, room_type_id)
);
GO

-- Date-specific rate override (wins over the base price).
IF OBJECT_ID('dbo.daily_rates') IS NULL
CREATE TABLE dbo.daily_rates (
  property_id      INT NOT NULL REFERENCES dbo.properties(id),
  rate_plan_id     INT NOT NULL REFERENCES dbo.rate_plans(id) ON DELETE CASCADE,
  room_type_id     INT NOT NULL REFERENCES dbo.room_types(id),
  day              DATE NOT NULL,
  amount           DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (rate_plan_id, room_type_id, day)
);
GO

-- Restrictions per room type and date.
IF OBJECT_ID('dbo.restrictions') IS NULL
CREATE TABLE dbo.restrictions (
  property_id      INT NOT NULL REFERENCES dbo.properties(id),
  room_type_id     INT NOT NULL REFERENCES dbo.room_types(id) ON DELETE CASCADE,
  day              DATE NOT NULL,
  stop_sell        BIT NOT NULL DEFAULT 0,
  cta              BIT NOT NULL DEFAULT 0,   -- closed to arrival
  ctd              BIT NOT NULL DEFAULT 0,   -- closed to departure
  min_stay         INT NOT NULL DEFAULT 1,
  PRIMARY KEY (room_type_id, day)
);
GO

-- Out of order rooms. end_date is exclusive.
IF OBJECT_ID('dbo.room_blocks') IS NULL
CREATE TABLE dbo.room_blocks (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  property_id      INT NOT NULL REFERENCES dbo.properties(id),
  room_id          INT NOT NULL REFERENCES dbo.rooms(id) ON DELETE CASCADE,
  start_date       DATE NOT NULL,
  end_date         DATE NOT NULL,
  reason           NVARCHAR(400) NOT NULL DEFAULT '',
  created_by       INT NULL REFERENCES dbo.users(id),
  created_at       DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CHECK (end_date > start_date)
);
GO

-- status: tentative | confirmed | in_house | checked_out | cancelled | no_show
IF OBJECT_ID('dbo.reservations') IS NULL
CREATE TABLE dbo.reservations (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  property_id      INT NOT NULL REFERENCES dbo.properties(id) ON DELETE CASCADE,
  res_no           NVARCHAR(30)  NOT NULL,
  status           NVARCHAR(20)  NOT NULL DEFAULT 'confirmed',
  guest_name       NVARCHAR(200) NOT NULL,
  phone            NVARCHAR(50)  NULL,
  email            NVARCHAR(320) NULL,
  company          NVARCHAR(200) NULL,
  source           NVARCHAR(50)  NOT NULL DEFAULT 'Direct',
  notes            NVARCHAR(MAX) NULL,
  arrival          DATE NOT NULL,
  departure        DATE NOT NULL,
  room_total       DECIMAL(14,2) NOT NULL DEFAULT 0,
  service_total    DECIMAL(14,2) NOT NULL DEFAULT 0,
  tax_total        DECIMAL(14,2) NOT NULL DEFAULT 0,
  grand_total      DECIMAL(14,2) NOT NULL DEFAULT 0,
  cancel_type      NVARCHAR(20)  NULL,
  cancel_reason    NVARCHAR(400) NULL,
  cancel_fee       DECIMAL(14,2) NULL,
  cancelled_at     DATETIME2 NULL,
  created_by       INT NULL REFERENCES dbo.users(id),
  created_at       DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at       DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT uq_reservations UNIQUE (property_id, res_no)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'reservations_dates')
  CREATE INDEX reservations_dates ON dbo.reservations (property_id, arrival, departure);
GO

-- One line per room in the reservation. departure is exclusive.
IF OBJECT_ID('dbo.reservation_rooms') IS NULL
CREATE TABLE dbo.reservation_rooms (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  reservation_id   INT NOT NULL REFERENCES dbo.reservations(id) ON DELETE CASCADE,
  property_id      INT NOT NULL REFERENCES dbo.properties(id),
  room_type_id     INT NOT NULL REFERENCES dbo.room_types(id),
  room_id          INT NULL REFERENCES dbo.rooms(id),
  rate_plan_id     INT NOT NULL REFERENCES dbo.rate_plans(id),
  arrival          DATE NOT NULL,
  departure        DATE NOT NULL,
  adults           INT NOT NULL DEFAULT 1,
  children         INT NOT NULL DEFAULT 0,
  status           NVARCHAR(20) NOT NULL DEFAULT 'active',    -- active | cancelled
  room_total       DECIMAL(14,2) NOT NULL DEFAULT 0,
  CHECK (departure > arrival)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'reservation_rooms_dates')
  CREATE INDEX reservation_rooms_dates ON dbo.reservation_rooms (property_id, room_type_id, arrival, departure);
GO

-- Night by night price locked at booking time.
IF OBJECT_ID('dbo.reservation_nights') IS NULL
CREATE TABLE dbo.reservation_nights (
  reservation_room_id INT NOT NULL REFERENCES dbo.reservation_rooms(id) ON DELETE CASCADE,
  day              DATE NOT NULL,
  rate             DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (reservation_room_id, day)
);
GO

IF OBJECT_ID('dbo.audit_log') IS NULL
CREATE TABLE dbo.audit_log (
  id               INT IDENTITY(1,1) PRIMARY KEY,
  property_id      INT NULL REFERENCES dbo.properties(id),
  user_id          INT NULL REFERENCES dbo.users(id),
  entity           NVARCHAR(50) NOT NULL,
  entity_id        INT NULL,
  action           NVARCHAR(50) NOT NULL,
  detail           NVARCHAR(MAX) NULL CHECK (detail IS NULL OR ISJSON(detail) = 1),
  at               DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'audit_entity')
  CREATE INDEX audit_entity ON dbo.audit_log (entity, entity_id);
GO

-- v2 (UI redesign): guest ID / passport number and VIP tier on the reservation.
IF COL_LENGTH('dbo.reservations', 'id_no') IS NULL ALTER TABLE dbo.reservations ADD id_no NVARCHAR(60) NULL;
GO
IF COL_LENGTH('dbo.reservations', 'vip') IS NULL ALTER TABLE dbo.reservations ADD vip NVARCHAR(20) NULL;
GO
