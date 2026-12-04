# Reportería de productividad

Sistema web para demostrar la productividad del servicio de desarrollo y testing a un cliente: horas trabajadas contra presupuestadas, cantidad de SGR entregados por mes y acumulados en el año, tiempos de ciclo descontando pausas y el efecto de las devoluciones. Se alimenta subiendo la planilla «Facturación por período».

Stack: Next.js 15 (App Router, React 19, TypeScript) y PostgreSQL. Pensado para desplegar la base en Supabase y la aplicación en Vercel. No usa librerías de gráficos: los gráficos son SVG generados en el servidor.

## Puesta en marcha local

Requisitos: Node.js 20 o superior y un PostgreSQL (local o el de Supabase).

```bash
npm install
cp .env.example .env.local        # completar DATABASE_URL y AUTH_SECRET
npm run db:migrate                # crea tablas y vistas
npm run crear-admin -- admin "Nombre Apellido" "UnaClaveLarga2026"
npm run dev                       # http://localhost:3000
```

Ingresá con el administrador, andá a **Cargar planilla** y subí el CSV.

## Despliegue en Supabase y Vercel

1. **Supabase.** Creá un proyecto. En *Project Settings › Database › Connection string* copiá la cadena del **Transaction pooler** (puerto 6543). La app desactiva los prepared statements para que funcione con ese pooler.
2. **Esquema.** Elegí una de dos opciones:
   - Pegá el contenido de `supabase/migrations/20261017000000_init.sql` en el *SQL Editor* y ejecutalo.
   - O corré `npm run db:migrate` desde tu máquina con `DATABASE_URL` apuntando a Supabase. Esta opción además registra las migraciones aplicadas.
3. **Primer administrador.** Con la misma `DATABASE_URL`, corré `npm run crear-admin -- <usuario> "<Nombre>" <clave>`.
4. **Vercel.** Importá el repositorio. Framework: Next.js, sin cambios de build. Definí estas variables de entorno:
   - `DATABASE_URL`: la cadena del pooler.
   - `AUTH_SECRET`: al menos 32 caracteres aleatorios, por ejemplo `openssl rand -base64 48`.
   - `APP_URL` (opcional): URL pública, por ejemplo `https://reportes.onnix.com.py`. Se usa para armar los enlaces de invitación; si no se define, se toma del dominio de la petición.
   - `APP_TZ` (opcional): por defecto `America/Asuncion`.
5. **Región.** Conviene que la región de las funciones de Vercel sea la misma que la de Supabase (por ejemplo, São Paulo `gru1` con `sa-east-1`).

Seguridad de la base: las tablas tienen RLS habilitado **sin políticas**. La app entra con el rol `postgres` por la cadena de conexión, mientras que la API REST pública de Supabase (anon key) no puede leer nada. Las vistas usan `security_invoker`.

## Exportación a Excel

Todas las tablas y gráficos de las pantallas de Implementados y En curso se pueden bajar a Excel, con los mismos filtros que se ven en pantalla:

- **Botón «Excel» en cada región**: descarga esa tabla o los datos de ese gráfico.
- **«Exportar todo a Excel»**, junto a «Exportar PDF»: un solo archivo con una hoja por región de la pantalla. En «Por área y tipo» incluye una hoja por cada agrupación.

Cada archivo empieza con una hoja **Filtros**: reporte, filtros aplicados, datos o fecha de corte, criterio de días hábiles, usuario y fecha de generación. En las hojas de datos:

- los números, importes, porcentajes y fechas tienen formato de Excel;
- la primera fila queda fija y tiene filtros;
- las listas que en pantalla muestran solo los 12 primeros se exportan completas.

Los archivos se generan en el servidor (`/api/excel`) con exceljs y requieren sesión. Las pantallas de Administración no se exportan.

## Campos vacíos en las planillas

Un campo vacío no es lo mismo que un cero, y el sistema los distingue donde importa:

