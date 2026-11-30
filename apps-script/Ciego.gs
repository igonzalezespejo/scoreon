/**
 * Apuesta "a ciegas" por bloques semanales (desbloqueo semanal).
 *
 * Solo afecta a los meses con `bet_mode = blind` en la hoja Months. El resto
 * de meses (agosto-noviembre 2026) siguen con el sistema de siempre, partido a
 * partido, sin ningún cambio: cada función de aquí comprueba primero que el
 * mes es "blind" y, si no lo es, no toca nada.
 *
 * Reglas (ver docs/desbloqueo_semanal_plan.md):
 *   - Cada partido cierra `blind_lock_offset_minutes` (60) antes de su
 *     kickoff_at. Hasta entonces su equipo, competición y descripción van
 *     codificados en todo lo que es público (copia pública y /exec).
 *   - Cada bloque (week_no) se envía UNA vez. Al pulsar "Empezar" la web manda
 *     un aviso de inicio (startBlindWeek) sin esperar respuesta; el envío final
 *     (saveBlindWeek) se valida contra la hora del PRIMER aviso.
 *   - Envío más tarde que inicio + partidos x segundos + margen: se rechaza y
 *     se marca ENVIO_TARDE. Sin aviso de inicio: se acepta y se marca
 *     SIN_INICIO. Más de un aviso: se marca INICIO_REPETIDO.
 *
 * La codificación NO es cifrado: la clave está en la web. Sirve para que el
 * usuario normal no vea los partidos antes de tiempo; lo que de verdad manda
 * es la validación de tiempos de este archivo.
 */

// Debe coincidir con BLIND_SEAL_SECRET en src/utils/blind.js.
const BLIND_SEAL_SECRET = 'scoreon-sobre-v1';
const BLIND_SEALED_FIELDS = ['competition', 'home_team', 'away_team', 'description', 'notes'];
const BLIND_SHEET_NAME = 'Week_Unlocks';
// Modo prueba (Months.test_mode = true): solo los admins pueden desbloquear y
// enviar, aunque el mes esté cerrado para todos. Sus envíos van a esta hoja
// aparte y NO se escriben en Predictions_Current, así que no cuentan para
// nada y se pueden borrar desde el panel de admin.
const BLIND_TEST_SHEET_NAME = 'Week_Unlocks_Test';
const BLIND_HEADERS = ['month_id', 'user_id', 'week_no', 'started_at', 'start_count', 'submitted_at', 'status', 'flag', 'flag_details'];

const BLIND_DEFAULTS = {
  seconds_per_match: 10,
  lock_offset_minutes: 60,
  submit_margin_seconds: 180
};

// ==========================================
// CONTEXTO Y REGLAS
// ==========================================

// Months y Config se leen una vez por ejecución: computeMonthDetail se llama
// en bucle (un mes cada vez) y no debe releer la hoja en cada vuelta.
let blindContextMemo_ = null;

function getBlindContext_() {
  if (blindContextMemo_) return blindContextMemo_;
  const config = getConfigMap();
  const months = {};
  getSheetData("Months").forEach(m => { months[normalizeMonthId(m.month_id)] = m; });
  blindContextMemo_ = { settings: blindSettings_(config), months: months };
  return blindContextMemo_;
}

function isBlindMonth_(month) {
  return !!month && String(month.bet_mode || '').toLowerCase().trim() === 'blind';
}

function isBlindTestMonth_(month) {
  const v = month ? month.test_mode : '';
  return v === true || String(v || '').toLowerCase().trim() === 'true';
}

function isBlindMonthId_(monthId) {
  return isBlindMonth_(getBlindContext_().months[normalizeMonthId(monthId)]);
}

function blindNumber_(value, fallback) {
  const n = Number(value);
  return (value === '' || value === null || value === undefined || isNaN(n) || n < 0) ? fallback : n;
}

function blindSettings_(config) {
  return {
    seconds_per_match: blindNumber_(config.blind_seconds_per_match, BLIND_DEFAULTS.seconds_per_match),
    lock_offset_minutes: blindNumber_(config.blind_lock_offset_minutes, BLIND_DEFAULTS.lock_offset_minutes),
    submit_margin_seconds: blindNumber_(config.blind_submit_margin_seconds, BLIND_DEFAULTS.submit_margin_seconds)
  };
}

