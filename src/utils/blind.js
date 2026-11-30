/**
 * Desbloqueo semanal ("a ciegas"): reglas y utilidades compartidas.
 *
 * Solo se usa en meses con `bet_mode = blind` (hoja Months). Ver
 * apps-script/Ciego.gs y docs/desbloqueo_semanal_plan.md.
 */

// Debe coincidir con BLIND_SEAL_SECRET en apps-script/Ciego.gs.
const BLIND_SEAL_SECRET = 'scoreon-sobre-v1';

export const BLIND_DEFAULTS = {
    seconds_per_match: 10,
    lock_offset_minutes: 60,
    submit_margin_seconds: 180
};

export function isBlindMonth(month) {
    return !!month && String(month.bet_mode || '').toLowerCase().trim() === 'blind';
}

function numberOr(value, fallback) {
    const n = Number(value);
    return (value === '' || value === null || value === undefined || isNaN(n) || n < 0) ? fallback : n;
}

export function blindSettings(config) {
    const c = config || {};
    return {
        seconds_per_match: numberOr(c.blind_seconds_per_match, BLIND_DEFAULTS.seconds_per_match) || BLIND_DEFAULTS.seconds_per_match,
        lock_offset_minutes: numberOr(c.blind_lock_offset_minutes, BLIND_DEFAULTS.lock_offset_minutes),
        submit_margin_seconds: numberOr(c.blind_submit_margin_seconds, BLIND_DEFAULTS.submit_margin_seconds)
    };
}

// Hora de cierre del partido en ms, o null si no tiene fechas. El backend ya
// la manda calculada en `blind_lock_at`; si no viene, se calcula igual que en
// Ciego.gs (kickoff_at menos el margen, o lock_at).
export function blindLockMs(match, settings) {
    if (match.blind_lock_at) {
        const t = new Date(match.blind_lock_at).getTime();
        if (!isNaN(t)) return t;
    }
    if (match.kickoff_at) {
        const k = new Date(match.kickoff_at).getTime();
        if (!isNaN(k)) return k - settings.lock_offset_minutes * 60000;
    }
    if (match.lock_at) {
        const l = new Date(match.lock_at).getTime();
        if (!isNaN(l)) return l;
    }
    return null;
}

export function isBlindMatchOpen(match, settings, now = Date.now()) {
    const lock = blindLockMs(match, settings);
    return lock === null || now < lock;
}

// Devuelve el partido con sus textos legibles. Si no venía codificado (ya
// cerró, o el mes no es "blind"), lo devuelve tal cual.
export function unsealMatch(match) {
    if (!match || !match.sealed) return match;
    try {
        const raw = atob(match.sealed);
        const key = new TextEncoder().encode(`${BLIND_SEAL_SECRET}|${String(match.match_id).trim()}`);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) ^ key[i % key.length];
        const fields = JSON.parse(new TextDecoder().decode(bytes));
        const out = { ...match, ...fields };
        delete out.sealed;
        return out;
    } catch (e) {
        console.error('No se pudo leer el partido', match.match_id, e);
        return match;
    }
}

// Agrupa por week_no y ordena cada bloque por hora de cierre (y luego
// display_order). Los partidos sin week_no van aparte en `unassigned`.
export function groupBlindWeeks(matches, settings) {
    const weeks = {};
    const unassigned = [];
    (matches || []).forEach(m => {
        const w = parseInt(m.week_no, 10);
        if (isNaN(w) || w < 1) { unassigned.push(m); return; }
        (weeks[w] = weeks[w] || []).push(m);
    });
    const order = (a, b) => {
        const la = blindLockMs(a, settings), lb = blindLockMs(b, settings);
        if (la !== lb) return (la === null ? Infinity : la) - (lb === null ? Infinity : lb);
        return (Number(a.display_order) || 0) - (Number(b.display_order) || 0);
    };
    const list = Object.keys(weeks).map(Number).sort((a, b) => a - b)
        .map(no => ({ no, matches: weeks[no].sort(order) }));
    return { weeks: list, unassigned };
}

// ==========================================
// ESTADO LOCAL (navegador)
// ==========================================
//
// - Recorrido en curso: si se recarga la página a mitad, se continúa por donde
//   iba y los partidos cuyo tiempo ya pasó se pierden.
// - Estado final de cada bloque (enviado / rechazado), para pintarlo al
//   instante antes de que la copia pública lo refleje.

const RUN_KEY = 'scoreon_blind_run_v1';
const DONE_KEY = 'scoreon_blind_done_v1';

function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}
function writeJson(key, value) {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* sin almacenamiento: el recorrido no sobrevive a una recarga */ }
}

export function loadRun() { return readJson(RUN_KEY); }
export function saveRun(run) { writeJson(RUN_KEY, run); }
export function clearRun() { writeJson(RUN_KEY, null); }

export function getLocalWeekStatus(userId, monthId, weekNo) {
    const all = readJson(DONE_KEY) || {};
    return (((all[userId] || {})[monthId]) || {})[weekNo] || null;
}

export function setLocalWeekStatus(userId, monthId, weekNo, status) {
    const all = readJson(DONE_KEY) || {};
    all[userId] = all[userId] || {};
    all[userId][monthId] = all[userId][monthId] || {};
    all[userId][monthId][weekNo] = status;
    writeJson(DONE_KEY, all);
}

// ==========================================
// MODO PRUEBA (Months.test_mode = true)
// ==========================================
//
// El mes se ve cerrado para todos y solo los admins pueden desbloquear. Lo
// que envían no se guarda como apuesta real (ver Ciego.gs): sus resultados se
// quedan en este navegador para poder ver la tarjeta de "Apostada".

const TEST_PREDS_KEY = 'scoreon_blind_test_preds_v1';

export function isBlindTestMonth(month) {
    const v = month ? month.test_mode : '';
    return v === true || String(v || '').toLowerCase().trim() === 'true';
}

export function getTestPredictions(userId, monthId) {
    const all = readJson(TEST_PREDS_KEY) || {};
    return ((all[userId] || {})[monthId]) || [];
}

export function addTestPredictions(userId, monthId, predictions) {
    const all = readJson(TEST_PREDS_KEY) || {};
    all[userId] = all[userId] || {};
    const byId = {};
    (all[userId][monthId] || []).forEach(p => byId[String(p.match_id)] = p);
    (predictions || []).forEach(p => byId[String(p.match_id)] = p);
    all[userId][monthId] = Object.values(byId);
    writeJson(TEST_PREDS_KEY, all);
}

// Borra de este navegador todo lo del mes (estados de bloque, recorrido a
// medias y apuestas de prueba). Lo usa "Borrar pruebas" del panel de admin.
export function clearLocalBlindMonth(monthId) {
    const done = readJson(DONE_KEY) || {};
    Object.keys(done).forEach(u => { if (done[u]) delete done[u][monthId]; });
    writeJson(DONE_KEY, done);
    const preds = readJson(TEST_PREDS_KEY) || {};
    Object.keys(preds).forEach(u => { if (preds[u]) delete preds[u][monthId]; });
    writeJson(TEST_PREDS_KEY, preds);
    const run = loadRun();
    if (run && run.monthId === monthId) clearRun();
}
