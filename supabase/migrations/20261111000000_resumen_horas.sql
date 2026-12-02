-- =====================================================================
-- Planilla «Resumen de horas»: horas trabajadas por persona en el período
-- (mes) contra su potencial (días hábiles × horas por día). Reemplaza a las
-- "horas cargadas ayer" de las planillas de seguimiento en el apartado En curso.
-- =====================================================================
alter table cargas drop constraint if exists cargas_tipo_check;
alter table cargas add constraint cargas_tipo_check
  check (tipo in ('facturacion', 'seguimiento_desa', 'seguimiento_test', 'resumen_horas'));

create table if not exists horas_periodo (
  id               bigint generated always as identity primary key,
  usuario          text not null,
  equipo           text,
  team_leader      text,
  periodo          text,            -- 'AAAA/MM'; vacío si la persona no cargó horas
  horas_trabajadas numeric(12,2),   -- vacío: no cargó horas en el período
  dias_habiles     int,
  potencial        numeric(12,2),
  diferencia       numeric(12,2),
  carga_id         bigint references cargas(id) on delete set null
);
alter table horas_periodo enable row level security;