- **Horas presupuestadas vacías** (en curso): el SGR no tiene presupuesto. No se calcula «horas usadas» ni cuenta como excedido.
- **Importes vacíos**: no suman. Un SGR sin importe no entra en la Cartera ni en la Proyección.
- **Fechas vacías:**
  - Sin entrega estimada no hay atraso («Sin fecha comprometida»).
  - Sin fecha de inicio ni entrega, el SGR es «no iniciado».
  - Sin fecha de estado no se calculan los días en el estado, y ese SGR no entra en medianas ni promedios.
  - Un implementado sin fecha de fin de fase usa la fecha de implementación para la Proyección.
- **Textos vacíos**: persona sin nombre → se muestra el usuario; sin líder → «Sin líder»; estado vacío o desconocido → «Otro estado»; desarrollador o tester vacío en implementados → «Sin asignar».
- **Horas trabajadas, horas pausadas y devoluciones vacías** se toman como cero, que es lo que significan en el sistema de origen.
- **Planilla de facturación:** una fila sin fecha de implementación se carga con advertencia y no aparece en los reportes por año. Una fila sin «Id Req» hace que se rechace la planilla.

## Diagnóstico

Abrí `https://<tu-app>/api/salud` (no requiere sesión). Devuelve un JSON que indica:

- si `DATABASE_URL` apunta al pooler de Supabase, con el usuario `postgres.<ref>` y sin la clave de ejemplo;
- si `AUTH_SECRET` es válido;
- si la base conecta, cuánto tarda, cuántos administradores hay y si están aplicadas las migraciones.

Si algo falla, el campo `base.motivo` explica la causa. No muestra secretos ni la cadena de conexión.

Si el ingreso no funciona, la pantalla de login también muestra el motivo y un código: `28P01` es una clave de base incorrecta y `CONNECT_TIMEOUT` es un host equivocado o inaccesible.

### Conexiones en Vercel

Vercel congela las funciones entre requests y, mientras tanto, el pooler de Supabase puede cerrar las conexiones inactivas. Un cliente persistente como postgres.js no se entera y, al reanudar, la consulta queda colgada hasta el límite de la función (error 504 `FUNCTION_INVOCATION_TIMEOUT`). `src/lib/db.ts` lo evita de dos maneras:

- mantiene viva la función (con `waitUntil`) hasta que las conexiones ociosas se cierran, a los 5 segundos;
- antes de la primera consulta de cada request, si la base estuvo inactiva, hace un `select 1` con 3 segundos de límite y, si no responde, recrea el cliente.

Además, cada pantalla tiene un límite de 60 segundos (`maxDuration`), así que ningún error puede dejar la página esperando 5 minutos.

Conviene que la región de las funciones de Vercel coincida con la de Supabase. Se configura en el proyecto de Vercel o con un `vercel.json` en la raíz, por ejemplo `{ "regions": ["gru1"] }` para Supabase en `sa-east-1` (São Paulo). `/api/salud` informa en qué región corrió la función.

## Feriados

En **Administración › Feriados** se mantiene la lista de días no laborables. La tabla guarda fechas concretas, así que cada año necesita las suyas:

- **Precargar un año**: carga los feriados de la Ley 7544/2025 en su fecha legal, que son los fijos, Semana Santa (calculada para ese año) y los móviles (1/3, 12/6, 20/6 y 29/9). No modifica los que ya existen ni vuelve a crear los que ya se trasladaron, así que se puede ejecutar más de una vez.
- **Trasladar un móvil**: cuando sale el decreto, en la fila del feriado se escribe el número de decreto y se elige «Al lunes anterior» o «Al lunes siguiente», que son los dos destinos que permite la ley. La fecha legal se reemplaza por la trasladada, que queda como «Trasladado» con la fecha que conmemora. Si fue un error, «Volver al …» la restaura.
- **Feriados extraordinarios** (hasta tres por año, por decreto): se agregan con el formulario.

Ya están cargados 2025 y 2026 con sus traslados y extraordinarios, y 2027 en sus fechas legales. Sin feriados cargados, un año cuenta como hábiles todos los días de lunes a viernes.