// Cierre de un partido en modo ciego: kickoff_at menos el margen. Si no hay
// kickoff_at, se usa lock_at tal cual. Sin ninguna de las dos: null (el
// partido no se puede apostar ni se revela hasta que el mes se puntúe).
function blindLockTime_(match, settings) {
  if (match.kickoff_at) {
    const k = new Date(match.kickoff_at);
    if (!isNaN(k.getTime())) return new Date(k.getTime() - settings.lock_offset_minutes * 60000);
  }
  if (match.lock_at) {
    const l = new Date(match.lock_at);
    if (!isNaN(l.getTime())) return l;
  }
  return null;
}

function blindWeekNo_(match) {
  const n = parseInt(match.week_no, 10);
  return isNaN(n) ? null : n;
}

// ==========================================
// CODIFICACIÓN DE PARTIDOS PARA LO PÚBLICO
// ==========================================

function sealBlindText_(text, matchId) {
  const data = Utilities.newBlob(text).getBytes();
  const key = Utilities.newBlob(BLIND_SEAL_SECRET + '|' + normalizeId(matchId)).getBytes();
  const out = data.map((b, i) => {
    const x = (b ^ key[i % key.length]) & 0xff;
    return x > 127 ? x - 256 : x;
  });
  return Utilities.base64Encode(out);
}

// Devuelve una COPIA de los partidos lista para publicar. En meses que no son
// "blind" devuelve el mismo array sin tocar. En meses "blind", cada partido
// lleva `blind_lock_at` y, si todavía no ha cerrado, sus textos van en
// `sealed` y los campos visibles vacíos.
function sealBlindMatchesForPublic_(matches, monthId) {
  const ctx = getBlindContext_();
  const month = ctx.months[normalizeMonthId(monthId)];
  if (!isBlindMonth_(month)) return matches;

  const monthStatus = String(month.status || '').toLowerCase().trim();
  const monthFinished = monthStatus === 'scored' || monthStatus === 'archived';
  const now = new Date();

  return matches.map(m => {
    const lock = blindLockTime_(m, ctx.settings);
    const copy = Object.assign({}, m);
    copy.blind_lock_at = lock ? lock.toISOString() : '';
    const revealed = monthFinished || (lock && now >= lock);
    if (revealed) return copy;

    const hidden = {};
    BLIND_SEALED_FIELDS.forEach(f => {
      hidden[f] = m[f] === undefined || m[f] === null ? '' : String(m[f]);
      copy[f] = '';
    });
    copy.sealed = sealBlindText_(JSON.stringify(hidden), m.match_id);
    return copy;
  });
}

// ==========================================
// HOJA Week_Unlocks
// ==========================================

function getBlindSheet_(testMode) {
  const ss = getSpreadsheet();
  const name = testMode ? BLIND_TEST_SHEET_NAME : BLIND_SHEET_NAME;
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    // Todo como texto: si no, Sheets convierte las fechas ISO en fechas
    // nativas y los ids de mes ("2026-12") en fechas.
    sheet.getRange(1, 1, sheet.getMaxRows(), BLIND_HEADERS.length).setNumberFormat('@');
    sheet.getRange(1, 1, 1, BLIND_HEADERS.length).setValues([BLIND_HEADERS]);
  }
  return sheet;
}

function blindDate_(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// Lee la fila de un usuario/mes/semana. Devuelve { rowIndex (1-based), row }
// o null. `values` es getDataRange().getValues() de Week_Unlocks.
function findBlindRow_(values, monthId, userId, weekNo) {
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (normalizeMonthId(r[0]) === monthId && normalizeId(r[1]) === userId && parseInt(r[2], 10) === weekNo) {
      return {
        rowIndex: i + 1,
        row: {
          started_at: blindDate_(r[3]),
          start_count: parseInt(r[4], 10) || 0,
          submitted_at: blindDate_(r[5]),
          status: String(r[6] || '').trim(),
          flag: String(r[7] || '').trim(),
          flag_details: String(r[8] || '')
        }
      };
    }
  }
  return null;
}

