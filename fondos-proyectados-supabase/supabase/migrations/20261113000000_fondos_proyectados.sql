-- =====================================================================
-- FONDOS PROYECTADOS · esquema para Supabase (Postgres)
-- Equivalente a las solapas de la planilla:
--   CALENDARIO DE PAGOS -> condiciones + tramos
--   forma de pago real  -> clientes
--   NO TENER EN CUENTA  -> exclusiones
--   HOJA DE TRABAJO     -> importaciones + facturas
-- Ejecutar completo en: Supabase > SQL Editor > New query > Run
-- =====================================================================

-- ---------- Usuarios que pueden usar el sistema ----------
-- Además de tener cuenta en Supabase Auth, el email tiene que estar en esta lista.
create table if not exists public.usuarios_autorizados (
  email   text primary key,
  nombre  text,
  creado  timestamptz not null default now()
);

create or replace function public.es_autorizado()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.usuarios_autorizados
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------- Calendario de pagos ----------
create table if not exists public.condiciones (
  id      bigint generated always as identity primary key,
  nombre  text not null check (length(trim(nombre)) > 0)
);
create unique index if not exists condiciones_nombre_uk on public.condiciones (lower(nombre));

create table if not exists public.tramos (
  id            bigint generated always as identity primary key,
  condicion_id  bigint not null references public.condiciones(id) on delete cascade,
  dias          integer not null check (dias >= 0),
  porcentaje    double precision not null check (porcentaje > 0 and porcentaje <= 1)  -- fracción: 0.5 = 50%
);
create index if not exists tramos_condicion_ix on public.tramos (condicion_id);

-- ---------- Forma de pago de cada cliente ----------
create table if not exists public.clientes (
  codigo        text primary key,
  razon_social  text,
  condicion_id  bigint references public.condiciones(id) on delete restrict
);
create index if not exists clientes_condicion_ix on public.clientes (condicion_id);

-- ---------- Obras y canjes (no tener en cuenta) ----------
create table if not exists public.exclusiones (
  codigo  text primary key,
  motivo  text not null
);

-- ---------- Excel subidos ----------
create table if not exists public.importaciones (
  id       bigint generated always as identity primary key,
  archivo  text,
  fecha    timestamptz not null default now(),
  usuario  text default (auth.jwt() ->> 'email'),
  filas    integer not null default 0
);

create table if not exists public.facturas (
  id              bigint generated always as identity primary key,
  importacion_id  bigint not null references public.importaciones(id) on delete cascade,
  comprobante     text,
  pto_vta         text,
  nro             text,
  letra           text,
  fecha_emision   date not null,
  monto           double precision,
  saldo           double precision not null,
  cliente_codigo  text not null,
  razon_social    text,
  vendedor        text
);
create index if not exists facturas_importacion_ix on public.facturas (importacion_id);

-- ---------- Seguridad: solo usuarios autorizados ----------
alter table public.usuarios_autorizados enable row level security;
alter table public.condiciones          enable row level security;
alter table public.tramos               enable row level security;
alter table public.clientes             enable row level security;
alter table public.exclusiones          enable row level security;
alter table public.importaciones        enable row level security;
alter table public.facturas             enable row level security;

drop policy if exists "autorizados leen usuarios" on public.usuarios_autorizados;
create policy "autorizados leen usuarios" on public.usuarios_autorizados
  for select to authenticated using (public.es_autorizado());

do $$
declare t text;
begin
  foreach t in array array['condiciones','tramos','clientes','exclusiones','importaciones','facturas'] loop
    execute format('drop policy if exists "autorizados" on public.%I', t);
    execute format('create policy "autorizados" on public.%I for all to authenticated
                    using (public.es_autorizado()) with check (public.es_autorizado())', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon;

-- ---------- Funciones (operaciones atómicas) ----------

-- Importa un Excel: crea la importación y todas sus facturas en una sola transacción.
create or replace function public.importar_facturas(p_archivo text, p_facturas jsonb)
returns bigint
language plpgsql security invoker
set search_path = public
as $$
declare v_id bigint;
begin
  if not public.es_autorizado() then raise exception 'Usuario no autorizado'; end if;
  if jsonb_typeof(p_facturas) <> 'array' or jsonb_array_length(p_facturas) = 0 then
    raise exception 'El archivo no tiene facturas';
  end if;

  insert into public.importaciones (archivo, filas)
  values (p_archivo, jsonb_array_length(p_facturas))
  returning id into v_id;

  insert into public.facturas (importacion_id, comprobante, pto_vta, nro, letra, fecha_emision,
                               monto, saldo, cliente_codigo, razon_social, vendedor)
  select v_id, x.comprobante, x.pto_vta, x.nro, x.letra, x.fecha_emision,
         x.monto, x.saldo, x.cliente_codigo, x.razon_social, x.vendedor
  from jsonb_to_recordset(p_facturas) as x(
    comprobante text, pto_vta text, nro text, letra text, fecha_emision date,
    monto double precision, saldo double precision, cliente_codigo text, razon_social text, vendedor text);

  return v_id;
end $$;

-- Crea o modifica una condición de pago con sus tramos.
-- p_tramos: [{"dias":30,"porcentaje":0.5}, ...]  (los % deben sumar 1; se normalizan)
create or replace function public.guardar_condicion(p_id bigint, p_nombre text, p_tramos jsonb)
returns bigint
language plpgsql security invoker
set search_path = public
as $$
declare v_id bigint; v_suma double precision;
begin
  if not public.es_autorizado() then raise exception 'Usuario no autorizado'; end if;
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Falta el nombre'; end if;
  if jsonb_typeof(p_tramos) <> 'array' or jsonb_array_length(p_tramos) = 0 then
    raise exception 'Cargá al menos un tramo';
  end if;
  select sum((t->>'porcentaje')::double precision) into v_suma from jsonb_array_elements(p_tramos) t;
  if exists (select 1 from jsonb_array_elements(p_tramos) t
             where (t->>'dias')::int < 0 or (t->>'porcentaje')::double precision <= 0) then
    raise exception 'Los días deben ser ≥ 0 y cada %% mayor a 0';
  end if;
  if abs(v_suma - 1) > 0.001 then
    raise exception '%', format('Los porcentajes suman %s%%: tienen que sumar 100%%', round((v_suma * 100)::numeric, 2));
  end if;

  if p_id is null then
    insert into public.condiciones (nombre) values (trim(p_nombre)) returning id into v_id;
  else
    update public.condiciones set nombre = trim(p_nombre) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Condición inexistente'; end if;
    delete from public.tramos where condicion_id = v_id;
  end if;

  insert into public.tramos (condicion_id, dias, porcentaje)
  select v_id, (t->>'dias')::int, (t->>'porcentaje')::double precision / v_suma
  from jsonb_array_elements(p_tramos) t;

  return v_id;
exception when unique_violation then
  raise exception 'Ya existe una condición con ese nombre';
end $$;

revoke all on function public.es_autorizado()                        from public, anon;
revoke all on function public.importar_facturas(text, jsonb)          from public, anon;
revoke all on function public.guardar_condicion(bigint, text, jsonb)  from public, anon;
grant execute on function public.es_autorizado()                       to authenticated;
grant execute on function public.importar_facturas(text, jsonb)         to authenticated;
grant execute on function public.guardar_condicion(bigint, text, jsonb) to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