## Usuarios

- **Ingreso.** Con usuario y clave. La clave se guarda con bcrypt y la sesión es un JWT firmado en una cookie `httpOnly` que dura 8 horas. En cada página se vuelve a verificar contra la base que el usuario siga activo, así que desactivar a alguien corta su acceso de inmediato.
- **Bloqueo.** Después de 5 intentos fallidos, el usuario queda bloqueado 15 minutos.
- **Perfiles.**
  - *Administrador*: reportes, carga de planilla y usuarios.
  - *Consulta*: solo reportes.
- **Invitaciones.** El administrador genera un enlace de invitación con perfil y vencimiento de 1 a 30 días, y la persona elige su usuario y clave. Cada enlace sirve una sola vez, se puede revocar y en la base solo se guarda su hash.
- **Claves olvidadas.** El administrador genera una clave temporal, que se muestra una sola vez. Cada usuario puede cambiar su clave en *Mi cuenta*.
- **Acceso por sección**: cada usuario de consulta puede ver **Implementados**, **En curso** o ambas. Se elige al invitar y se cambia después desde Usuarios; siempre tiene que quedar al menos una. Los administradores ven todo. La restricción aplica al menú, a las páginas y a las exportaciones (Excel y CSV): una página de una sección sin permiso redirige a la primera sección habilitada, y la exportación responde 403. **Proyección de entregas** está en el menú de Implementados y depende de ese permiso, aunque use las planillas en curso.

## Carga de la planilla

- **Formato.** Acepta el CSV separado por punto y coma tal como lo exporta el sistema, en Windows-1252 o UTF-8, con números en formato paraguayo («1.800.000», «101,8») y fechas dd/mm/aaaa. Los encabezados se reconocen sin importar mayúsculas ni tildes. Si falta una columna obligatoria, la carga se rechaza y se indica cuál falta.
- **Reemplazo total.** La carga **reemplaza todos los SGR** en una sola transacción: si algo falla, los datos anteriores quedan intactos.
- **Historial.** Cada carga queda registrada con su archivo, usuario, cantidad de filas y advertencias.

## Reglas de negocio

Están en las vistas `v_requerimientos` y `v_fases` del archivo de migración, para que se puedan auditar con SQL.

- **Equipos DITA y DPJ.** «DESARROLLO IT ALIANZA - (DITA)» y «DESARROLLO FPJ - (DPJ)» solo cuentan **testing**, salvo que el SGR tenga horas presupuestadas de desarrollo. En ese caso también cuenta la fase de desarrollo.
- **Resto de equipos.** La fase de desarrollo existe si hay horas trabajadas o presupuestadas de desarrollo. La de testing existe si hay horas trabajadas o presupuestadas de testing. Se decide por horas y no por fechas, porque la planilla trae fechas de fin aun cuando la fase no existió.
- **Fases independientes.** Desarrollo y testing se miden por separado, cada uno con su fecha de inicio y fin, porque no son secuenciales.
- **Días hábiles.** Todos los plazos se cuentan en días hábiles: de lunes a viernes, sin los feriados de la tabla `feriados`, ambos extremos inclusive. Es el mismo criterio con el que el sistema de gestión calcula la entrega estimada desde la fecha de inicio.
- **Pausas.** Los plazos se informan de dos formas:
  - **Descontando pausas:** días hábiles menos horas pausadas ÷ 8, porque ocho horas pausadas equivalen a un día hábil. Mide el tiempo en que se trabajó sobre el SGR.
  - **Tiempo total (con pausas):** los días hábiles transcurridos, incluido el tiempo en pausa. Es lo que el cliente vio pasar.

  Cuanto más se separan las dos medidas, más tiempo estuvo detenido el SGR.
