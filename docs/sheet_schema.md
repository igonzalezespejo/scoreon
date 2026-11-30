# Google Sheets Schema

Este documento detalla la estructura exacta de la base de datos en Google Sheets.
Para que `Code.gs` funcione sin ambigüedad, los nombres de las pestañas y las columnas (primera fila) deben coincidir exactamente con los descritos aquí.

## Reglas Generales
1. **Formato Estricto:** La estructura de cada hoja (nombres de pestaña y encabezados en la fila 1) debe coincidir letra a letra, incluyendo mayúsculas.
2. **Importante sobre los IDs y Fechas ISO:** Estas columnas deben tener formato texto plano:
   - `Config.value` cuando `key = active_month_id`
   - `Months.month_id`
   - `Matches.month_id`
   - `Ranking_Monthly.month_id`
   - `Results.match_id`
   - `Predictions_Current.match_id`
   - `Participants.user_id`
   - `Months.open_at`, `Months.lock_at`
   - `Matches.kickoff_at`, `Matches.lock_at`

   Si Google Sheets convierte `2026-08` en fecha (provocando que el sistema muestre fechas ISO como "2026-07-31T22:00:00.000Z"), debes escribirlo obligatoriamente con una comilla simple delante: `'2026-08`. Lo mismo aplica a cualquier fecha/hora: si al escribirla Sheets la convierte en una celda de tipo Fecha (se alinea a la derecha y cambia de aspecto), bórrala y vuelve a escribirla con una comilla simple delante para forzar texto plano.
3. **No Mover Columnas:** El backend lee por nombre de cabecera en la fila 1, el orden de las columnas no importa siempre y cuando los nombres sean exactos.
4. **Fechas ISO 8601 en UTC:** Todas las fechas se escriben en formato ISO con sufijo `Z` (ej. `2026-09-14T20:00:00Z`), que representa siempre **UTC**, no la hora española. La web ya se encarga de mostrarle a cada usuario la hora convertida a horario de España (`Europe/Madrid`) — el admin solo tiene que convertir la hora española a UTC al escribir una fecha nueva:
   - **Horario de verano en España (CEST, aprox. finales de marzo a finales de octubre):** resta 2 horas. Ej. partido a las 21:00 hora española en agosto → escribir `...T19:00:00Z`.
   - **Horario de invierno en España (CET, aprox. finales de octubre a finales de marzo):** resta 1 hora. Ej. partido a las 21:00 hora española en diciembre → escribir `...T20:00:00Z`.

## Leyenda
- **Obligatorio:** Si la columna debe tener un valor válido para que el sistema no falle.
- **Admin Manual:** Si el administrador edita manualmente esta columna.
- **Apps Script:** Si el script escribe automáticamente en esta columna.

---

## Config
Configuraciones globales del sistema.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `key` | Sí | Sí | No | Clave de la configuración (ej. `active_month_id`) |
| `value` | Sí | Sí | No | Valor de la configuración |
| `description` | No | Sí | No | Descripción para el administrador |

**Ejemplo de fila:**
| key | value | description |
|---|---|---|
| active_month_id | 2026-09 | Mes activo actual |

---

## Participants
Lista de usuarios permitidos para apostar.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `user_id` | Sí | Sí | Sí | ID único del usuario (sin espacios). Formato texto. |
| `display_name` | Sí | Sí | Sí | Nombre a mostrar en la interfaz |
| `email` | Sí | Sí | Sí | Email del usuario. Formato texto. |
| `pin` | Sí | Sí | Sí | PIN de acceso numérico (si `pin_enabled=true`). Formato texto. |
| `active` | Sí | Sí | Sí | `true` o `false` para permitir acceso |
| `created_at` | No | Sí | Sí | Fecha de creación del usuario |
| `notes` | No | Sí | Sí | Notas internas del admin |

> [!IMPORTANT]
> **Formato de Texto**: Las columnas `user_id`, `email` y `pin` deben estar configuradas SIEMPRE como **Texto Plano** (`@`) en Google Sheets. Esto es crítico para preservar los ceros iniciales del PIN (ej. `0838`) y evitar que Sheets lo convierta al número `838`. Si editas manualmente un PIN con ceros iniciales, puedes escribir un apóstrofe al inicio (`'0838`) si la columna no está formateada.