function writeBlindRow_(sheet, rowIndex, monthId, userId, weekNo, row) {
  const values = [[
    monthId, userId, String(weekNo),
    row.started_at ? row.started_at.toISOString() : '',
    String(row.start_count || 0),
    row.submitted_at ? row.submitted_at.toISOString() : '',
    row.status || '', row.flag || '', row.flag_details || ''
  ]];
  if (rowIndex) {
    sheet.getRange(rowIndex, 1, 1, BLIND_HEADERS.length).setValues(values);
  } else {
    const next = sheet.getLastRow() + 1;
    sheet.getRange(next, 1, 1, BLIND_HEADERS.length).setNumberFormat('@').setValues(values);
  }
}

function addBlindFlag_(flags, flag) {
  const list = String(flags || '').split(',').map(s => s.trim()).filter(Boolean);
  if (list.indexOf(flag) === -1) list.push(flag);
  return list.join(',');
}

// Estado de cada bloque por usuario, para la copia pública: la web lo usa para
// pintar "Apostada" / "Rechazada" en cualquier dispositivo. No incluye
// apuestas ni horas, solo el estado.
function buildBlindWeekStatus_(monthId) {
  if (!isBlindMonthId_(monthId)) return null;
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(BLIND_SHEET_NAME);
  const out = {};
  if (!sheet) return out;
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (normalizeMonthId(r[0]) !== monthId) continue;
    const userId = normalizeId(r[1]);
    const weekNo = parseInt(r[2], 10);
    if (!userId || isNaN(weekNo)) continue;
    if (!out[userId]) out[userId] = {};
    out[userId][weekNo] = String(r[6] || '').trim();
  }
  return out;
}

// ==========================================
// ACCIONES
// ==========================================

// Común a inicio y envío: sesión, mes "blind" abierto y semana válida.
function blindCommonChecks_(params) {
  const sessionUser = validateSession(params.token);
  if (!sessionUser) return { error: buildErrorResponse("SESSION_INVALID", "Sesión expirada, vuelve a iniciar sesión") };

  autoCloseExpiredMonths();

  const monthId = normalizeMonthId(params.month_id);
  const month = getSheetData("Months").map(m => { m.month_id = normalizeMonthId(m.month_id); return m; })
    .find(m => m.month_id === monthId);
  if (!month) return { error: buildErrorResponse("VALIDATION_ERROR", "Mes no encontrado") };
  if (!isBlindMonth_(month)) return { error: buildErrorResponse("VALIDATION_ERROR", "Este mes no usa el desbloqueo semanal") };
  const testMode = isBlindTestMonth_(month);
  if (testMode) {
    // En pruebas el mes puede estar cerrado para todos: solo entra un admin.
    if (!isUserAdmin(sessionUser)) return { error: buildErrorResponse("VALIDATION_ERROR", "Este mes todavía no está disponible") };
  } else if (month.status !== "open") {
    return { error: buildErrorResponse("VALIDATION_ERROR", "El mes no está abierto para predicciones") };
  }

  const weekNo = parseInt(params.week_no, 10);
  if (isNaN(weekNo) || weekNo < 1) return { error: buildErrorResponse("VALIDATION_ERROR", "Semana no válida") };

  const weekMatches = getSheetData("Matches")
    .filter(m => normalizeMonthId(m.month_id) === monthId && blindWeekNo_(m) === weekNo);
  if (weekMatches.length === 0) return { error: buildErrorResponse("VALIDATION_ERROR", "La semana no tiene partidos") };

  return {
    testMode: testMode,
    logPrefix: testMode ? '[PRUEBA] ' : '',
    userId: normalizeId(sessionUser.user_id),
    monthId: monthId,
    weekNo: weekNo,
    weekMatches: weekMatches,
    settings: blindSettings_(getConfigMap())
  };
}

