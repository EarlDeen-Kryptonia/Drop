-- Reverses 20261214000001_scheduled_rides.sql. Scheduled rides that are still waiting are cancelled first so the old status list holds.
drop table if exists app.scheduled_ride_events;
drop index if exists app.ride_requests_scheduled_idx;
update app.ride_requests set status = 'cancelled', cancelled_by = 'admin', cancel_reason = 'Scheduled rides were switched off', cancelled_at = now() where status = 'scheduled';
alter table app.ride_requests drop constraint if exists ride_requests_scheduled_has_time;
alter table app.ride_requests drop constraint ride_requests_status_check;
alter table app.ride_requests add constraint ride_requests_status_check
  check (status in ('searching', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled', 'expired'));
alter table app.ride_requests
  drop column if exists schedule_reminder_sent_at,
  drop column if exists scheduled_activated_at,
  drop column if exists scheduled_claimed_at,
  drop column if exists scheduled_at;