- **Tiempo de entrega.** Va desde el inicio de la primera fase que aplique hasta la fecha de implementación, descontando las «Horas Pausadas» totales del SGR.
- **Desarrollo y Testing como servicios.** Un SGR es un **desarrollo de Onnix** solo si tiene horas presupuestadas de desarrollo, en cualquier equipo. Sin presupuesto de desarrollo nunca cuenta como desarrollo entregado, aunque tenga horas o importe cargados; esas horas se informan aparte como «horas de desarrollo sin presupuesto». **Testing** es un servicio adicional que se presta sobre desarrollos de Onnix y sobre desarrollos internos del cliente. Cada SGR tiene un servicio: *Desarrollo con testing*, *Desarrollo sin testing*, *Solo testing (desarrollo del cliente)* o *Sin horas presupuestadas*.
- **Estados.** PRO es *Finalizado en producción*, PAP es *Pase a producción* (terminado, todavía no pasado a PRO) y DST es *Desestimado por el cliente*. **Los tres cuentan como entregados** en todo el sistema: cantidades, tiempos de entrega y proyección. Los desestimados siguen identificados (filtro de estado, marcas en las tablas e indicador propio). Su importe es el de la planilla, que ya refleja el descuento cuando se aplicó, porque no hay un porcentaje fijo. El descuento informado es presupuesto × tarifa (Gs. 240.000 por hora de desarrollo y Gs. 200.000 por hora de testing) menos el importe.
  - Un SGR cuenta como **entregado** si está en PRO o PAP.
  - Los desestimados conservan sus horas y su facturación, porque el trabajo se hizo, pero no cuentan como entregas ni para el tiempo de entrega. Se informan aparte.
- **Devoluciones.** Son SGR devueltos **al cliente** por falta de datos o consultas adicionales para continuar. Es espera ajena al equipo: no se usan como indicador de calidad del equipo, y su efecto en la fecha se descuenta a través de las horas pausadas. El reporte *Tiempos y devoluciones* avisa cuántos SGR tienen devoluciones sin horas pausadas registradas, porque en esos casos la espera no se puede descontar.
- **Año del reporte.** Un SGR pertenece al año de su **fecha de implementación**. En los reportes por fase, las entregas mensuales se agrupan por fecha de fin de la fase; «Previo» reúne las que terminaron antes de ese año.

## Definiciones de los indicadores

- **Índice de cumplimiento** = horas presupuestadas ÷ horas trabajadas, calculado solo sobre SGR con horas cargadas.
  - 1 o más: dentro del presupuesto (verde).
  - Entre 0,91 y 1: desvío de hasta 10 % (ámbar).
  - Menos de 0,91: desvío mayor a 10 % (rojo).
- **SGR sin horas cargadas.** Son los que tienen horas presupuestadas y cero trabajadas. Se muestran aparte para no inflar el índice.
- **Horas trabajadas no facturadas.** Es la suma del excedente sobre lo presupuestado en los SGR que lo superaron. La facturación de la planilla se calcula sobre horas presupuestadas: 240.000 Gs/h en desarrollo y 200.000 Gs/h en testing en la mayoría de los SGR.
- **Devueltos al cliente.** SGR con al menos una devolución al cliente.

## Reportes

- **Resumen:** SGR entregados por mes y acumulado del año; importes implementados por mes (desarrollo y testing, en millones de Gs., con acumulado del año), indicadores generales, comparación entre desarrollo y testing, y horas por mes.
- **Desarrollo y Testing:** productividad por persona (SGR, horas, desvío, índice, porcentaje en presupuesto, horas por SGR, SGR por mes activo, devoluciones, días netos, pausa), entregas mensuales, distribución por desvío y precisión de la estimación por SGR.
- **Tiempos y devoluciones:** duración por fase, tiempo de entrega por tramos (descontando pausas), impacto de las devoluciones y SGR con más pausa.
- **Por área y tipo:** desglose por tipo de requerimiento, departamento, equipo y solicitante.
- **Facturación:** importes por período, SGR sin fecha de facturación y horas no facturadas.
- **Requerimientos:** detalle buscable y ordenable, con exportación a CSV.