// Aviso de inicio. La web no espera esta respuesta. Solo cuenta el PRIMER
// aviso: los siguientes suman intentos y marcan INICIO_REPETIDO.
function actionStartBlindWeek(params) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return buildErrorResponse("LOCK_TIMEOUT", "Sistema ocupado, intenta en unos segundos.");
  }
  try {
    const serverTime = new Date();
    const ctx = blindCommonChecks_(params);
    if (ctx.error) return ctx.error;

    const sheet = getBlindSheet_(ctx.testMode);
    const found = findBlindRow_(sheet.getDataRange().getValues(), ctx.monthId, ctx.userId, ctx.weekNo);

    if (!found) {
      writeBlindRow_(sheet, null, ctx.monthId, ctx.userId, ctx.weekNo, {
        started_at: serverTime, start_count: 1, status: 'started'
      });
      logAction(ctx.userId, "BLIND_WEEK_START", `${ctx.logPrefix}Mes ${ctx.monthId}, semana ${ctx.weekNo}`, serverTime);
      return buildSuccessResponse({ code: "BLIND_WEEK_STARTED", started_at: serverTime.toISOString() });
    }

    const row = found.row;
    if (row.status === 'started') {
      row.start_count += 1;
      row.flag = addBlindFlag_(row.flag, 'INICIO_REPETIDO');
      writeBlindRow_(sheet, found.rowIndex, ctx.monthId, ctx.userId, ctx.weekNo, row);
      logAction(ctx.userId, "BLIND_WEEK_RESTART", `${ctx.logPrefix}Mes ${ctx.monthId}, semana ${ctx.weekNo}, intento ${row.start_count}`, serverTime);
    }
    return buildSuccessResponse({
      code: "BLIND_WEEK_ALREADY_STARTED",
      started_at: row.started_at ? row.started_at.toISOString() : null,
      week_status: row.status
    });
  } finally {
    lock.releaseLock();
  }
}

