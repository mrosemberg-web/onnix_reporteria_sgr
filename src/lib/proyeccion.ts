import "server-only";
// Proyección de entregas por mes y por equipo (desarrollo y testing).
//
// Cada SGR entra con su monto completo en UN solo mes, según la fecha que manda:
//   1. Desarrollo y testing  -> fin de testing (desarrollo y testing van a ese mes).
//   2. Solo desarrollo       -> fin de desarrollo.
//   3. Solo testing (desarrollo del cliente) -> fin de testing.
// Se usa la entrega corregida por pausas, en días hábiles. Si el SGR todavía está en
// desarrollo y necesita testing, el fin de testing se estima: entrega de desarrollo +
// días hábiles de testing (importe de testing ÷ tarifa ÷ 8 h).
// Importes: las dos planillas traen el importe de desarrollo y el de testing de cada SGR.
//  - Planilla de DESARROLLO: se toma solo el importe de desarrollo. El de testing no se cuenta
//    todavía: entrará cuando el SGR pase a la planilla de testing.
//  - Planilla de TESTING: se toman los dos. El de testing va a la fila Testing y el de
//    desarrollo a la fila Desarrollo, ambos en el mes de fin de testing (escenario 1).
// Así nada se suma dos veces. Los implementados (planilla de facturación) aportan los dos.
import { sql } from "./db";
import { aplicarFiltros, cargarSeguimiento, type FiltrosSeguimiento } from "./seguimiento";
import { aIso, fechaMs, sumarHabiles, type Analisis } from "./seguimiento-calculo";

import { TARIFA_DESA_HORA, TARIFA_TEST_HORA } from "./reportes";
export { TARIFA_TEST_HORA };

export type Escenario = 1 | 2 | 3;
export const ESCENARIOS: Record<Escenario, string> = {
  1: "Desarrollo y testing",
  2: "Solo desarrollo",
  3: "Solo testing (desarrollo del cliente)",
};

export type Destino = "entregado" | "proyectado" | "vencido" | "no_iniciado" | "sin_fecha";

export type ItemProyeccion = {
  id_req: string;
  asunto: string | null;
  escenario: Escenario;
  origen: "en_curso" | "implementado";
  /** Área: departamento (implementados) o equipo (en curso), para buscar. */
  area: string | null;
  /** Planilla de la que sale (null: implementado, planilla de facturación). */
  fase: "desa" | "test" | null;
  situacion: string;            // fase y estado actual, en texto
  responsable: string;
  usuarios: string[];
  lider: string | null;
  tipo: string | null;
  fecha: string | null;         // fecha que manda
  base: "fin_testing" | "fin_desarrollo" | "implementacion";
  /** Terminó la fase que manda pero espera el pase a producción. */
  pendientePase: boolean;
  estimada: boolean;            // fin de testing estimado por el sistema
  destino: Destino;
  mes: string | null;           // 'AAAA-MM' o 'siguiente'
  desa: number;
  test: number;
  /** Desestimado por el cliente (cuenta como entregado). */
  desestimado: boolean;
  /** Presupuesto × tarifa menos el importe de la planilla, si es positivo. */
  descuento: number | null;
  /** Sigue en pausa: la fecha que manda se va a seguir corriendo hasta que se retome. */
  fechaAbierta: boolean;
  /** Pasó al mes siguiente por la fecha de corte del mes. */
  corrido: boolean;
  /** posterior: su fecha es posterior al corte. mes_cerrado: el corte ya pasó y no se entregó. */
  motivoCorrido?: "posterior" | "mes_cerrado";
};

const escenarioDe = (desa: number, test: number): Escenario | null =>
  desa > 0 && test > 0 ? 1 : desa > 0 ? 2 : test > 0 ? 3 : null;

function clasificar(fecha: string | null, corte: string, anioCorte: number): { destino: Destino; mes: string | null } {
  if (!fecha) return { destino: "sin_fecha", mes: null };
  if (fecha < corte) return { destino: "vencido", mes: null };
  return { destino: "proyectado", mes: +fecha.slice(0, 4) > anioCorte ? "siguiente" : fecha.slice(0, 7) };
}