Todos se filtran por año, servicio, equipo (incluidos los grupos «Equipos de Onnix» y «Equipos DITA y DPJ»), tipo y estado. Cada filtro admite **varios valores**: dentro de un filtro se combinan con «o» y entre filtros con «y». Con varios años, los gráficos mensuales muestran cada mes de cada año y el acumulado se reinicia al empezar cada año.

Cada reporte tiene un botón **Exportar PDF**: abre el diálogo de impresión del navegador, donde se elige «Guardar como PDF». El PDF sale en A4 apaisado, en colores claros, con el título, los filtros aplicados, la fecha de generación y el archivo de datos usado; el nombre del archivo es el título del reporte.

## Requerimientos en curso

Se alimenta con dos planillas más, que se suben en **Cargar planillas** junto con la de facturación o por separado:

- `Seguimiento_desa.csv`: los SGR que hoy están en manos de desarrollo.
- `Seguimiento_testing.csv`: los SGR que hoy están en testing.

El tipo de cada archivo se reconoce por sus encabezados y cada planilla reemplaza solo sus propios datos. Al cargar se indica la **fecha de corte**, que es el «hoy» con el que se calculan los atrasos.

### Horas trabajadas del período

La planilla **«Resumen de horas»** (una fila por persona: Id Usuario, Equipo, Team Leader, Periodo, Horas Trabajadas, Días Hábiles, Potencial Horas, Diferencia) se sube en **Cargar planillas**, donde se reconoce sola y reemplaza la carga anterior. En el apartado En curso reemplaza a las «horas cargadas ayer» de las planillas de seguimiento:

- **Indicador «Horas cargadas en {mes}»** en Resumen en curso, Desarrollo en curso y Testing en curso: horas trabajadas del período contra las potenciales, con el porcentaje de carga y cuántas personas quedan por debajo. Respeta los filtros de fase, líder y persona.
- **Tablas por persona**: columnas «Horas del mes» y «Carga» (en rojo, si queda por debajo del potencial).
- **Tablero del equipo**: cada tarjeta muestra las horas del mes contra el potencial.
- **Asignación al equipo**: cada persona se ubica en desarrollo o testing según la planilla de seguimiento en la que figura; si no figura en ninguna, por el código de equipo («QA…» es testing).
- **Horas vacías**: se muestran como «sin carga» y cuentan como 0 contra el potencial.

### Búsqueda en las listas

Todas las listas de SGR tienen un buscador por SGR, asunto, persona y área, igual que el detalle de Requerimientos. Están en Tiempos y devoluciones, Proyección de entregas, Resumen en curso (los más atrasados y esperando al cliente), Desarrollo y Testing en curso (detalle de SGR) y Tablero del equipo, donde se ocultan las tarjetas y los equipos sin coincidencias. La búsqueda acepta varias palabras, sin importar mayúsculas ni tildes. Filtra lo que se ve en pantalla, así que el PDF sale con el filtro aplicado; el Excel sigue incluyendo todas las filas.

### Cómo se mide el atraso

Se mide en **días hábiles** posteriores a la **entrega estimada original** y la fecha de corte (o la fecha en que la fase se dio por finalizada), y se reparte en causas en este orden:

1. **Pausas anteriores**: horas pausadas ya registradas (pausas de la fase más otras pausas) ÷ 8, en días hábiles. El sistema de gestión las registra recién cuando el SGR cambia de estado.
2. **Pausa en curso**: si hoy el SGR está detenido, cuentan los días hábiles desde la fecha del estado hasta el corte de la planilla, atribuidos a su motivo:
   - espera del cliente: *Aguardando retorno FPJ*, *Pendiente de Pruebas UAT* o *Devuelto por Cambios en Requerimiento*;
   - devolución de testing: *Devuelto al Desarrollador…*;
   - pausa sin motivo: *Testing en Pausa*.

   Como todavía no tiene fecha de fin, la entrega corregida cuenta lo que faltaba del plan al empezar la pausa a partir del corte y se marca «o después». Si ya estaba vencido al pausarse, queda vencido. En la Proyección esos SGR llevan la marca «Pausa en curso».