**Ejemplo de fila:**
| user_id | display_name | email | pin | active | created_at | notes |
|---|---|---|---|---|---|---|
| juan | Juan Pérez | juan@email.com | 0838 | true | 2026-07-09T10:00:00Z | - |

---

## Months
Definición de los meses de competición.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `month_id` | Sí | Sí | No | ID del mes (ej. `2026-09`) |
| `title` | Sí | Sí | No | Título visible (ej. `Septiembre 2026`) |
| `status` | Sí | Sí | No | `open`, `locked`, `scored`, `archived` |
| `open_at` | No | Sí | No | Fecha de apertura (informativa). Texto plano, ISO 8601 UTC — ver Reglas Generales #2 y #4 |
| `lock_at` | Sí | Sí | No | Fecha de cierre estricto. Texto plano, ISO 8601 UTC (no la hora española directamente) — ver Reglas Generales #2 y #4 |
| `scored_at` | No | Sí | No | Fecha de última puntuación |
| `archived_at` | No | Sí | No | Fecha de archivado |
| `notes` | No | Sí | No | Notas internas |
| `bet_mode` | No | Sí | No | Vacío = apuesta partido a partido (sistema de siempre). `blind` = desbloqueo semanal con tiempo límite (ver "Desbloqueo semanal" al final). |
| `test_mode` | No | Sí | No | Solo en meses `blind`. `true` = modo prueba: el mes se ve cerrado para todos y solo los admins (`Participants.is_admin`) pueden desbloquear; lo que envían no cuenta. Vacío = normal. |

**Ejemplo de fila:**
| month_id | title | status | open_at | lock_at | scored_at | archived_at | notes |
|---|---|---|---|---|---|---|---|
| 2026-09 | Septiembre 2026 | open | 2026-09-01T00:00:00Z | 2026-09-30T23:59:59Z | - | - | - |

---

## Matches
Partidos de cada mes.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `match_id` | Sí | Sí | No | ID único global del partido por temporada (ej. `2026-08-m001`) |
| `month_id` | Sí | Sí | No | ID del mes al que pertenece |
| `competition` | Sí | Sí | No | Competición (ej. `LaLiga`) |
| `home_team` | Sí | Sí | No | Equipo local |
| `away_team` | Sí | Sí | No | Equipo visitante |
| `kickoff_at` | No | Sí | No | Hora de inicio. Texto plano, ISO 8601 UTC (no la hora española directamente) — ver Reglas Generales #2 y #4 |
| `lock_at` | No | Sí | No | Cierre específico de este partido (si se deja vacío, se usa `kickoff_at`). Texto plano, ISO 8601 UTC |
| `status` | Sí | Sí | No | `scheduled`, `locked`, `played`, `cancelled` |
| `display_order` | No | Sí | No | Orden numérico para la vista |
| `week_no` | No (Sí en meses `blind`) | Sí | No | Semana del mes a la que pertenece (1, 2, 3 o 4). En meses con `bet_mode = blind` es el bloque que se desbloquea junto. |
| `notes` | No | Sí | No | Notas |

**Ejemplo de fila:**
| match_id | month_id | competition | home_team | away_team | kickoff_at | lock_at | status | display_order | notes |
|---|---|---|---|---|---|---|---|---|---|
| m001 | 2026-09 | LaLiga | Real Madrid | Barcelona | 2026-09-15T21:00:00Z | - | scheduled | 1 | - |

---

## Predictions_Current
Apuestas actuales (sobreescritas en cada envío válido).

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `month_id` | Sí | Sí | Sí | ID del mes |
| `user_id` | Sí | Sí | Sí | ID del usuario |
| `match_id` | Sí | Sí | Sí | ID del partido (global) |
| `home_goals` | Sí | Sí | Sí | Goles locales apostados |
| `away_goals` | Sí | Sí | Sí | Goles visitantes apostados |
| `submitted_at` | Sí | Sí | Sí | Fecha de la última apuesta |

*Nota:* `Code.gs` depende exactamente de estos nombres de columna: `month_id`, `user_id`, `match_id`, `home_goals`, `away_goals`, `submitted_at`. Todo en la primera fila.

**Ejemplo de fila:**
| month_id | user_id | match_id | home_goals | away_goals | submitted_at |
|---|---|---|---|---|---|
| 2026-09 | juan | 2026-09-m001 | 2 | 1 | 2026-09-02T10:00:00Z |

