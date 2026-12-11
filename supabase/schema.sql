-- =====================================================================
--  CAJA RESTAURANTE — Esquema Supabase (PostgreSQL)
--  Ejecutar completo en: Supabase > SQL Editor > New query > Run
--  Es idempotente: se puede volver a ejecutar sin romper datos.
--
--  Principios:
--   * Todo el dinero en CENTAVOS (bigint). Nada de float.
--   * La base de datos RE-VALIDA la matemática (CHECK constraints):
--     aunque alguien manipule el navegador, no puede guardar un cobro
--     cuyo cambio no cuadre.
--   * Historial INBORRABLE: las tablas de movimientos solo aceptan INSERT.
--     No hay UPDATE ni DELETE. Una anulación o corrección es un registro nuevo.
--   * Multi-restaurante (SaaS): cada fila pertenece a un restaurante y
--     Row Level Security aísla los datos entre restaurantes.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Funciones de validación de conteos por denominación
-- Formato: {"2000": 3, "500": 1}  (clave = denominación en centavos)
-- ---------------------------------------------------------------------
create or replace function public.counts_valid(c jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(c) = 'object' and not exists (
    select 1 from jsonb_each(c) e
    where e.key not in ('10000','5000','2000','1000','500','100','25','10','5','1')
       or jsonb_typeof(e.value) <> 'number'
       or (e.value)::numeric <> trunc((e.value)::numeric)
       or (e.value)::numeric < 0
       or (e.value)::numeric > 100000
  );
$$;

create or replace function public.counts_total(c jsonb)
returns bigint language sql immutable as $$
  select coalesce(sum((e.key)::bigint * (e.value)::bigint), 0)::bigint
  from jsonb_each(coalesce(c, '{}'::jsonb)) e;
$$;

-- ---------------------------------------------------------------------
-- Restaurantes y miembros (cuentas de Supabase Auth)
-- ---------------------------------------------------------------------
create table if not exists public.restaurants (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (char_length(name) between 1 and 120),
  owner_id            uuid not null default auth.uid() references auth.users(id),
  currency            text not null default 'USD',
  takeout_float_cents bigint not null default 10000 check (takeout_float_cents between 0 and 10000000),
  created_at          timestamptz not null default now()
);

create table if not exists public.members (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null default 'owner' check (role in ('owner','manager')),
  created_at    timestamptz not null default now(),
  primary key (restaurant_id, user_id)
);

create or replace function public.is_member(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where restaurant_id = rid and user_id = auth.uid());
$$;

create or replace function public.is_owner(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where restaurant_id = rid and user_id = auth.uid() and role = 'owner');
$$;

-- Crear restaurante + membresía de dueño en una sola operación
create or replace function public.create_restaurant(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.restaurants(name, owner_id) values (trim(p_name), auth.uid()) returning id into rid;
  insert into public.members(restaurant_id, user_id, role) values (rid, auth.uid(), 'owner');
  return rid;
end $$;

-- ---------------------------------------------------------------------
-- Empleados (identificados con PIN en el dispositivo, estilo POS)
-- pin_hash = SHA-256(restaurant_id || ':' || PIN), calculado en el cliente
-- para permitir el cambio de usuario incluso sin internet.
-- ---------------------------------------------------------------------
create table if not exists public.employees (
  id            uuid primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 60),
  pin_hash      text not null check (pin_hash ~ '^[0-9a-f]{64}$'),
  role          text not null default 'cashier' check (role in ('manager','cashier')),
  active        boolean not null default true,
  client_at     timestamptz,
  created_at    timestamptz not null default now(),
  unique (restaurant_id, pin_hash)
);

-- ---------------------------------------------------------------------
-- Sesiones de caja (apertura con conteo inicial)
-- ---------------------------------------------------------------------
create table if not exists public.register_sessions (
  id              uuid primary key,
  restaurant_id   uuid not null references public.restaurants(id) on delete cascade,
  drawer_name     text not null default 'Caja 1' check (char_length(drawer_name) between 1 and 40),
  opened_by       uuid not null references public.employees(id),
  opening_counts  jsonb not null check (public.counts_valid(opening_counts)),
  opening_cents   bigint not null check (opening_cents >= 0),
  note            text check (char_length(note) <= 500),
  client_at       timestamptz not null,
  created_at      timestamptz not null default now(),
  constraint opening_matches check (opening_cents = public.counts_total(opening_counts))
);

-- ---------------------------------------------------------------------
-- Movimientos de efectivo (INSERT-ONLY)
--   sale     : cobro. in = lo que dio el cliente, out = cambio entregado
--   paid_in  : entrada de efectivo (ej. cambio traído del banco)
--   paid_out : salida de efectivo (ej. pago a proveedor)
--   adjust   : recuento / cambio de billetes (in y out libres, motivo obligatorio)
-- ---------------------------------------------------------------------
create table if not exists public.cash_transactions (
  id             uuid primary key,
  restaurant_id  uuid not null references public.restaurants(id) on delete cascade,
  session_id     uuid not null references public.register_sessions(id),
  employee_id    uuid not null references public.employees(id),
  kind           text not null check (kind in ('sale','paid_in','paid_out','adjust')),
  amount_cents   bigint not null,
  in_counts      jsonb not null default '{}' check (public.counts_valid(in_counts)),
  out_counts     jsonb not null default '{}' check (public.counts_valid(out_counts)),
  in_cents       bigint not null,
  out_cents      bigint not null,
  reference      text check (char_length(reference) <= 60),
  reason         text check (char_length(reason) <= 200),
  note           text check (char_length(note) <= 500),
  client_at      timestamptz not null,
  created_at     timestamptz not null default now(),
  constraint in_matches  check (in_cents  = public.counts_total(in_counts)),
  constraint out_matches check (out_cents = public.counts_total(out_counts)),
  constraint math_ok check (
    case kind
      when 'sale'     then amount_cents > 0 and in_cents >= amount_cents and out_cents = in_cents - amount_cents
      when 'paid_in'  then amount_cents > 0 and out_cents = 0 and amount_cents = in_cents and reason is not null
      when 'paid_out' then amount_cents > 0 and in_cents = 0 and amount_cents = out_cents and reason is not null
      when 'adjust'   then amount_cents = in_cents - out_cents and reason is not null
    end
  )
);
-- Productos del pedido (botones del menú): [{"n":"Nombre","p":1295,"q":2}, ...]
-- La base de datos comprueba que la suma de productos + impuesto = total cobrado.
create or replace function public.items_total(j jsonb) returns bigint
language sql immutable as $$
  select coalesce(sum((e->>'p')::bigint * (e->>'q')::bigint), 0)::bigint
  from jsonb_array_elements(j) e
$$;
create or replace function public.items_valid(j jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(j) = 'array' and jsonb_array_length(j) between 1 and 200 and not exists (
    select 1 from jsonb_array_elements(j) e
    where jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e->'n') <> 'string' or length(e->>'n') not between 1 and 120
       or jsonb_typeof(e->'p') <> 'number' or (e->>'p') !~ '^[0-9]{1,7}$'
       or jsonb_typeof(e->'q') <> 'number' or (e->>'q') !~ '^[1-9][0-9]{0,2}$')
$$;
alter table public.cash_transactions add column if not exists items jsonb;
alter table public.cash_transactions add column if not exists subtotal_cents bigint;
alter table public.cash_transactions add column if not exists tax_cents bigint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'items_ok') then
    alter table public.cash_transactions add constraint items_ok check (
      (items is null and subtotal_cents is null and tax_cents is null)
      or (kind = 'sale' and items is not null and public.items_valid(items)
          and subtotal_cents = public.items_total(items)
          and tax_cents between 0 and subtotal_cents
          and subtotal_cents + tax_cents = amount_cents));
  end if;
