# Desbloqueo semanal con tiempo límite

Objetivo: que nadie pueda ver los partidos con días de antelación y prepararlos
con calma (o con una IA). Cada bloque semanal se apuesta de una vez, en un popup
con pocos segundos por partido.

Maqueta: [design_desbloqueo_semanal.html](design_desbloqueo_semanal.html).

## Reglas acordadas

1. **Bloques**: los partidos de un mes se agrupan por `Matches.week_no` (1-4).
   El número de partidos por bloque es libre.
2. **Apertura**: las 4 semanas se pueden desbloquear desde que el mes está abierto.
3. **Cierre por partido**: cada partido cierra **1 h antes de su `kickoff_at`**
   (configurable). Un bloque se puede abrir mientras le quede algún partido
   abierto; el popup muestra solo esos, ordenados por hora de inicio.
4. **Una sola vez por bloque**: tras enviar, el bloque no se puede volver a abrir
   ni modificar.
5. **Tiempo**: `blind_seconds_per_match` segundos por partido (10 por defecto,
   hoja Config). Al llegar a 0 pasa al siguiente; sin vuelta atrás. Se puede
   adelantar con "Siguiente" si ya están los dos números.
6. **Sin marcar = sin apuesta**: si al llegar a 0 falta algún número, ese partido
   queda sin apuesta. Se avisa en la pantalla previa.
7. **Después de apostar**: la tarjeta del bloque muestra todos sus partidos; los
   no apostados (cerrados antes de entrar o sin marcar) con `– –`.
8. **Meses anteriores**: sin cambios. El modo nuevo se activa por mes
   (columna nueva en Months, p. ej. `bet_mode = blind`).

## Modo prueba (solo admins)

Con `Months.test_mode = true` el mes se ve cerrado para todos y solo los admins
pueden desbloquearlo. Sus envíos van a `Week_Unlocks_Test`, no se guardan como
apuestas y se borran desde el panel de admin ("Borrar pruebas"). Para abrirlo:
vaciar `test_mode` y "Abrir Porra". Detalle en `sheet_schema.md`.

## Sin esperas al servidor

- Los partidos llegan con la carga normal de la web (copia pública, gviz), como
  ahora. Los que aún no han cerrado van **codificados**, partido a partido;
  cuando un partido cierra, la copia pública lo publica en claro.
- El popup funciona entero en local. Si se recarga a mitad, continúa por donde
  iba y los partidos cuyo tiempo ya pasó se pierden.
- Al pulsar "Empezar" se envía un **aviso de inicio** a Apps Script sin esperar
  respuesta (la pantalla no se bloquea).
- Al terminar se hace **un único envío** con las apuestas del bloque (el mismo
  camino que el "Guardar apuesta" actual, con reintentos).

Límite asumido: la codificación frena al usuario normal, no a alguien con
conocimientos técnicos. Lo que de verdad se controla está en el servidor.

## Validación en el servidor

El servidor guarda la hora del **primer** aviso de inicio de cada usuario y
bloque; los avisos posteriores no la cambian (solo cuentan intentos).

Al recibir el envío final:

| Situación | Resultado | Marca para el admin |
|---|---|---|
| Bloque ya enviado antes | Rechazado | — |
| Partido que ya estaba cerrado a la hora de inicio | Ese partido se descarta | — |
| Llega a tiempo: inicio + partidos × segundos + margen (≈3 min, configurable) | Aceptado | — |
| Llega más tarde de eso | **Rechazado** (bloque sin apuesta) | `ENVIO_TARDE` |
| No hay aviso de inicio registrado | Aceptado (dentro de los cierres por partido normales) | `SIN_INICIO` |
| Hubo más de un aviso de inicio | Aceptado si llega a tiempo | `INICIO_REPETIDO` |

Un partido cuenta si cerraba **después** de la hora de inicio, aunque el envío
llegue unos segundos después de su cierre (ej.: empieza a 1:00:50 del cierre y
envía a 0:59:40 → válido).

## Datos

Hoja nueva `Week_Unlocks`, una fila por usuario, mes y bloque:

| Columna | Descripción |
|---|---|
| `month_id`, `user_id`, `week_no` | Clave |
| `started_at` | Hora del primer aviso de inicio (servidor) |
| `start_count` | Número de avisos de inicio recibidos |
| `submitted_at` | Hora de recepción del envío final |
| `status` | `started`, `submitted`, `rejected` |
| `flag` | `ENVIO_TARDE`, `SIN_INICIO`, `INICIO_REPETIDO` o vacío |
| `flag_details` | Segundos transcurridos, segundos permitidos, etc. |

Config nueva: `blind_seconds_per_match` (10), `blind_lock_offset_minutes` (60),
`blind_submit_margin_seconds` (180).

## Panel de admin

Sección nueva "Avisos" en el panel de admin: lista de filas de `Week_Unlocks`
con marca, filtrable por mes. Para cada una: usuario, bloque, tipo de aviso,
hora de inicio, hora de envío, tiempo transcurrido frente al permitido, número
de intentos y si se aceptó o rechazó.

## Cambios por archivo

- `apps-script/Publico.gs`: codificar partidos no cerrados; publicar cierre por
  partido y por bloque.
- `apps-script/Code.gs`: acción de aviso de inicio; validación del envío por
  bloque; hoja `Week_Unlocks`; lectura de avisos para el admin.
- `src/views/bettingView.js` + `styles/main.css`: tarjetas de semana y popup.
- `src/views/adminView.js`: sección de avisos.
- `docs/sheet_schema.md`: hoja y claves nuevas.