// Envío final de un bloque.
function actionSaveBlindWeek(params) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return buildErrorResponse("LOCK_TIMEOUT", "Sistema ocupado guardando otras predicciones, intenta en unos segundos.");
  }
  try {
    const serverTime = new Date();
    const ctx = blindCommonChecks_(params);
    if (ctx.error) return ctx.error;
    const { userId, monthId, weekNo, weekMatches, settings, testMode, logPrefix } = ctx;

    const predictions = Array.isArray(params.predictions) ? params.predictions : [];

    const sheet = getBlindSheet_(testMode);
    const found = findBlindRow_(sheet.getDataRange().getValues(), monthId, userId, weekNo);
    const row = found ? found.row : { start_count: 0, flag: '' };

    if (row.status === 'submitted') {
      return buildErrorResponse("ALREADY_SUBMITTED", "Este bloque ya se envió y no se puede modificar.");
    }
    if (row.status === 'rejected') {
      return buildErrorResponse("LATE_SUBMISSION", "Este bloque se rechazó por enviarse fuera de tiempo.");
    }

    const marginMs = settings.submit_margin_seconds * 1000;
    const clientInfo = `cliente: ${Number(params.client_elapsed_ms) ? Math.round(Number(params.client_elapsed_ms) / 1000) + ' s' : '¿?'}`;

    // Referencia para decidir qué partidos valen: la hora del primer aviso de
    // inicio. Sin aviso, la hora de recepción menos el margen.
    let reference;
    if (row.started_at) {
      reference = row.started_at;
      const openAtStart = weekMatches.filter(m => {
        const l = blindLockTime_(m, settings);
        return !l || l > reference;
      }).length;
      const allowedMs = openAtStart * settings.seconds_per_match * 1000 + marginMs;
      const elapsedMs = serverTime.getTime() - reference.getTime();
      if (elapsedMs > allowedMs) {
        row.status = 'rejected';
        row.submitted_at = serverTime;
        row.flag = addBlindFlag_(row.flag, 'ENVIO_TARDE');
        row.flag_details = `transcurrido ${Math.round(elapsedMs / 1000)} s, permitido ${Math.round(allowedMs / 1000)} s, ${openAtStart} partidos; ${clientInfo}`;
        writeBlindRow_(sheet, found.rowIndex, monthId, userId, weekNo, row);
        logAction(userId, "BLIND_WEEK_REJECTED", `${logPrefix}Mes ${monthId}, semana ${weekNo}: ${row.flag_details}`, serverTime);
        if (!testMode) publishPublicSnapshotSafe_("saveBlindWeek_rejected");
        return buildErrorResponse("LATE_SUBMISSION", "Tu apuesta llegó fuera de tiempo y no se ha guardado. El administrador lo revisará.");
      }
    } else {
      reference = new Date(serverTime.getTime() - marginMs);
      row.started_at = null;
      row.flag = addBlindFlag_(row.flag, 'SIN_INICIO');
      row.flag_details = `sin aviso de inicio; ${clientInfo}`;
    }

    const byId = {};
    weekMatches.forEach(m => byId[normalizeId(m.match_id)] = m);

    const toSave = [];
    const dropped = [];
    const seen = {};
    for (let p of predictions) {
      const mId = normalizeId(p.match_id);
      const match = byId[mId];
      if (!match) return buildErrorResponse("VALIDATION_ERROR", `Partido ${p.match_id} no pertenece a esta semana`);
      if (seen[mId]) return buildErrorResponse("VALIDATION_ERROR", `Partido ${p.match_id} está duplicado en el envío`);
      seen[mId] = true;

      const hg = parseInt(p.home_goals, 10);
      const ag = parseInt(p.away_goals, 10);
      if (isNaN(hg) || hg < 0 || hg > 99 || isNaN(ag) || ag < 0 || ag > 99) {
        return buildErrorResponse("VALIDATION_ERROR", `Goles inválidos para el partido ${p.match_id}`);
      }

      const l = blindLockTime_(match, settings);
      if (l && l <= reference) { dropped.push(match.match_id); continue; }

      toSave.push({ month_id: monthId, user_id: userId, match_id: match.match_id, home_goals: hg, away_goals: ag, submitted_at: serverTime.toISOString() });
    }

    // En modo prueba las apuestas NO se escriben: solo se devuelven.
    if (toSave.length > 0 && !testMode) {
      const err = upsertBlindPredictions_(userId, toSave);
      if (err) return err;
    }

    row.status = 'submitted';
    row.submitted_at = serverTime;
    writeBlindRow_(sheet, found ? found.rowIndex : null, monthId, userId, weekNo, row);

    const details = toSave.map(p => `${p.match_id}: ${p.home_goals}-${p.away_goals}`).join("; ");
    logAction(userId, "SAVE_BLIND_WEEK",
      `${logPrefix}Mes ${monthId}, semana ${weekNo}. Guardados (${toSave.length}): ${details}` +
      (dropped.length ? `. Descartados por cierre: ${dropped.join(', ')}` : '') +
      (row.flag ? `. Avisos: ${row.flag}` : ''), serverTime);

    const snapshotVersion = testMode ? null : publishPublicSnapshotSafe_("saveBlindWeek");

    return buildSuccessResponse({
      code: "BLIND_WEEK_SAVED",
      message: "Semana guardada correctamente",
      week_no: weekNo,
      week_status: 'submitted',
      test_mode: testMode,
      confirmed_predictions: toSave.map(p => ({ match_id: p.match_id, home_goals: p.home_goals, away_goals: p.away_goals, submitted_at: p.submitted_at })),
      dropped: dropped,
      snapshot_version: snapshotVersion
    });
  } finally {
    lock.releaseLock();
  }
}

// Escribe (o sustituye) las filas del usuario para esos partidos en
// Predictions_Current. Misma técnica que actionSavePrediction: se reescribe la
// hoja entera de una vez. Devuelve una respuesta de error o null.
function upsertBlindPredictions_(userId, toSave) {
  const sheetPreds = getSpreadsheet().getSheetByName("Predictions_Current");
  if (!sheetPreds) return buildErrorResponse("SERVER_ERROR", "No existe la hoja Predictions_Current");

  let data = sheetPreds.getDataRange().getValues();
  if (data.length === 0) data = [["month_id", "user_id", "match_id", "home_goals", "away_goals", "submitted_at"]];
  const headers = data[0].map(h => String(h).trim().toLowerCase());
  const idx = {};
  ["month_id", "user_id", "match_id", "home_goals", "away_goals", "submitted_at"].forEach(h => idx[h] = headers.indexOf(h));
  if (idx.user_id === -1 || idx.match_id === -1) return buildErrorResponse("SERVER_ERROR", "Estructura incorrecta en Predictions_Current");

  const replace = {};
  toSave.forEach(p => replace[normalizeId(p.match_id)] = true);

  const out = [data[0]];
  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    if (normalizeId(r[idx.user_id]) === userId && replace[normalizeId(r[idx.match_id])]) continue;
    out.push(r);
  }
  toSave.forEach(p => {
    const r = new Array(headers.length).fill("");
    Object.keys(idx).forEach(h => { if (idx[h] >= 0) r[idx[h]] = p[h]; });
    out.push(r);
  });

  sheetPreds.clearContents();
  sheetPreds.getRange(1, 1, out.length, headers.length).setValues(out);
  return null;
}