end $$;

create index if not exists cash_tx_rest_time on public.cash_transactions (restaurant_id, client_at desc);
create index if not exists cash_tx_session on public.cash_transactions (session_id);

-- Anulaciones (una por transacción, nunca se borra el original)
create table if not exists public.voids (
  id             uuid primary key,
  restaurant_id  uuid not null references public.restaurants(id) on delete cascade,
  transaction_id uuid not null unique references public.cash_transactions(id),
  employee_id    uuid not null references public.employees(id),
  approved_by    uuid references public.employees(id),
  reason         text not null check (char_length(reason) between 1 and 200),
  client_at      timestamptz not null,
  created_at     timestamptz not null default now()
);

-- Cierre de caja (uno por sesión)
create table if not exists public.register_closings (
  id              uuid primary key,
  restaurant_id   uuid not null references public.restaurants(id) on delete cascade,
  session_id      uuid not null unique references public.register_sessions(id),
  employee_id     uuid not null references public.employees(id),
  counted_counts  jsonb not null check (public.counts_valid(counted_counts)),
  counted_cents   bigint not null,
  expected_cents  bigint not null,
  variance_cents  bigint not null,
  sales_cents     bigint not null default 0,
  sales_count     integer not null default 0,
  note            text check (char_length(note) <= 500),
  client_at       timestamptz not null,
  created_at      timestamptz not null default now(),
  constraint counted_matches check (counted_cents = public.counts_total(counted_counts)),
  constraint variance_ok check (variance_cents = counted_cents - expected_cents)
);

