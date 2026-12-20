-- photos.created_at was "timestamp without time zone". It holds UTC (the
-- database runs in UTC and the default is now()), but with no zone in the
-- value, clients read it as their own local time: in Nairobi every post looked
-- three hours older. Store it as timestamptz so the API returns "+00:00".
--
-- No view, policy or index depends on the column (checked 2026-12-19).

alter table public.photos
  alter column created_at type timestamptz using created_at at time zone 'UTC',
  alter column created_at set default now();

-- The feed, highlights and swipe screens all sort photos newest first.
create index if not exists photos_created_at_idx
  on public.photos (created_at desc);