---

## Predictions_Log
Registro inmutable (append-only) de todo lo que Apps Script hace.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `timestamp` | Sí | No | Sí | Fecha del registro (server time) |
| `user_id` | Sí | No | Sí | Usuario que ejecutó la acción |
| `action` | Sí | No | Sí | Acción ejecutada (ej. `SAVE_PREDICTION`) |
| `details` | Sí | No | Sí | Detalles o resumen de la acción |

*Nota:* `Code.gs` inserta siempre 4 columnas: `[serverTime, userId, action, details]`. La pestaña en Sheets debe llamarse `Predictions_Log` y tener estos 4 encabezados en la fila 1.

**Ejemplo de fila:**
| timestamp | user_id | action | details |
|---|---|---|---|
| 2026-09-02T10:00:00Z | juan | SAVE_PREDICTION | Guardadas 2 predicciones. |

---

## Results
Resultados reales de los partidos para la puntuación.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `month_id` | Sí | Sí | No | ID del mes |
| `match_id` | Sí | Sí | No | ID del partido |
| `home_goals` | Sí | Sí | No | Goles locales reales |
| `away_goals` | Sí | Sí | No | Goles visitantes reales |
| `status` | Sí | Sí | No | `pending`, `final`, `cancelled` |
| `updated_at` | No | Sí | No | Fecha de actualización |
| `updated_by` | No | Sí | No | Admin que actualizó |
| `notes` | No | Sí | No | Notas adicionales |

**Ejemplo de fila:**
| month_id | match_id | home_goals | away_goals | status | updated_at | updated_by | notes |
|---|---|---|---|---|---|---|---|
| 2026-09 | 2026-09-m001 | 2 | 2 | final | 2026-09-15T23:00:00Z | admin | - |

---

## Scoring_Rules
Reglas de puntuación (utilizadas por el backend para calcular el ranking dinámicamente).

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `rule_id` | Sí | Sí | No | ID de la regla |
| `description` | Sí | Sí | No | Descripción |
| `points` | Sí | Sí | No | Puntos a otorgar |
| `active` | Sí | Sí | No | `true` o `false` |

**Ejemplo de fila:**
| rule_id | description | points | active |
|---|---|---|---|
| exact_draw | Resultado exacto con empate | 20 | true |

---

## Ranking_Monthly
Clasificación de cada mes (calculada automáticamente por el backend de Apps Script y persistida en esta pestaña). Es la fuente de verdad visual y auditable que lee el frontend.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `month_id` | Sí | Sí | No | Mes |
| `user_id` | Sí | Sí | No | Usuario |
| `display_name` | Sí | Sí | No | Nombre a mostrar |
| `points` | Sí | Sí | No | Puntos totales del mes |
| `s1_points` | No | Sí | No | Puntos en la semana 1 |
| `s2_points` | No | Sí | No | Puntos en la semana 2 |
| `s3_points` | No | Sí | No | Puntos en la semana 3 |
| `s4_points` | No | Sí | No | Puntos en la semana 4 |
| `exact_scores` | No | Sí | No | Resultados exactos acertados |
| `correct_signs` | No | Sí | No | Signos acertados |
| `failed` | No | Sí | No | Fallos |
| `played_matches` | No | Sí | No | Partidos jugados |
| `position` | Sí | Sí | No | Posición en el mes |
| `updated_at` | No | Sí | No | Fecha de cálculo |

**Ejemplo de fila:**
| month_id | user_id | display_name | points | s1_points | s2_points | s3_points | s4_points | exact_scores | correct_signs | failed | played_matches | position | updated_at |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-09 | juan | Juan | 25 | 10 | 15 | 0 | 0 | 1 | 1 | 0 | 2 | 1 | 2026-09-15T23:05:00Z |

---

## Ranking_Global
Clasificación acumulada de todos los meses (calculada automáticamente por el backend de Apps Script y persistida en esta pestaña). Es la fuente de verdad visual y auditable que lee el frontend.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `user_id` | Sí | Sí | No | Usuario |
| `display_name` | Sí | Sí | No | Nombre |
| `total_points` | Sí | Sí | No | Puntos totales |
| `months_played` | No | Sí | No | Meses jugados |
| `monthly_wins` | No | Sí | No | Meses ganados |
| `exact_scores` | No | Sí | No | Plenos totales |
| `correct_signs` | No | Sí | No | Signos totales |
| `position` | Sí | Sí | No | Posición global |
| `updated_at` | No | Sí | No | Fecha de cálculo |