3. **Devoluciones de testing**: en testing, si el SGR tuvo devoluciones al desarrollador, el resto del atraso se atribuye a ellas.
4. **Ejecución**: lo que queda. Se subdivide en *más horas que las presupuestadas* (subestimación o ineficiencia), *ritmo por debajo del plan* (menos horas que las presupuestadas pero la fecha vencida) y *no iniciado o en cola*.

Los SGR en análisis o presupuesto (incluido *Presupuesto Aprobado*) **no cuentan como vencidos**: son casos en que se vuelve a analizar el alcance y cambia el presupuesto. Se muestran como «En análisis de alcance».

**SGR no iniciados.** Un SGR sin fecha de inicio ni entrega estimada, que no haya terminado su fase, se considera **no iniciado**. Si le falta la fecha de inicio pero tiene entrega estimada, se trata como iniciado y la lectura lo marca como dato a revisar. Es el caso de los que están en análisis, en presupuesto, en cola o esperando al cliente para arrancar. Como no tienen plazo corriendo:

- no suman atraso ni pausa en curso;
- sus horas cargadas (análisis o presupuesto) no se comparan con el presupuesto ni cuentan como excedidas, sino que se informan aparte como «horas antes de iniciar»;
- si esperan al cliente, van en la etapa «Esperando al cliente, sin iniciar», separados de los que esperan con el SGR en curso;
- en la Proyección forman el bloque «No iniciados», distinto de «Sin fecha vigente».

Los estados se agrupan en etapas por palabras clave (análisis y presupuesto, en cola, en trabajo, esperando al cliente, devuelto al desarrollador, en pausa, fase finalizada), así que un estado nuevo con un nombre parecido se clasifica solo. La fila con «SIN ASIGNACION» se muestra como persona sin SGR asignado.

### Pantallas

- **Resumen en curso** (para el CTO): indicadores, lectura automática, atraso por causa y por fase, diagnóstico del atraso por ejecución, etapas del flujo, horas usadas contra plazo transcurrido, los SGR más atrasados y la lista de SGR esperando al cliente.
- **Desarrollo en curso** y **Testing en curso**: lo mismo por persona, y en testing el efecto de las devoluciones.
- **Tablero del equipo**: una tarjeta por persona con sus SGR ordenados por urgencia, para la reunión de equipo.

Se filtran por fase, líder, persona, tipo de servicio, etapa y situación, y se exportan a PDF como el resto.

### Devoluciones por desarrollador

La planilla de testing puede traer una columna **«Desarrollador»** (también se aceptan «Usuario desarrollador», «Desarrollador asignado» o «Asignado a desarrollo»). Con ella, las devoluciones de testing se atribuyen a quien desarrolló el SGR:

- **El desarrollador se reconoce** por su usuario o por su nombre en la planilla de desarrollo.
- **Desarrolladores del cliente**: si el SGR no tiene importe de desarrollo, el desarrollador se marca como «Del cliente», por ejemplo de DITA o DPJ. Si es de Onnix pero hoy no tiene SGR en desarrollo, se muestra igual con su nombre.
- **Desarrollo en curso** suma las columnas «Devoluciones recibidas» y «Atraso por devoluciones» (días que esos SGR estuvieron frenados en testing), y la región «Devoluciones de testing por desarrollador», con los de Onnix y los del cliente.
- **Testing en curso** muestra ese atraso como «Esperando corrección del desarrollador», para que no se lea como demora del tester, y agrega la columna Desarrollador al detalle.

Sin la columna, las de devoluciones se ocultan en Desarrollo en curso y la nota indica cómo habilitarlas.

### Proyección de entregas

**En curso › Proyección de entregas** muestra los montos presupuestados por mes: el mes en curso, los siguientes hasta diciembre y un acumulado del año siguiente. Se desglosa por equipo, desarrollo (DOCORE) y testing (QAON).