-- ---------------------------------------------------------------------
-- Cierres de Take Out (las ediciones son revisiones nuevas: replaces_id)
-- ---------------------------------------------------------------------
create table if not exists public.takeout_closes (
  id             uuid primary key,
  restaurant_id  uuid not null references public.restaurants(id) on delete cascade,
  employee_id    uuid not null references public.employees(id),
  shift          text not null check (shift in ('day','night')),
  counts         jsonb not null check (public.counts_valid(counts)),
  counted_cents  bigint not null,
  sales_cents    bigint not null check (sales_cents > 0),
  float_cents    bigint not null check (float_cents >= 0),
  withdraw_cents bigint not null,
  tips_cents     bigint not null check (tips_cents >= 0),
  tip1_cents     bigint not null,
  tip2_cents     bigint not null,
  replaces_id    uuid references public.takeout_closes(id),
  note           text check (char_length(note) <= 500),
  client_at      timestamptz not null,
  created_at     timestamptz not null default now(),
  constraint tc_counted  check (counted_cents = public.counts_total(counts)),
  constraint tc_withdraw check (withdraw_cents = counted_cents - float_cents),
  constraint tc_tips     check (tips_cents = withdraw_cents - sales_cents),
  constraint tc_split    check (
    tip1_cents + tip2_cents = tips_cents and
    case shift when 'day' then tip2_cents = 0
               else tip2_cents = tips_cents / 2 end)
);
create index if not exists takeout_rest_time on public.takeout_closes (restaurant_id, client_at desc);

-- ---------------------------------------------------------------------
-- Auditoría de cambios en configuración (empleados / restaurante)
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id            bigserial primary key,
  restaurant_id uuid not null,
  table_name    text not null,
  row_id        text not null,
  action        text not null,
  old_data      jsonb,
  new_data      jsonb,
  actor         uuid default auth.uid(),
  at            timestamptz not null default now()
);

create or replace function public.audit_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log(restaurant_id, table_name, row_id, action, old_data, new_data)
  values (
    coalesce((to_jsonb(new) ->> 'restaurant_id')::uuid, new.id),
    tg_table_name, new.id::text, tg_op,
    case when tg_op = 'UPDATE' then to_jsonb(old) - 'pin_hash' end,
    to_jsonb(new) - 'pin_hash');
  return new;
end $$;

drop trigger if exists audit_employees on public.employees;
create trigger audit_employees after insert or update on public.employees
  for each row execute function public.audit_trigger();
drop trigger if exists audit_restaurants on public.restaurants;
create trigger audit_restaurants after update on public.restaurants
  for each row execute function public.audit_trigger();

-- ---------------------------------------------------------------------
-- Seguridad: Row Level Security + permisos mínimos
-- ---------------------------------------------------------------------
alter table public.restaurants        enable row level security;
alter table public.members            enable row level security;
alter table public.employees          enable row level security;
alter table public.register_sessions  enable row level security;
alter table public.cash_transactions  enable row level security;
alter table public.voids              enable row level security;
alter table public.register_closings  enable row level security;
alter table public.takeout_closes     enable row level security;
alter table public.audit_log          enable row level security;

-- Permisos explícitos (proyectos nuevos de Supabase pueden no darlos por defecto)
grant usage on schema public to authenticated;
grant select on public.restaurants, public.members, public.audit_log to authenticated;
grant select, insert on public.employees, public.register_sessions, public.cash_transactions,
  public.voids, public.register_closings, public.takeout_closes to authenticated;

