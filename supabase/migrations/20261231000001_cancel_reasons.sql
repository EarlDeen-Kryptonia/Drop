-- Cancellation reasons: pickers for passengers and drivers, a log of every cancellation with its reason, and a review step for
-- the passenger's fee when the reason points at the driver. Reasons are editable in Admin. Nothing here moves money by itself.
create table app.cancel_reasons (
  id        bigserial primary key,
  audience  text not null check (audience in ('rider', 'driver')),
  -- 'searching' = before a driver accepted, 'accepted' = after, 'any' = both.
  stage     text not null check (stage in ('searching', 'accepted', 'any')),
  code      text not null,
  label     text not null check (length(label) between 2 and 80),
  -- Whose side the reason points at. 'driver' and 'safety' on a passenger cancel hold the passenger's fee for an admin to review.
  fault     text not null default 'none' check (fault in ('none', 'rider', 'driver', 'safety')),
  sort      integer not null default 0,
  active    boolean not null default true,
  created_at timestamptz not null default now(),
  unique (audience, code)
);
alter table app.cancel_reasons enable row level security;

insert into app.cancel_reasons (audience, stage, code, label, fault, sort) values
  ('rider', 'searching', 'wait_too_long',        'Taking too long to find a driver',             'none',   10),
  ('rider', 'searching', 'fare_too_high',        'The fare is too high',                         'none',   20),
  ('rider', 'accepted',  'driver_far',           'Driver is too far or taking too long',         'driver', 10),
  ('rider', 'accepted',  'driver_not_moving',    'Driver is not moving or going the wrong way',  'driver', 20),
  ('rider', 'accepted',  'driver_asked_cancel',  'Driver asked me to cancel',                    'driver', 30),
  ('rider', 'accepted',  'driver_asked_money',   'Driver asked for extra money or to pay outside the app', 'driver', 40),
  ('rider', 'accepted',  'vehicle_mismatch',     'The car or rider does not match the app',      'driver', 50),
  ('rider', 'accepted',  'unsafe',               'I feel unsafe',                                'safety', 60),
  ('rider', 'any',       'wrong_location',       'Wrong pickup or drop-off',                     'none',   110),
  ('rider', 'any',       'plans_changed',        'I changed my plans',                           'none',   120),
  ('rider', 'any',       'booked_by_mistake',    'I booked by mistake',                          'none',   130),
  ('rider', 'any',       'found_other_ride',     'I found another ride',                         'none',   140),
  ('rider', 'any',       'other',                'Other',                                        'none',   900),
  ('driver', 'accepted', 'rider_not_there',      'Passenger is not at the pickup or not answering', 'rider', 10),
  ('driver', 'accepted', 'rider_asked_cancel',   'Passenger asked me to cancel',                 'rider',  20),
  ('driver', 'accepted', 'rider_changed_trip',   'Passenger wants a different destination or extra stops', 'rider', 30),
  ('driver', 'accepted', 'pickup_too_far',       'Pickup is too far or I cannot find it',        'none',   40),
  ('driver', 'accepted', 'road_blocked',         'Road blocked or heavy traffic',                'none',   50),
  ('driver', 'accepted', 'vehicle_problem',      'Vehicle problem or emergency',                 'none',   60),
  ('driver', 'accepted', 'rider_unsafe',         'Passenger asked to pay outside the app, or was abusive', 'safety', 70),
  ('driver', 'accepted', 'other',                'Other',                                        'none',   900);

-- One row per cancellation by a passenger or a driver. A driver backing out sends the ride back to other drivers, so the ride row
-- alone cannot hold that; this table does. Fee columns are only filled for a passenger cancelling after a driver accepted.
create table app.ride_cancellations (
  id              bigserial primary key,
  ride_id         bigint not null references app.ride_requests (id) on delete cascade,
  actor           text not null check (actor in ('rider', 'driver')),
  user_id         bigint references app.users (id) on delete set null,
  reason_code     text,
  reason_label    text,
  fault           text,
  note            text,
  stage           text not null,
  fee_due         numeric(14, 2) not null default 0,
  fee_charged     numeric(14, 2) not null default 0,
  fee_unpaid      numeric(14, 2) not null default 0,
  -- 'pending' = held for an admin because the reason points at the driver or safety; then 'waived' or 'charged'.
  fee_review      text check (fee_review in ('pending', 'waived', 'charged')),
  reviewed_by     bigint references app.users (id) on delete set null,
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index ride_cancellations_recent_idx on app.ride_cancellations (created_at desc);
create index ride_cancellations_review_idx on app.ride_cancellations (fee_review) where fee_review = 'pending';
create index ride_cancellations_ride_idx on app.ride_cancellations (ride_id);
alter table app.ride_cancellations enable row level security;
