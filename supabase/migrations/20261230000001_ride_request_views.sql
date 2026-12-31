-- Which drivers currently have a searching ride request on their screen. The driver app already polls its request list;
-- each poll stamps the requests it returned. The passenger's "Finding your driver" screen shows how many drivers stamped
-- the request recently, plus a few of their profile photos. Rows go away with the request.
create table if not exists app.ride_request_views (
  request_id   bigint not null references app.ride_requests (id) on delete cascade,
  driver_id    bigint not null references app.users (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  primary key (request_id, driver_id)
);
create index if not exists ride_request_views_recent_idx on app.ride_request_views (request_id, last_seen_at desc);
alter table app.ride_request_views enable row level security;
comment on table app.ride_request_views is 'Drivers who recently had a searching ride request on screen (stamped by the driver request poll). Read by the passenger "drivers viewing" count.';
