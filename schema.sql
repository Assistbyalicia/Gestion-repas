-- Schéma Supabase pour l'appli Menus & courses.
-- À coller dans Supabase > SQL Editor, puis Run.

create table if not exists recipes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  ingredients jsonb not null default '[]'::jsonb,  -- [{ "name": "pâtes", "qty": 500, "unit": "g" }]
  created_at timestamptz not null default now()
);

create table if not exists days (
  date date primary key,
  presence text not null default '',               -- '' inconnu, 'non', 'midi', 'soir', 'midi,soir'
  midi_recipe uuid references recipes(id) on delete set null,
  midi_text text not null default '',
  soir_recipe uuid references recipes(id) on delete set null,
  soir_text text not null default ''
);

create table if not exists stock (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  qty numeric not null default 0,
  unit text not null default '',
  updated_at timestamptz not null default now()
);

-- Accès réservé aux personnes connectées (magic link par e-mail).
alter table recipes enable row level security;
alter table days enable row level security;
alter table stock enable row level security;

create policy "auth all recipes" on recipes for all to authenticated using (true) with check (true);
create policy "auth all days" on days for all to authenticated using (true) with check (true);
create policy "auth all stock" on stock for all to authenticated using (true) with check (true);

-- Droits de base pour les personnes connectées (sans eux : "permission denied").
grant select, insert, update, delete on recipes, days, stock to authenticated;

-- Repas prévus sans jour précis (à placer plus tard).
create table if not exists planned_meals (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table planned_meals enable row level security;
grant select, insert, update, delete on planned_meals to authenticated;
create policy "auth all planned" on planned_meals for all to authenticated using (true) with check (true);

-- Présence des filles (jamais ensemble) : '' aucune, '1' fille 1, '2' fille 2.
alter table days add column if not exists fille text not null default '';
-- Réglages (prénoms des filles).
create table if not exists settings (key text primary key, value text not null default '');
alter table settings enable row level security;
grant select, insert, update, delete on settings to authenticated;
create policy "auth all settings" on settings for all to authenticated using (true) with check (true);
insert into settings(key, value) values ('fille1', 'Fille 1'), ('fille2', 'Fille 2') on conflict do nothing;

alter table days add column if not exists fille_midi text not null default '';
alter table days add column if not exists fille_soir text not null default '';

-- Nouvelles colonnes : tags, rating, min_qty (seuil d'alerte stock)
alter table recipes add column if not exists tags text[] not null default '{}';
alter table recipes add column if not exists rating smallint;
alter table stock add column if not exists min_qty numeric;

-- Colonnes planned_meals ajoutées progressivement (si absentes)
alter table planned_meals add column if not exists day date;
alter table planned_meals add column if not exists label text not null default '';
alter table planned_meals add column if not exists consumed boolean not null default false;
alter table planned_meals add column if not exists people smallint;
alter table planned_meals add column if not exists slot text not null default '';

-- recipe_id peut être null pour les repas libres (restes, sortie…)
alter table planned_meals alter column recipe_id drop not null;

-- Colonnes recipes ajoutées progressivement (si absentes)
alter table recipes add column if not exists photo text;
alter table recipes add column if not exists servings smallint not null default 4;
alter table recipes add column if not exists prep_time smallint;    -- minutes
alter table recipes add column if not exists cook_time smallint;    -- minutes
alter table recipes add column if not exists cook_temp smallint;    -- °C
