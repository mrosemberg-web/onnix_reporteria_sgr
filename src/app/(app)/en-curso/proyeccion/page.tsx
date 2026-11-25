import { TituloRegion } from "@/components/BotonExcel";
import { Buscador } from "@/components/Buscador";
import { FechaCorteMes } from "@/components/FechaCorteMes";
import { textoBusqueda } from "@/lib/busqueda";
import { BarrasAcumulado } from "@/components/graficos";
import { EncabezadoSeguimiento, SinSeguimiento } from "@/components/seguimiento-ui";
import { Indicador, Lectura } from "@/components/ui";
import { requerirSeccion } from "@/lib/auth";
import type { SearchParams } from "@/lib/filtros";
import { fecha, gs, gsCorto, MESES, MESES_LARGOS, num, pct } from "@/lib/formato";
import { ESCENARIOS, proyeccion, TARIFA_TEST_HORA, type ItemProyeccion } from "@/lib/proyeccion";
import { leerFiltrosSeguimiento, opcionesSeguimiento } from "@/lib/seguimiento";

export const dynamic = "force-dynamic";
export const metadata = { title: "Proyección de entregas" };

const M = (v: number) => num(v / 1e6, 1);
const nombreCol = (c: string, actual: string) =>
  c === "siguiente" ? "Año siguiente" : `${MESES[+c.slice(5, 7) - 1]} ${c.slice(0, 4)}${c === actual ? " (en curso)" : ""}`;
const ORDEN = { entregado: 0, proyectado: 1, vencido: 2, no_iniciado: 3, sin_fecha: 4 };