function desdeEnCurso(a: Analisis, corte: string, anioCorte: number, fer: Set<string>): ItemProyeccion | null {
  // Los dos importes del SGR definen el escenario (qué fecha manda) y los días de testing a estimar…
  const impDesa = a.importe_desa ?? 0, impTest = a.importe_test ?? 0;
  // Un SGR de la planilla de testing con importe de desarrollo ya está en testing: manda el fin de testing
  // aunque su importe de testing venga vacío.
  const esc: Escenario | null = a.fase === "test" && impDesa > 0 ? 1 : escenarioDe(impDesa, impTest);
  if (!esc || a.etapa === "sin_asignacion") return null;
  // …pero el importe de testing solo se toma de la planilla de testing.
  const desa = impDesa, test = a.fase === "test" ? impTest : 0;
  if (desa + test === 0) return null;
  const base = esc === 2 ? "fin_desarrollo" : "fin_testing";
  const comun = {
    id_req: a.id_req, asunto: a.asunto, escenario: esc, origen: "en_curso" as const, fase: a.fase as "desa" | "test" | null, area: a.equipo,
    situacion: `${a.fase === "desa" ? "Desarrollo" : "Testing"}: ${a.estado ?? ""}`, responsable: a.nombre ?? a.usuario,
    usuarios: [a.usuario], lider: a.lider, tipo: a.tipo_servicio, base: base as ItemProyeccion["base"], desa, test,
    desestimado: false, descuento: null, corrido: false, fechaAbierta: a.fechaAbierta, pendientePase: false,
  };
  const finalizado = a.etapa === "finalizado";
  const mesCorte = corte.slice(0, 7);

  // La fase que manda ya terminó, pero entregado es solo lo implementado (planilla de facturación):
  // queda por entregar en el mes en curso, a la espera del pase a producción.
  const fasePropia = base === "fin_desarrollo" ? "desa" : "test";
  if (finalizado && a.fase === fasePropia) {
    return { ...comun, fecha: a.fecha_estado, estimada: false, destino: "proyectado", mes: mesCorte, pendientePase: true };
  }
  // Sin fecha de inicio no hay entrega estimada: queda aparte como «no iniciado».
  if (!a.iniciado) return { ...comun, fecha: null, estimada: false, destino: "no_iniciado", mes: null };
  if (a.situacion === "replanificacion") return { ...comun, fecha: null, estimada: false, destino: "sin_fecha", mes: null };

  // Fecha que manda.
  let fecha: string | null;
  let estimada = false;
  if (a.fase === fasePropia) {
    fecha = a.entregaCorregida;
  } else {
    // En desarrollo pero manda el fin de testing: se estima.
    const finDesa = finalizado ? a.fecha_estado : a.entregaCorregida;
    const ms = fechaMs(finDesa);
    fecha = ms == null ? null : aIso(sumarHabiles(ms, Math.max(1, Math.ceil(impTest / TARIFA_TEST_HORA / 8)), fer));
    estimada = fecha != null;
  }
  return { ...comun, fecha, estimada, ...clasificar(fecha, corte, anioCorte) };
}

type FilaHistorica = {
  id_req: string; asunto: string | null; servicio: string; estado: string | null; asignado_a: string | null;
  asignado_testing: string | null; tipo_requerimiento: string | null; desa: number; test: number; fecha_fin: string;
  desestimado: boolean; descuento: number; departamento: string | null;
};

export type Proyeccion = Awaited<ReturnType<typeof proyeccion>>;

function finDeMes(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}
function mesSiguiente(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
}

/**
 * hasta: fecha de corte del mes. Por defecto, el último día del mes en curso.
 *  - Lo que se estima entregar en ese mes pero después del corte pasa al mes siguiente.
 *  - Si el corte ya pasó (hoy es posterior), el mes está cerrado: lo que quedó por entregar
 *    en ese mes también pasa al siguiente. Lo ya entregado queda en el mes.
 */