**Ejemplo de fila:**
| user_id | display_name | total_points | months_played | monthly_wins | exact_scores | correct_signs | position | updated_at |
|---|---|---|---|---|---|---|---|---|
| juan | Juan | 120 | 5 | 1 | 4 | 8 | 1 | 2026-09-15T23:05:00Z |

---

## Admin_Actions
Registro manual o automático de acciones de administración.

| Columna | Obligatorio | Admin Manual | Apps Script | Descripción |
|---|---|---|---|---|
| `timestamp` | Sí | Sí | No | Fecha |
| `admin_action` | Sí | Sí | No | Acción ejecutada |
| `month_id` | No | Sí | No | Mes |
| `user_id` | No | Sí | No | Administrador |
| `details_json` | No | Sí | No | Detalles adicionales |

**Ejemplo de fila:**
| timestamp | admin_action | month_id | user_id | details_json |
|---|---|---|---|---|
| 2026-09-01T00:00:00Z | open_month | 2026-09 | admin | {"status": "open"} |

---

## Desbloqueo semanal (meses con `bet_mode = blind`)

Detalle de las reglas en [desbloqueo_semanal_plan.md](desbloqueo_semanal_plan.md). Los meses sin `bet_mode` no se ven afectados.

**Qué tiene que rellenar el admin en un mes `blind`:**
- `Months.bet_mode` = `blind`.
- En cada partido: `week_no` (1-4) y `kickoff_at`. Cada partido cierra `blind_lock_offset_minutes` antes de su `kickoff_at`; en estos meses la columna `lock_at` solo se usa si un partido no tiene `kickoff_at`.
- `match_id` no debe contener nombres de equipos (ej. `2026-12-m001`): es lo único del partido que se publica en claro antes de su cierre.

### Config (claves opcionales)
| key | Por defecto | Descripción |
|---|---|---|
| `blind_seconds_per_match` | 10 | Segundos por partido en el popup |
| `blind_lock_offset_minutes` | 60 | Minutos antes del `kickoff_at` en que cierra cada partido |
| `blind_submit_margin_seconds` | 180 | Margen que se da al envío final por la lentitud de Apps Script |

### Week_Unlocks
La crea Apps Script sola la primera vez que alguien desbloquea un bloque. Una fila por usuario, mes y bloque. Todo en texto plano.

| Columna | Descripción |
|---|---|
| `month_id`, `user_id`, `week_no` | Clave |
| `started_at` | Hora (servidor) del PRIMER aviso de inicio |
| `start_count` | Número de veces que se abrió el bloque |
| `submitted_at` | Hora de recepción del envío final (o del rechazo) |
| `status` | `started`, `submitted`, `rejected` |
| `flag` | Avisos para el admin, separados por comas: `ENVIO_TARDE` (rechazado), `SIN_INICIO` (aceptado), `INICIO_REPETIDO` (aceptado) |
| `flag_details` | Segundos transcurridos y permitidos, tiempo que midió el navegador, etc. |

No la edites a mano salvo para corregir un caso concreto (p. ej. borrar la fila de alguien para dejarle repetir un bloque).

### Modo prueba (`Months.test_mode = true`)
Para subir el sistema y probarlo antes de abrir el mes a todos:

1. Fila del mes: `bet_mode = blind`, `test_mode = true`, `status = locked`.
2. Los participantes ven el mes cerrado ("Este mes todavía no está disponible", semanas en "Próximamente"). Los partidos siguen codificados en la copia pública.
3. Los admins ven el aviso "Modo prueba" y pueden desbloquear y enviar. Esos envíos van a la hoja `Week_Unlocks_Test` (mismas columnas que `Week_Unlocks`) y **no** se escriben en `Predictions_Current`: no cuentan para ranking ni estado.
4. Admin → mes → "Borrar pruebas de este mes" vacía `Week_Unlocks_Test` para ese mes (y lo guardado en ese navegador) para volver a probar.
5. Para abrirlo a todos: vaciar `test_mode` y pulsar "Abrir Porra" (o poner `status = open`). Conviene pulsar antes "Borrar pruebas".