export default async function Proyeccion({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sesion = await requerirSeccion("implementados");
  const sp = await searchParams;
  const f = { ...leerFiltrosSeguimiento(sp), fases: [], etapas: [], situaciones: [] };
  const p = await proyeccion(f, { hasta: Array.isArray(sp.hasta) ? sp.hasta[0] : sp.hasta });
  if (!p.analisis.length) return <SinSeguimiento esAdmin={sesion.rol === "admin"} />;
  const op = opcionesSeguimiento(p.analisis);
  const equipo = (fz: "desa" | "test") => p.analisis.find((a) => a.fase === fz && a.equipo)?.equipo ?? (fz === "desa" ? "Desarrollo" : "Testing");
  const actual = p.meses[0];
  const mesActual = p.matriz[0];
  const tot = (c: (typeof p.matriz)[number]) => c.desa.entregado + c.desa.proyectado + c.test.entregado + c.test.proyectado;
  const totalAnio = p.matriz.filter((c) => c.clave !== "siguiente").reduce((s, c) => s + tot(c), 0);
  const siguiente = p.matriz.find((c) => c.clave === "siguiente")!;
  const proyectadoTotal = p.matriz.reduce((s, c) => s + c.desa.proyectado + c.test.proyectado, 0);
  const estimadoTotal = p.matriz.reduce((s, c) => s + c.estimado, 0);
  const venc = p.vencidos.desa + p.vencidos.test, sinF = p.sinFecha.desa + p.sinFecha.test;
  const noIni = p.noIniciados.desa + p.noIniciados.test;
  const c = p.conciliacion;
  const enCursoSgr = p.items.filter((i) => i.origen === "en_curso").length;
  const cuenta = (d: string, mes?: (m: string | null) => boolean) => p.items.filter((i) => i.destino === d && (!mes || mes(i.mes)));
  const monto = (l: ItemProyeccion[]) => l.reduce((s, i) => s + i.desa + i.test, 0);
  const reparto: [string, number, number][] = [
    [`Ya entregado en ${MESES_LARGOS[+actual.slice(5, 7) - 1]}`, cuenta("entregado").length, monto(cuenta("entregado"))],
    ["Por entregar hasta diciembre", cuenta("proyectado", (m) => m !== "siguiente").length, monto(cuenta("proyectado", (m) => m !== "siguiente"))],
    ["Año siguiente", cuenta("proyectado", (m) => m === "siguiente").length, monto(cuenta("proyectado", (m) => m === "siguiente"))],
    ["Vencidos sin entregar", p.vencidos.sgr, p.vencidos.desa + p.vencidos.test],
    ["No iniciados", p.noIniciados.sgr, noIni],
    ["Sin fecha vigente", p.sinFecha.sgr, sinF],
  ];
  const nombreMesLargo = (c: string) => MESES_LARGOS[+c.slice(5, 7) - 1];

  let acc = 0;
  const datosGrafico = p.matriz.map((c) => {
    acc = c.clave === "siguiente" ? Math.round(tot(c) / 1e6) : acc + Math.round(tot(c) / 1e6);
    return {
      etiqueta: c.clave === "siguiente" ? "Año sig." : MESES[+c.clave.slice(5, 7) - 1],
      segmentos: [c.desa.entregado, c.desa.proyectado, c.test.entregado, c.test.proyectado].map((v) => Math.round(v / 1e6)),
      acumulado: acc, grupo: c.clave === "siguiente" ? 1 : 0,
    };
  });

  const nombreMes = (m: string) => (+m.slice(0, 4) > p.anioCorte ? "el año siguiente" : MESES_LARGOS[+m.slice(5, 7) - 1]);
  const lectura = [
    p.pendientesPase.sgr ? `${num(p.pendientesPase.sgr)} SGR terminaron su fase y esperan el pase a producción (${gsCorto(p.pendientesPase.monto)}). Figuran por entregar en ${nombreMesLargo(actual)} hasta que aparezcan implementados en la planilla de facturación.` : "",
    p.mesCerrado
      ? `La fecha de corte del mes (${fecha(p.hasta)}) ya pasó, así que ${nombreMes(p.corridos.de)} está cerrado: queda solo lo entregado${p.corridos.sgr ? ` y ${num(p.corridos.sgr)} SGR por entregar (${gsCorto(p.corridos.monto)}) pasan a ${nombreMes(p.corridos.a)}` : ""}.`
      : !p.hastaPorDefecto ? (p.corridos.sgr
        ? `Con la fecha de corte al ${fecha(p.hasta)}, ${num(p.corridos.sgr)} SGR (${gsCorto(p.corridos.monto)}) ${p.corridos.sgr === 1 ? "estimado para después de esa fecha pasa" : "estimados para después de esa fecha pasan"} de ${nombreMes(p.corridos.de)} a ${nombreMes(p.corridos.a)}.`
        : `Con la fecha de corte al ${fecha(p.hasta)} ningún SGR cambia de mes.`) : "",
    `En ${nombreMesLargo(actual)} se proyectan ${gsCorto(tot(mesActual))}: ${gsCorto(mesActual.desa.entregado + mesActual.test.entregado)} ya implementados (${num(mesActual.entregados)} SGR, según la planilla de facturación) y ${gsCorto(mesActual.desa.proyectado + mesActual.test.proyectado)} por entregar (${num(mesActual.proyectados)} SGR).`,
    `Hasta diciembre suman ${gsCorto(totalAnio)}; el año siguiente acumula ${gsCorto(tot(siguiente))} en ${num(siguiente.proyectados)} SGR.`,
    venc ? `${num(p.vencidos.sgr)} SGR con la fecha vencida y sin entregar suman ${gsCorto(venc)}. No entran en ningún mes; si se entregaran este mes, el total de ${nombreMesLargo(actual)} llegaría a ${gsCorto(tot(mesActual) + venc)}.` : "",
    noIni ? `${num(p.noIniciados.sgr)} SGR que todavía no iniciaron suman ${gsCorto(noIni)}: no tienen fecha de inicio ni de entrega, así que no entran en ningún mes.` : "",
    sinF ? `${num(p.sinFecha.sgr)} SGR iniciados sin fecha vigente (sin estimación o en análisis de alcance) suman ${gsCorto(sinF)}.` : "",
    estimadoTotal ? `${pct(proyectadoTotal ? estimadoTotal / proyectadoTotal : 0)} del monto por entregar depende de fechas de fin de testing estimadas, porque esos SGR todavía están en desarrollo.` : "",
  ].filter(Boolean);

  const ordenados = [...p.items].sort((a, b) => ORDEN[a.destino] - ORDEN[b.destino] || String(a.mes ?? a.fecha ?? "").localeCompare(String(b.mes ?? b.fecha ?? "")) || (b.desa + b.test) - (a.desa + a.test));

  const fila = (titulo: string, valores: number[], extra: number[], clase?: string) => (
    <tr className={clase}>
      <td>{titulo}</td>
      {valores.map((v, i) => <td key={i} className="n">{v ? M(v) : "–"}</td>)}
      <td className="n"><strong>{M(valores.reduce((s, v) => s + v, 0))}</strong></td>
      {extra.map((v, i) => <td key={`e${i}`} className="n debil">{v ? M(v) : "–"}</td>)}
    </tr>
  );
  const serie = (k: "desa" | "test", t: "entregado" | "proyectado") => p.matriz.map((c) => c[k][t]);
  const suma = (a: number[], b: number[]) => a.map((v, i) => v + b[i]);

  return (
    <>
      <EncabezadoSeguimiento titulo="Proyección de entregas" op={op} f={f} cargas={p.cargas} mostrarFase={false} soloPersonas
        bajada={<>Montos presupuestados por mes y por equipo según la fecha estimada de entrega, corregida por pausas y en días hábiles. Si hay desarrollo y testing, manda el fin de testing; si solo hay desarrollo, el fin de desarrollo; si es solo testing de un desarrollo del cliente, el fin de testing.</>} />

      <FechaCorteMes key={p.hasta} valor={p.hasta} min={p.limites.min} max={p.limites.max} porDefecto={p.hastaPorDefecto} />
      {!p.hastaPorDefecto && (
        <p className="solo-impresion impresion-meta">Fecha de corte del mes: {fecha(p.hasta)}. Lo estimado para después de esa fecha, dentro del mismo mes, pasa al mes siguiente.</p>
      )}

      <section className="banda">
        <Indicador nombre={`${MESES[+actual.slice(5, 7) - 1]} (mes en curso)`} valor={gsCorto(tot(mesActual))} nota={`${gsCorto(mesActual.desa.entregado + mesActual.test.entregado)} ya implementados`} />
        <Indicador nombre="Por entregar hasta diciembre" valor={gsCorto(totalAnio - mesActual.desa.entregado - mesActual.test.entregado)}
          nota={p.mesCerrado && p.hasta.slice(0, 7) === actual ? `${MESES[+actual.slice(5, 7) - 1]} cerrado al ${fecha(p.hasta)}` : `incluye ${MESES[+actual.slice(5, 7) - 1]}`} />
        <Indicador nombre="Año siguiente" valor={gsCorto(tot(siguiente))} nota={`${num(siguiente.proyectados)} SGR`} />
        <Indicador nombre="Vencidos sin entregar" valor={gsCorto(venc)} nota={`${num(p.vencidos.sgr)} SGR, fuera de los meses`} />
        <Indicador nombre="Sin fecha" valor={gsCorto(noIni + sinF)}
          nota={`${gsCorto(noIni)} no iniciados (${num(p.noIniciados.sgr)} SGR); ${gsCorto(sinF)} sin estimación (${num(p.sinFecha.sgr)} SGR)`} />
        <Indicador nombre="Con fecha estimada" valor={pct(proyectadoTotal ? estimadoTotal / proyectadoTotal : 0)} nota="del monto por entregar" />
      </section>

      <Lectura parrafos={lectura} />

      <section className="panel">
        <div className="panel-cab">
          <TituloRegion region="proyeccion">Proyección por mes y equipo</TituloRegion>
          <p>Millones de guaraníes. «Ya entregado» solo aplica al mes en curso.</p>
        </div>
        <div className="tabla-env">
          <table className="tabla-proyeccion">
            <thead>
              <tr>
                <th />
                {p.columnas.map((c) => <th key={c} className="n">{nombreCol(c, actual)}</th>)}
                <th className="n">Total</th>
                <th className="n" title="Fecha pasada y todavía en curso">Vencidos sin entregar</th>
                <th className="n" title="Sin fecha de inicio: no tienen fecha de entrega">No iniciados</th>
                <th className="n" title="Iniciados sin fecha estimada o en análisis de alcance">Sin fecha vigente</th>
              </tr>
            </thead>
            <tbody>
              <tr className="grupo"><td colSpan={p.columnas.length + 5}>Desarrollo: {equipo("desa")}</td></tr>
              {fila("Ya entregado", serie("desa", "entregado"), [0, 0, 0])}
              {fila("Por entregar", serie("desa", "proyectado"), [p.vencidos.desa, p.noIniciados.desa, p.sinFecha.desa])}
              {fila("Total desarrollo", suma(serie("desa", "entregado"), serie("desa", "proyectado")), [p.vencidos.desa, p.noIniciados.desa, p.sinFecha.desa], "subtotal")}
              <tr className="grupo"><td colSpan={p.columnas.length + 5}>Testing: {equipo("test")}</td></tr>
              {fila("Ya entregado", serie("test", "entregado"), [0, 0, 0])}
              {fila("Por entregar", serie("test", "proyectado"), [p.vencidos.test, p.noIniciados.test, p.sinFecha.test])}
              {fila("Total testing", suma(serie("test", "entregado"), serie("test", "proyectado")), [p.vencidos.test, p.noIniciados.test, p.sinFecha.test], "subtotal")}
            </tbody>
            <tfoot>
              {fila("Total de los dos equipos", p.matriz.map(tot), [venc, noIni, sinF])}
              <tr>
                <td>SGR</td>
                {p.matriz.map((c) => <td key={c.clave} className="n">{num(c.entregados + c.proyectados)}</td>)}
                <td className="n">{num(p.matriz.reduce((s, c) => s + c.entregados + c.proyectados, 0))}</td>
                <td className="n debil">{num(p.vencidos.sgr)}</td><td className="n debil">{num(p.noIniciados.sgr)}</td><td className="n debil">{num(p.sinFecha.sgr)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="debil" style={{ marginTop: 10, fontSize: "0.82rem" }}>
          De la planilla de desarrollo se toma solo el importe de desarrollo. De la de testing se toman el de testing y el de desarrollo, que entran juntos en el mes de fin de testing.
          Para los SGR que siguen en desarrollo y necesitan testing, el fin de testing se estima sumando a su entrega de desarrollo los días
          hábiles de testing que surgen del importe (÷ Gs. {num(TARIFA_TEST_HORA)} por hora ÷ 8 horas). Ya entregado: solo lo implementado en el mes según la planilla de facturación, por fecha de implementación.
          Los SGR en «Testing Finalizado» o «Desarrollo Finalizado» siguen por entregar en el mes en curso hasta que figuren implementados.
        </p>
      </section>

      <section className="panel">
        <div className="panel-cab">
          <TituloRegion region="proyeccion">Monto por mes</TituloRegion>
          <p>Millones de guaraníes. La línea acumula hasta diciembre; el año siguiente va aparte.</p>
        </div>
        <BarrasAcumulado unidad="M" nombreLinea="Acumulado del año (eje derecho)" datos={datosGrafico}
          series={[
            { nombre: "Desarrollo, ya entregado", color: "var(--desa)" },
            { nombre: "Desarrollo, por entregar", color: "color-mix(in srgb, var(--desa) 45%, var(--superficie))", colorTexto: "var(--tinta)" },
            { nombre: "Testing, ya entregado", color: "var(--test)" },
            { nombre: "Testing, por entregar", color: "color-mix(in srgb, var(--test) 45%, var(--superficie))", colorTexto: "var(--tinta)" },
          ]} />
      </section>

      <section className="panel">
        <div className="panel-cab">
          <TituloRegion region="conciliacion">Conciliación con las planillas</TituloRegion>
          <p>De dónde sale el total de la proyección y cómo se reparte. Con los mismos filtros de la pantalla.</p>
        </div>
        <div className="tabla-env">
          <table className="tabla-conciliacion">
            <thead><tr><th>Concepto</th><th className="n">SGR</th><th className="n">Importe (Gs.)</th></tr></thead>
            <tbody>
              <tr><td>Planilla de desarrollo: columna «Importe Fact Desa»</td><td className="n">{num(c.planillaDesa.sgr)}</td><td className="n">{gs(c.planillaDesa.monto)}</td></tr>
              <tr><td>Planilla de testing: columna «Importe Fact Desa» (desarrollo de SGR ya en testing)</td><td className="n">{num(c.planillaTestDesa.sgr)}</td><td className="n">{gs(c.planillaTestDesa.monto)}</td></tr>
              <tr><td>Planilla de testing: columna «Importe Fact Test»</td><td className="n">{num(c.planillaTest.sgr)}</td><td className="n">{gs(c.planillaTest.monto)}</td></tr>
              <tr className="subtotal"><td>Total tomado de las planillas en curso</td><td className="n">{num(enCursoSgr + c.yaImplementados.sgr)}</td><td className="n">{gs(c.planillaDesa.monto + c.planillaTestDesa.monto + c.planillaTest.monto)}</td></tr>
              {c.yaImplementados.sgr > 0 && <tr><td>Menos: SGR de las planillas en curso que ya figuran implementados (manda la planilla de facturación)</td><td className="n">{num(c.yaImplementados.sgr)}</td><td className="n">−{gs(c.yaImplementados.monto)}</td></tr>}
              <tr><td>Más: implementados en {MESES_LARGOS[+actual.slice(5, 7) - 1]} según la planilla de facturación (fecha de implementación)</td><td className="n">{num(c.implementados.sgr)}</td><td className="n">+{gs(c.implementados.monto)}</td></tr>
              <tr className="subtotal"><td>Total de la proyección</td><td className="n">{num(c.total.sgr)}</td><td className="n">{gs(c.total.monto)}</td></tr>
              <tr className="grupo"><td colSpan={3}>Se reparte en</td></tr>
              {reparto.map(([t, n, m]) => <tr key={t}><td>{t}</td><td className="n">{num(n)}</td><td className="n">{gs(m)}</td></tr>)}
              <tr className="grupo"><td colSpan={3}>No se toma todavía</td></tr>
              <tr className="debil"><td>Planilla de desarrollo: columna «Importe Fact Test» (testing de SGR que siguen en desarrollo)</td><td className="n">{num(c.noTomadoDesa.sgr)}</td><td className="n">{gs(c.noTomadoDesa.monto)}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="debil" style={{ marginTop: 10, fontSize: "0.82rem" }}>
          De la planilla de desarrollo se toma solo el importe de desarrollo; el de testing de esos SGR entrará cuando pasen a la planilla
          de testing. De la planilla de testing se toman los dos: el de testing y el de desarrollo, que entran juntos en el mes de fin de
          testing. Ya entregado es solo lo implementado según la planilla de facturación; los SGR que terminaron su fase pero esperan
          el pase a producción quedan por entregar.
        </p>
      </section>

      <section className="panel">
        <div className="panel-cab">
          <TituloRegion region="detalle">Detalle por SGR</TituloRegion>
          <p>De dónde sale cada monto: el mes asignado, la fecha que manda y si fue estimada.</p>
        </div>
        <Buscador>
        <div className="tabla-env">
          <table>
            <thead>
              <tr><th>Mes</th><th>SGR</th><th>Asunto</th><th>Escenario</th><th>Situación</th><th>Responsable</th>
                <th>Fecha que manda</th><th className="n">Desarrollo (Gs.)</th><th className="n">Testing (Gs.)</th><th className="n">Total (Gs.)</th></tr>
            </thead>
            <tbody>
              {ordenados.map((i) => (
                <tr key={`${i.origen}-${i.fase ?? "impl"}-${i.id_req}`}
                  data-busqueda={textoBusqueda(i.id_req, i.asunto, i.responsable, ...i.usuarios, i.lider, i.tipo, i.area, i.situacion, ESCENARIOS[i.escenario])}>
                  <td className="nombre"><DestinoChip i={i} actual={actual} /></td>
                  <td className="nombre">{i.id_req}{i.desestimado && <span className="etiqueta e-neutro" style={{ marginLeft: 6 }}>Desestimado</span>}</td>
                  <td className="recorte" title={i.asunto ?? ""}>{i.asunto}</td>
                  <td>{ESCENARIOS[i.escenario]}</td>
                  <td className="recorte" style={{ maxWidth: 220 }} title={i.situacion}>{i.situacion}</td>
                  <td>{i.responsable}</td>
                  <td className="nombre">
                    {i.fecha ? fecha(i.fecha) : "–"}
                    <span className="debil"> {i.base === "implementacion" ? "implementación" : i.base === "fin_testing" ? "fin de testing" : "fin de desarrollo"}</span>
                    {i.pendientePase && <span className="etiqueta e-leve" style={{ marginLeft: 6 }} title="Terminó la fase pero todavía no pasó a producción: se cuenta como entregado recién cuando figure implementado en la planilla de facturación">Pendiente de pase a producción</span>}
                    {i.estimada && <span className="etiqueta e-leve" style={{ marginLeft: 6 }}>Estimada</span>}
                    {i.fechaAbierta && i.destino !== "entregado" && <span className="etiqueta e-neutro" style={{ marginLeft: 6 }}
                      title="El SGR sigue en pausa: la fecha se calcula con la pausa hasta el corte y se va a seguir corriendo hasta que se retome">Pausa en curso</span>}
                    {i.corrido && <span className="etiqueta e-neutro" style={{ marginLeft: 6 }}
                      title={i.motivoCorrido === "mes_cerrado" ? `La fecha de corte del mes (${fecha(p.hasta)}) ya pasó y no se entregó` : `Posterior a la fecha de corte del mes (${fecha(p.hasta)})`}>
                      {i.motivoCorrido === "mes_cerrado" ? "Pasa al mes siguiente: mes cerrado" : "Pasa al mes siguiente"}</span>}
                  </td>
                  <td className="n">{i.desa ? gs(i.desa) : "–"}</td>
                  <td className="n">{i.test ? gs(i.test) : "–"}</td>
                  <td className="n">{gs(i.desa + i.test)}{i.descuento ? <span className="debil" title="Presupuesto por tarifa menos importe de la planilla"> (desc. {gs(i.descuento)})</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </Buscador>
      </section>
    </>
  );
}

function DestinoChip({ i, actual }: { i: ItemProyeccion; actual: string }) {
  if (i.destino === "entregado") return <span className="etiqueta e-bien">{nombreCol(actual, "")}: entregado</span>;
  if (i.destino === "vencido") return <span className="etiqueta e-mal">Vencido</span>;
  if (i.destino === "no_iniciado") return <span className="etiqueta e-neutro">No iniciado</span>;
  if (i.destino === "sin_fecha") return <span className="etiqueta e-neutro">Sin fecha vigente</span>;
  return <span className="etiqueta e-desa">{nombreCol(i.mes!, "")}</span>;
}