// Panel de admin: todas las filas de Week_Unlocks de un mes, con el nombre del
// participante. Las marcadas van primero.
function actionAdminGetBlindReport(params) {
  const config = getConfigMap();
  if (!validateAdminToken(params, config)) {
    return buildErrorResponse("UNAUTHORIZED", "Código admin incorrecto");
  }
  const monthId = normalizeMonthId(params.month_id);
  if (!monthId) return buildErrorResponse("VALIDATION_ERROR", "Falta month_id");

  const names = {};
  getSheetData("Participants").forEach(p => names[normalizeId(p.user_id)] = p.display_name);

  const month = getBlindContext_().months[monthId];
  const testMode = isBlindTestMonth_(month);
  const rows = [];
  const sheet = getSpreadsheet().getSheetByName(testMode ? BLIND_TEST_SHEET_NAME : BLIND_SHEET_NAME);
  if (sheet) {
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      const r = values[i];
      if (normalizeMonthId(r[0]) !== monthId) continue;
      const started = blindDate_(r[3]);
      const submitted = blindDate_(r[5]);
      rows.push({
        user_id: normalizeId(r[1]),
        display_name: names[normalizeId(r[1])] || normalizeId(r[1]),
        week_no: parseInt(r[2], 10),
        started_at: started ? started.toISOString() : '',
        start_count: parseInt(r[4], 10) || 0,
        submitted_at: submitted ? submitted.toISOString() : '',
        elapsed_seconds: started && submitted ? Math.round((submitted - started) / 1000) : null,
        status: String(r[6] || ''),
        flag: String(r[7] || ''),
        flag_details: String(r[8] || '')
      });
    }
  }
  rows.sort((a, b) => (b.flag ? 1 : 0) - (a.flag ? 1 : 0) || a.week_no - b.week_no || a.display_name.localeCompare(b.display_name));

  return buildSuccessResponse({
    code: "ADMIN_BLIND_REPORT",
    month_id: monthId,
    blind: isBlindMonthId_(monthId),
    test_mode: testMode,
    settings: blindSettings_(config),
    rows: rows
  });
}

// Panel de admin: borra todas las pruebas (hoja Week_Unlocks_Test) de un mes.
// No toca nada real: en modo prueba no se escribe en Predictions_Current.
function actionAdminResetBlindTests(params) {
  const config = getConfigMap();
  if (!validateAdminToken(params, config)) {
    return buildErrorResponse("UNAUTHORIZED", "Código admin incorrecto");
  }
  const monthId = normalizeMonthId(params.month_id);
  if (!monthId) return buildErrorResponse("VALIDATION_ERROR", "Falta month_id");

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return buildErrorResponse("LOCK_TIMEOUT", "Sistema ocupado, intenta en unos segundos.");
  try {
    const sheet = getSpreadsheet().getSheetByName(BLIND_TEST_SHEET_NAME);
    if (!sheet) return buildSuccessResponse({ code: "BLIND_TESTS_RESET", deleted: 0 });
    const values = sheet.getDataRange().getValues();
    const keep = [values[0]];
    let deleted = 0;
    for (let i = 1; i < values.length; i++) {
      if (normalizeMonthId(values[i][0]) === monthId) deleted++;
      else keep.push(values[i]);
    }
    sheet.clearContents();
    sheet.getRange(1, 1, keep.length, BLIND_HEADERS.length).setValues(keep.map(r => {
      const row = r.slice(0, BLIND_HEADERS.length);
      while (row.length < BLIND_HEADERS.length) row.push('');
      return row;
    }));
    logAction("admin", "BLIND_TESTS_RESET", `Mes ${monthId}: ${deleted} filas de prueba borradas`, new Date());
    return buildSuccessResponse({ code: "BLIND_TESTS_RESET", deleted: deleted });
  } finally {
    lock.releaseLock();
  }
}
