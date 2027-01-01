-- DROP Places: a directory of places that map providers do not know or place wrongly (Kogi and Lokoja first).
-- Searched before Mapbox, and it overrides a provider hit of the same name. Admins add places; passengers can name a pin,
-- which waits here as 'pending' until an admin approves it.
create table if not exists app.known_places (
  id            bigserial primary key,
  name          text not null check (length(name) between 2 and 120),
  kind          text not null default 'other',
  aliases       text[] not null default '{}',
  search_text   text not null default '',
  address       text,
  area          text,
  lat           double precision not null check (lat between -90 and 90),
  lng           double precision not null check (lng between -180 and 180),
  status        text not null default 'approved' check (status in ('approved', 'pending', 'rejected', 'hidden')),
  source        text not null default 'admin' check (source in ('admin', 'passenger', 'driver', 'import')),
  submitted_by  bigint references app.users (id) on delete set null,
  reviewed_by   bigint references app.users (id) on delete set null,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists known_places_status_idx on app.known_places (status, created_at desc);
create index if not exists known_places_submitter_idx on app.known_places (submitted_by, created_at desc);
alter table app.known_places enable row level security;
comment on table app.known_places is 'DROP Places directory. Searched first; a hit here replaces a provider hit of the same name.';

-- Qube luxury lifestyle, Lokoja. Mapbox places it about 7.5 km away, at 7.8076, 6.6599. This is the pin from the plus code QPVG+8QM.
insert into app.known_places (name, kind, aliases, search_text, address, area, lat, lng, status, source)
select 'Qube luxury lifestyle', 'lounge', array['Qube', 'Qube lounge'], 'qube luxury lifestyle qube qube lounge lokoja', 'Ibb Way, Lokoja', 'Lokoja', 7.793338, 6.726922, 'approved', 'admin'
where not exists (select 1 from app.known_places where lower(name) = 'qube luxury lifestyle');