- **Un SGR, un mes.** Cada SGR entra completo en un solo mes, según la fecha que manda:
  - *desarrollo y testing*: fin de testing (desarrollo y testing van a ese mes);
  - *solo desarrollo*: fin de desarrollo;
  - *solo testing de un desarrollo del cliente*: fin de testing.
- **Importes de cada planilla.** Las dos planillas en curso traen el importe de desarrollo y el de testing de cada SGR:
  - **Planilla de desarrollo:** se toma solo «Importe Fact Desa». El importe de testing de esos SGR no se cuenta todavía; entra cuando el SGR pasa a la planilla de testing.
  - **Planilla de testing:** se toman los dos. «Importe Fact Test» va a la fila Testing y «Importe Fact Desa» a la fila Desarrollo, ambos en el mes de fin de testing.
  - **Implementados del mes** (planilla de facturación): aportan los dos importes.
- **Fecha usada.** Es la entrega corregida por pausas, en días hábiles.
- **Fechas estimadas.** Si un SGR sigue en desarrollo pero necesita testing, el fin de testing se estima: entrega de desarrollo + importe de testing ÷ Gs. 200.000 por hora ÷ 8 horas por día hábil. Se marca como «Estimada».
- **Ya entregado en el mes en curso.** Es **solo lo implementado** en el mes según la planilla de facturación, por fecha de implementación y con los importes de desarrollo y testing tal como vienen en esa planilla (desestimados incluidos). Los SGR en «Testing Finalizado» o «Desarrollo Finalizado» todavía no están entregados: dependen del pase a producción. Quedan **por entregar en el mes en curso**, con la marca «Pendiente de pase a producción», hasta que aparezcan implementados. Si la fecha de corte del mes ya pasó, se corren al mes siguiente. Si un SGR figura en la planilla de facturación y también en las de seguimiento, manda la de facturación.
- **Fecha de corte del mes.** Arriba de la pantalla se elige hasta qué fecha se considera entregable dentro de un mes. Lo estimado para después de esa fecha, dentro del mismo mes, pasa al mes siguiente; si es diciembre, pasa al año siguiente. Por ejemplo, con corte al 28/10/2026, un SGR estimado para el 29/10 pasa a noviembre. Por defecto es el último día del mes en curso, así que no cambia nada. La fecha queda en la URL (`?hasta=AAAA-MM-DD`), se aplica también al PDF y al Excel, y los SGR que cambian de mes llevan la marca «Pasa al mes siguiente». Lo ya entregado no se mueve. Si la fecha de corte ya pasó (hoy es posterior), el mes queda **cerrado**: solo cuenta lo entregado y todo lo que quedaba por entregar en ese mes pasa al siguiente, con la marca «Pasa al mes siguiente: mes cerrado».
- **Conciliación con las planillas.** Un panel, también exportable a Excel, muestra lo que se toma de cada planilla, cuya suma es la «Cartera en curso» del Resumen en curso. Le suma los implementados del mes según la planilla de facturación y llega al total de la proyección. Debajo muestra cómo se reparte: entregado en el mes, por entregar hasta diciembre, año siguiente, vencidos, no iniciados, sin fecha vigente y entregados en meses anteriores todavía sin implementar. Al final informa lo que todavía **no** se toma: el importe de testing de los SGR que siguen en la planilla de desarrollo.
- **Montos que no entran en ningún mes.** Se muestran aparte los **vencidos sin entregar** (fecha pasada y todavía en curso) y los **sin fecha vigente** (sin estimación o en análisis de alcance).

## Estructura

```
supabase/migrations/   esquema, RLS y vistas con las reglas de negocio
scripts/               migración y alta del primer administrador
src/middleware.ts      protección de rutas
src/lib/planilla.ts    lectura y validación del CSV
src/lib/importar.ts    reemplazo transaccional de datos
src/lib/reportes.ts    consultas de los reportes
src/lib/lectura.ts     textos de lectura automática
src/components/        gráficos SVG, filtros y tablas
src/app/(app)/         páginas de reportes y administración
src/app/login, invitacion/[token]   acceso
```