export async function proyeccion(f: FiltrosSeguimiento, { hasta: hastaPedido }: { hasta?: string } = {}) {
  const datos = await cargarSeguimiento();
  const corte = [datos.corte.desa, datos.corte.test].sort().at(-1)!;
  const anioCorte = +corte.slice(0, 4);
  const inicioMes = `${corte.slice(0, 7)}-01`;

  // SGR que ya figuran como implementados en la planilla de facturación: manda ese registro, aunque
  // sigan en las planillas en curso (no se proyectan de nuevo).
  const [implementadosIds, [cargaFact]] = await Promise.all([
    sql<{ id_req: string }[]>`select id_req from requerimientos`,
    sql<{ corte: string }[]>`
      select coalesce(fecha_corte, (cargado_en at time zone 'America/Asuncion')::date) as corte
      from cargas where tipo = 'facturacion' order by id desc limit 1`,
  ]);
  const yaImplementado = new Set(implementadosIds.map((r) => r.id_req));
  const filtradosTodos = aplicarFiltros(datos.analisis, { ...f, etapas: [], situaciones: [] }).filter((a) => a.etapa !== "sin_asignacion");
  const yaImplementadosEnCurso = filtradosTodos.filter((a) => yaImplementado.has(a.id_req));
  const filtrados = filtradosTodos.filter((a) => !yaImplementado.has(a.id_req));
  const enCurso = filtrados
    .map((a) => desdeEnCurso(a, corte, anioCorte, datos.feriados))
    .filter((x): x is ItemProyeccion => x != null);

  // Ya entregado = implementado en el mes en curso según la planilla de facturación (fecha de implementación).
  const corteImpl = [corte, cargaFact?.corte && cargaFact.corte.slice(0, 7) === corte.slice(0, 7) ? cargaFact.corte : corte]
    .sort().at(-1)!;
  const finMes = finDeMes(corte.slice(0, 7));

  // Conciliación contra las planillas en curso (con los mismos filtros).
  const planillaDesa = filtradosTodos.filter((a) => a.fase === "desa"), planillaTest = filtradosTodos.filter((a) => a.fase === "test");
  const col = (l: typeof filtradosTodos, k: "importe_desa" | "importe_test") => l.reduce((s, a) => s + (a[k] ?? 0), 0);
  const conImporte = (l: typeof filtradosTodos, k: "importe_desa" | "importe_test") => l.filter((a) => (a[k] ?? 0) > 0).length;

  // Implementados en el mes en curso: lo único que cuenta como entregado. Importes tal como vienen en la planilla.
  const historicos = await sql<FilaHistorica[]>`
    select id_req, asunto, servicio, estado, asignado_a, asignado_testing, tipo_requerimiento, departamento,
           importe_desa::float8 as desa, importe_test::float8 as test, implementacion as fecha_fin,
           desestimado,
           greatest((case when aplica_desa then horas_presu_desa * ${TARIFA_DESA_HORA} - importe_desa else 0 end)
                  + (case when aplica_test then horas_presu_test * ${TARIFA_TEST_HORA} - importe_test else 0 end), 0)::float8 as descuento
    from v_requerimientos
    where implementacion between ${inicioMes} and ${finMes} and importe_desa + importe_test > 0`;
  const lideres = new Map(datos.analisis.map((a) => [a.usuario, a.lider]));
  const implementados: ItemProyeccion[] = historicos
    .map((h) => {
      const esc: Escenario = escenarioDe(h.desa, h.test) ?? 3;
      const usuarios = [h.asignado_a, h.asignado_testing].filter((x): x is string => !!x);
      return {
        id_req: h.id_req, asunto: h.asunto, escenario: esc, origen: "implementado" as const, fase: null, area: h.departamento,
        situacion: h.desestimado ? "Desestimado por el cliente (cuenta como entregado)" : "Implementado",
        desestimado: h.desestimado, descuento: h.desestimado && h.descuento > 0 ? h.descuento : null, corrido: false, fechaAbierta: false,
        responsable: usuarios.join(" / "), usuarios, lider: usuarios.map((u) => lideres.get(u)).find(Boolean) ?? null,
        tipo: h.tipo_requerimiento, fecha: h.fecha_fin, base: "implementacion" as const, pendientePase: false,
        estimada: false, destino: "entregado" as const, mes: corte.slice(0, 7), desa: h.desa, test: h.test,
      };
    })
    .filter((i) =>
      (!f.personas.length || i.usuarios.some((u) => f.personas.includes(u))) &&
      (!f.lideres.length || (i.lider != null && f.lideres.includes(i.lider))) &&
      (!f.servicios.length || (i.tipo != null && f.servicios.includes(i.tipo))));

  // Fecha de corte del mes: entre el inicio del mes en curso y el 31 de diciembre.
  const finAnio = `${anioCorte}-12-31`;
  const hasta = hastaPedido && /^\d{4}-\d{2}-\d{2}$/.test(hastaPedido) && hastaPedido >= inicioMes && hastaPedido <= finAnio
    ? hastaPedido : finDeMes(corte.slice(0, 7));
  const mesHasta = hasta.slice(0, 7);
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TZ || "America/Asuncion" }).format(new Date());
  const mesCerrado = hasta < hoy;
  for (const i of enCurso) {
    if (i.destino === "proyectado" && i.mes === mesHasta && i.fecha && (mesCerrado || i.fecha > hasta)) {
      i.motivoCorrido = i.fecha > hasta ? "posterior" : "mes_cerrado";
      const sig = mesSiguiente(mesHasta);
      i.mes = +sig.slice(0, 4) > anioCorte ? "siguiente" : sig;
      i.corrido = true;
    }
  }
  const items = [...implementados, ...enCurso];

  // Columnas: mes actual hasta diciembre, y el año siguiente.
  const meses: string[] = [];
  for (let m = +corte.slice(5, 7); m <= 12; m++) meses.push(`${anioCorte}-${String(m).padStart(2, "0")}`);
  const columnas = [...meses, "siguiente"];

  const suma = (l: ItemProyeccion[], k: "desa" | "test") => l.reduce((s, i) => s + i[k], 0);
  const celda = (destino: Destino, mes?: string) => items.filter((i) => i.destino === destino && (mes === undefined || i.mes === mes));
  const matriz = columnas.map((c) => {
    const ent = c === meses[0] ? celda("entregado", c) : [];
    const pro = celda("proyectado", c);
    return {
      clave: c, entregados: ent.length, proyectados: pro.length,
      desa: { entregado: suma(ent, "desa"), proyectado: suma(pro, "desa") },
      test: { entregado: suma(ent, "test"), proyectado: suma(pro, "test") },
      estimado: suma(pro.filter((i) => i.estimada), "desa") + suma(pro.filter((i) => i.estimada), "test"),
    };
  });
  const bloque = (d: Destino) => { const l = celda(d); return { sgr: l.length, desa: suma(l, "desa"), test: suma(l, "test") }; };
  const corridos = enCurso.filter((i) => i.corrido);
  const montoItems = (l: ItemProyeccion[]) => l.reduce((s, i) => s + i.desa + i.test, 0);
  const conciliacion = {
    // Lo que se toma de cada planilla.
    planillaDesa: { filas: planillaDesa.length, sgr: conImporte(planillaDesa, "importe_desa"), monto: col(planillaDesa, "importe_desa") },
    planillaTestDesa: { sgr: conImporte(planillaTest, "importe_desa"), monto: col(planillaTest, "importe_desa") },
    planillaTest: { filas: planillaTest.length, sgr: conImporte(planillaTest, "importe_test"), monto: col(planillaTest, "importe_test") },
    // Lo que NO se toma: el importe de testing de los SGR que siguen en la planilla de desarrollo.
    noTomadoDesa: { sgr: conImporte(planillaDesa, "importe_test"), monto: col(planillaDesa, "importe_test") },
    implementados: { sgr: implementados.length, monto: montoItems(implementados), hasta: corteImpl,
      desa: implementados.reduce((s, i) => s + i.desa, 0), test: implementados.reduce((s, i) => s + i.test, 0) },
    // SGR de las planillas en curso que ya figuran implementados: no se toman de las planillas en curso.
    yaImplementados: {
      sgr: yaImplementadosEnCurso.length,
      monto: yaImplementadosEnCurso.reduce((s, a) => s + (a.importe_desa ?? 0) + (a.fase === "test" ? a.importe_test ?? 0 : 0), 0),
    },
    total: { sgr: items.length, monto: montoItems(items) },
  };
  return {
    corte, anioCorte, meses, columnas, matriz, vencidos: bloque("vencido"), noIniciados: bloque("no_iniciado"), sinFecha: bloque("sin_fecha"),
    pendientesPase: { sgr: enCurso.filter((i) => i.pendientePase).length, monto: montoItems(enCurso.filter((i) => i.pendientePase)) },
    conciliacion, items,
    cargas: datos.cargas, analisis: datos.analisis,
    hasta, hastaPorDefecto: hasta === finDeMes(corte.slice(0, 7)), limites: { min: inicioMes, max: finAnio }, mesCerrado, hoy,
    corridos: { sgr: corridos.length, monto: corridos.reduce((s, i) => s + i.desa + i.test, 0), de: mesHasta, a: mesSiguiente(mesHasta) },
  };
}
