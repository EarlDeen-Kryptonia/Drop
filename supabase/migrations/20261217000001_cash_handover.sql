-- Cash handover: after a cash trip the driver confirms in the app that the money was collected, and the passenger's
-- screen switches to "Cash paid". Nothing moves in any wallet here; this only records that the handover happened.
alter table app.ride_requests
  add column if not exists cash_collected_at timestamptz,
  add column if not exists cash_collected_amount numeric(12, 2);

comment on column app.ride_requests.cash_collected_at is 'When the driver confirmed the cash fare was collected (null = not confirmed, or not a cash trip).';
comment on column app.ride_requests.cash_collected_amount is 'The fare the driver confirmed collecting, for support to compare with the trip fare.';