-- Nadie anónimo toca nada. TRUNCATE no respeta RLS: se revoca a todos.
revoke all on all tables in schema public from anon;
revoke truncate, delete, references, trigger on all tables in schema public from authenticated;
revoke update on all tables in schema public from authenticated;
alter table public.restaurants add column if not exists tax_bps int not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tax_bps_ok') then
    alter table public.restaurants add constraint tax_bps_ok check (tax_bps between 0 and 3000);
  end if;
end $$;
-- Cajas y su fondo fijo: [{"name":"Caja 1","float_cents":10000}, ...]
alter table public.restaurants add column if not exists drawers jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'drawers_ok') then
    alter table public.restaurants add constraint drawers_ok check (
      jsonb_typeof(drawers) = 'array' and jsonb_array_length(drawers) <= 50 and pg_column_size(drawers) < 20000);
  end if;
end $$;
grant update (name, takeout_float_cents, currency, tax_bps, drawers) on public.restaurants to authenticated;
grant update (name, pin_hash, role, active) on public.employees to authenticated;
revoke insert on public.restaurants, public.members, public.audit_log from authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.create_restaurant(text) to authenticated;
revoke execute on function public.create_restaurant(text) from anon;

do $$
declare t text;
begin
  -- limpiar políticas previas para que el script sea re-ejecutable
  for t in select unnest(array['restaurants','members','employees','register_sessions','cash_transactions',
                               'voids','register_closings','takeout_closes','audit_log']) loop
    execute format('drop policy if exists sel on public.%I', t);
    execute format('drop policy if exists ins on public.%I', t);
    execute format('drop policy if exists upd on public.%I', t);
  end loop;
end $$;

create policy sel on public.restaurants for select using (public.is_member(id));
create policy upd on public.restaurants for update using (public.is_owner(id)) with check (public.is_owner(id));
create policy sel on public.members     for select using (user_id = auth.uid() or public.is_owner(restaurant_id));
create policy sel on public.audit_log   for select using (public.is_member(restaurant_id));

create policy sel on public.employees for select using (public.is_member(restaurant_id));
create policy ins on public.employees for insert with check (public.is_member(restaurant_id));
create policy upd on public.employees for update using (public.is_member(restaurant_id)) with check (public.is_member(restaurant_id));

do $$
declare t text;
begin
  foreach t in array array['register_sessions','cash_transactions','voids','register_closings','takeout_closes'] loop
    execute format('create policy sel on public.%I for select using (public.is_member(restaurant_id))', t);
    execute format('create policy ins on public.%I for insert with check (public.is_member(restaurant_id))', t);
  end loop;
end $$;

-- Integridad entre tablas: lo referenciado debe ser del mismo restaurante
create or replace function public.same_restaurant_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare ok boolean := true;
begin
  if tg_table_name = 'cash_transactions' then
    select (s.restaurant_id = new.restaurant_id) into ok from public.register_sessions s where s.id = new.session_id;
    if ok then select (e.restaurant_id = new.restaurant_id) into ok from public.employees e where e.id = new.employee_id; end if;
    if ok and exists (select 1 from public.register_closings c where c.session_id = new.session_id) then
      raise exception 'La caja ya está cerrada';
    end if;
  elsif tg_table_name = 'voids' then
    select (t.restaurant_id = new.restaurant_id and t.kind = 'sale') into ok from public.cash_transactions t where t.id = new.transaction_id;
  elsif tg_table_name in ('register_closings') then
    select (s.restaurant_id = new.restaurant_id) into ok from public.register_sessions s where s.id = new.session_id;
  elsif tg_table_name = 'register_sessions' then
    select (e.restaurant_id = new.restaurant_id) into ok from public.employees e where e.id = new.opened_by;
  elsif tg_table_name = 'takeout_closes' then
    select (e.restaurant_id = new.restaurant_id) into ok from public.employees e where e.id = new.employee_id;
  end if;
  if not coalesce(ok, false) then raise exception 'Referencia de otro restaurante o inválida'; end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['register_sessions','cash_transactions','voids','register_closings','takeout_closes'] loop
    execute format('drop trigger if exists guard on public.%I', t);
    execute format('create trigger guard before insert on public.%I for each row execute function public.same_restaurant_guard()', t);
  end loop;
end $$;
