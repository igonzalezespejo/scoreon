/**
 * Prueba del desbloqueo semanal (apps-script/Ciego.gs) sin Google: ejecuta los
 * .gs en Node con una hoja de cálculo simulada en memoria.
 *
 * Comprueba:
 *   1. Que un mes del sistema antiguo (noviembre) sale EXACTAMENTE igual en la
 *      copia pública que con el código de HEAD (git), y que savePrediction
 *      sigue funcionando igual en él.
 *   2. Las reglas del modo ciego: codificación, aviso de inicio, envío a
 *      tiempo, tarde, sin inicio, repetido, parcial, una sola vez.
 *
 * Uso: node scripts/test-blind-mode.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GS_FILES = ['apps-script/Code.gs', 'apps-script/Publico.gs'];

let failures = 0;
function check(cond, label) {
    if (cond) console.log('  ok  ', label);
    else { failures++; console.log('  FALLO', label); }
}

// ---------- Hoja de cálculo simulada ----------
class FakeRange {
    constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
    getValues() {
        const out = [];
        for (let i = 0; i < this.nr; i++) {
            const row = [];
            for (let j = 0; j < this.nc; j++) {
                const v = (this.sheet.data[this.r - 1 + i] || [])[this.c - 1 + j];
                row.push(v === undefined ? '' : v);
            }
            out.push(row);
        }
        return out;
    }
    getDisplayValues() { return this.getValues().map(r => r.map(v => String(v))); }
    setValues(values) {
        values.forEach((row, i) => row.forEach((v, j) => {
            const ri = this.r - 1 + i;
            while (this.sheet.data.length <= ri) this.sheet.data.push([]);
            this.sheet.data[ri][this.c - 1 + j] = v;
        }));
        return this;
    }
    setValue(v) { return this.setValues([[v]]); }
    setNumberFormat() { return this; }
}
class FakeSheet {
    constructor(name, data) { this.name = name; this.data = data || []; }
    lastCol() { return Math.max(0, ...this.data.map(r => r.length)); }
    getDataRange() { return new FakeRange(this, 1, 1, this.data.length, this.lastCol()); }
    getRange(r, c, nr = 1, nc = 1) { return new FakeRange(this, r, c, nr, nc); }
    getLastRow() { return this.data.length; }
    getLastColumn() { return this.lastCol(); }
    getMaxRows() { return 1000; }
    appendRow(row) { this.data.push(row.slice()); }
    clearContents() { this.data = []; }
    deleteRow(i) { this.data.splice(i - 1, 1); }
}
class FakeSpreadsheet {
    constructor(sheets) { this.sheets = {}; Object.entries(sheets).forEach(([n, d]) => this.sheets[n] = new FakeSheet(n, d)); }
    getSheetByName(n) { return this.sheets[n] || null; }
    insertSheet(n) { this.sheets[n] = new FakeSheet(n, []); return this.sheets[n]; }
}

function csv(rows) { return rows.map(r => r.slice()); }

function buildData() {
    return {
        Config: csv([
            ['key', 'value', 'description'],
            ['active_month_id', '2026-11', ''],
            ['admin_enabled', 'true', ''],
            ['admin_token', 'ADMIN', ''],
            ['blind_seconds_per_match', '10', ''],
            ['blind_lock_offset_minutes', '60', ''],
            ['blind_submit_margin_seconds', '180', '']
        ]),
        Participants: csv([
            ['user_id', 'display_name', 'email', 'pin', 'active'],
            ['ana', 'Ana', 'a@x', '1111', 'true'],
            ['bea', 'Bea', 'b@x', '2222', 'true']
        ]),
        Sessions: csv([
            ['token', 'user_id', 'created_at', 'expires_at', 'last_seen_at'],
            ['T_ANA', 'ana', '2026-11-01T00:00:00Z', '2099-01-01T00:00:00Z', ''],
            ['T_BEA', 'bea', '2026-11-01T00:00:00Z', '2099-01-01T00:00:00Z', '']
        ]),
        Months: csv([
            ['month_id', 'title', 'status', 'open_at', 'lock_at', 'scored_at', 'archived_at', 'auto_closed_at', 'notes', 'bet_mode'],
            ['2026-11', 'Noviembre 2026', 'open', '2026-11-01T00:00:00Z', '2026-11-30T21:59:59Z', '', '', '', '', ''],
            ['2026-12', 'Diciembre 2026', 'open', '2026-12-01T00:00:00Z', '2026-12-31T21:59:59Z', '', '', '', '', 'blind']
        ]),
        Matches: csv([
            ['match_id', 'month_id', 'competition', 'home_team', 'away_team', 'kickoff_at', 'lock_at', 'status', 'display_order', 'week_no', 'description', 'notes'],
            ['2026-11-m001', '2026-11', 'LaLiga', 'Betis', 'Sevilla', '2026-11-22T20:00:00Z', '', 'scheduled', '1', '3', 'Derbi', ''],
            ['2026-11-m002', '2026-11', 'Premier', 'Arsenal', 'Chelsea', '2026-11-29T16:00:00Z', '', 'scheduled', '2', '4', '', ''],
            ['2026-12-m001', '2026-12', 'LaLiga', 'Atlético de Madrid', 'Real Sociedad', '2026-12-05T15:00:00Z', '', 'scheduled', '1', '1', 'Partidazo «ñ»', ''],
            ['2026-12-m002', '2026-12', 'LaLiga', 'FC Barcelona', 'Villarreal', '2026-12-05T20:00:00Z', '', 'scheduled', '2', '1', '', ''],
            ['2026-12-m003', '2026-12', 'Serie A', 'Juventus', 'Napoli', '2026-12-06T19:45:00Z', '', 'scheduled', '3', '1', '', ''],
            ['2026-12-m004', '2026-12', 'Premier', 'Liverpool', 'Arsenal', '2026-12-12T17:30:00Z', '', 'scheduled', '4', '2', '', ''],
            ['2026-12-m005', '2026-12', 'Bundesliga', 'Bayern', 'Dortmund', '2026-12-13T17:30:00Z', '', 'scheduled', '5', '2', '', '']
        ]),
        Results: csv([['match_id', 'home_goals', 'away_goals', 'status']]),
        Predictions_Current: csv([
            ['month_id', 'user_id', 'match_id', 'home_goals', 'away_goals', 'submitted_at'],
            ['2026-11', 'ana', '2026-11-m001', 1, 0, '2026-11-10T10:00:00Z']
        ]),
        Predictions_Log: csv([['timestamp', 'user_id', 'action', 'details']]),
        Scoring_Rules: csv([
            ['rule_id', 'points', 'active'],
            ['sign', 4, 'true'], ['home_goals', 2, 'true'], ['away_goals', 2, 'true'], ['exact_bonus', 2, 'true']
        ])
    };
}

// ---------- Entorno Apps Script ----------
function makeEnv(sources, nowIso) {
    const clock = { now: new Date(nowIso).getTime() };
    const RealDate = Date;
    class FakeDate extends RealDate {
        constructor(...a) { if (a.length) super(...a); else super(clock.now); }
        static now() { return clock.now; }
    }
    const ss = new FakeSpreadsheet(buildData());
    const pub = new FakeSpreadsheet({});
    const props = {};
    const cache = {};
    const toSigned = b => (b > 127 ? b - 256 : b);
    const sandbox = {
        Date: FakeDate, console: { log() {}, error() {}, warn() {} }, JSON, Math, Object, Array, String, Number, Set, isNaN, parseInt, parseFloat,
        SpreadsheetApp: {
            getActiveSpreadsheet: () => ss,
            openById: () => pub,
            flush() {},
            getUi() { throw new Error('sin UI'); }
        },
        Utilities: {
            newBlob: s => ({ getBytes: () => Array.from(Buffer.from(String(s), 'utf8')).map(toSigned) }),
            base64Encode: bytes => Buffer.from(bytes.map(b => b & 255)).toString('base64'),
            getUuid: () => Math.random().toString(16).slice(2) + '-x',
            formatDate: d => new RealDate(d).toISOString()
        },
        LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
        CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v); } }) },
        ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ getContent: () => s, setMimeType() { return this; } }) },
        ScriptApp: {}
    };
    vm.createContext(sandbox);
    vm.runInContext(sources.join('\n;\n'), sandbox);
    const call = params => JSON.parse(sandbox.handleRequest(params).getContent());
    const snapshot = () => {
        // Cada ejecución de Apps Script empieza sin memoria: se reinicia el memo.
        if ('blindContextMemo_' in sandbox) vm.runInContext('blindContextMemo_ = null', sandbox);
        return JSON.parse(JSON.stringify(sandbox.buildPublicSnapshot_()));
    };
    const fresh = () => { if ('blindContextMemo_' in sandbox) vm.runInContext('blindContextMemo_ = null', sandbox); };
    return { sandbox, ss, clock, call: p => { fresh(); return call(p); }, snapshot };
}

const readNew = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const readHead = f => execSync(`git show HEAD:${f}`, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });

const NEW_SOURCES = GS_FILES.map(readNew).concat(readNew('apps-script/Ciego.gs'));
const HEAD_SOURCES = GS_FILES.map(readHead);

const { unsealMatch } = await import(pathToFileURL(path.join(ROOT, 'src/utils/blind.js')).href);

// ======================================================================
console.log('\n1. Noviembre (sistema antiguo) no cambia');
{
    const NOW = '2026-11-18T12:00:00Z';
    const oldEnv = makeEnv(HEAD_SOURCES, NOW);
    const newEnv = makeEnv(NEW_SOURCES, NOW);
    const a = oldEnv.snapshot();
    const b = newEnv.snapshot();
    check(JSON.stringify(a.monthsData['2026-11']) === JSON.stringify(b.monthsData['2026-11']), 'monthsData de noviembre idéntico al de HEAD');
    check(JSON.stringify(a.rankingMonthly) === JSON.stringify(b.rankingMonthly), 'ranking mensual idéntico');
    check(JSON.stringify(a.rankingGlobal) === JSON.stringify(b.rankingGlobal), 'ranking global idéntico');
    check(JSON.stringify(a.months.find(m => m.month_id === '2026-11')) === JSON.stringify(b.months.find(m => m.month_id === '2026-11')), 'fila de noviembre idéntica');

    const pOld = oldEnv.call({ action: 'savePrediction', token: 'T_BEA', month_id: '2026-11', predictions: [{ match_id: '2026-11-m002', home_goals: 2, away_goals: 2 }] });
    const pNew = newEnv.call({ action: 'savePrediction', token: 'T_BEA', month_id: '2026-11', predictions: [{ match_id: '2026-11-m002', home_goals: 2, away_goals: 2 }] });
    check(pOld.ok && pNew.ok && pOld.code === pNew.code && pNew.code === 'SAVED', 'savePrediction en noviembre igual que antes (SAVED)');
    check(JSON.stringify(oldEnv.ss.sheets.Predictions_Current.data.map(r => r.slice(0, 5))) === JSON.stringify(newEnv.ss.sheets.Predictions_Current.data.map(r => r.slice(0, 5))), 'Predictions_Current queda igual');

    const bl = newEnv.call({ action: 'monthData', month_id: '2026-11' });
    check(bl.ok && bl.matches[0].home_team === 'Betis' && !('sealed' in bl.matches[0]), 'monthData de noviembre sin codificar');
}

// ======================================================================
console.log('\n2. Diciembre: partidos codificados en lo público');
{
    const env = makeEnv(NEW_SOURCES, '2026-11-18T12:00:00Z');
    const snap = env.snapshot();
    const dec = snap.monthsData['2026-12'].matches;
    check(dec.every(m => m.sealed && m.home_team === '' && m.away_team === '' && m.description === ''), 'todos los partidos de diciembre van codificados');
    check(!JSON.stringify(snap).includes('Juventus') && !JSON.stringify(snap).includes('Partidazo'), 'ningún nombre de equipo ni descripción en claro en la copia pública');
    const un = unsealMatch(dec[0]);
    check(un.home_team === 'Atlético de Madrid' && un.away_team === 'Real Sociedad' && un.description === 'Partidazo «ñ»' && un.competition === 'LaLiga', 'la web descodifica bien (acentos incluidos)');
    check(dec[0].blind_lock_at === '2026-12-05T14:00:00.000Z', 'cierre = 1 h antes del partido');
    check(snap.config.blind_seconds_per_match === '10', 'la configuración llega a la web');

    const md = env.call({ action: 'monthData', month_id: '2026-12' });
    check(md.matches.every(m => m.sealed && !m.home_team), 'monthData (/exec) también va codificado');
    const bs = env.call({ action: 'bootstrap' });
    check(bs.ok, 'bootstrap sigue respondiendo');

    env.clock.now = new Date('2026-12-05T14:00:00Z').getTime();
    const snap2 = env.snapshot();
    const d2 = snap2.monthsData['2026-12'].matches;
    check(d2[0].home_team === 'Atlético de Madrid' && !d2[0].sealed, 'al cerrar, el partido se publica en claro');
    check(d2[1].sealed && d2[1].home_team === '', 'los que no han cerrado siguen codificados');

    const old = env.call({ action: 'savePrediction', token: 'T_ANA', month_id: '2026-12', predictions: [{ match_id: '2026-12-m002', home_goals: 1, away_goals: 0 }] });
    check(!old.ok, 'diciembre no admite el guardado partido a partido');
}

// ======================================================================
console.log('\n3. Envío a tiempo, una sola vez');
{
    const env = makeEnv(NEW_SOURCES, '2026-11-20T10:00:00Z');
    const s1 = env.call({ action: 'startBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 'r1' });
    check(s1.ok && s1.code === 'BLIND_WEEK_STARTED', 'aviso de inicio registrado');
    const s1b = env.call({ action: 'startBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 'r1' });
    check(s1b.ok, 'reintento del mismo aviso (404) no cuenta doble');
    const row = env.ss.sheets.Week_Unlocks.data[1];
    check(row[4] === '1' && row[6] === 'started' && row[7] === '', 'un solo intento, sin aviso');

    env.clock.now += 40 * 1000;
    const sv = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 's1',
        predictions: [{ match_id: '2026-12-m001', home_goals: 2, away_goals: 1 }, { match_id: '2026-12-m003', home_goals: 0, away_goals: 0 }] });
    check(sv.ok && sv.code === 'BLIND_WEEK_SAVED' && sv.confirmed_predictions.length === 2, 'envío aceptado con 2 apuestas (el 2.º partido sin marcar)');
    const preds = env.ss.sheets.Predictions_Current.data.filter(r => r[1] === 'ana' && String(r[2]).startsWith('2026-12'));
    check(preds.length === 2, 'se guardan solo los partidos marcados');
    const sv2 = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 's2', predictions: [] });
    check(!sv2.ok && sv2.code === 'ALREADY_SUBMITTED', 'segundo envío rechazado');
    const sv1again = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 's1', predictions: [] });
    check(sv1again.ok && sv1again.code === 'BLIND_WEEK_SAVED', 'reintento del mismo envío (404) devuelve la respuesta original');
    const snap = env.snapshot();
    check(snap.monthsData['2026-12'].weekStatus.ana['1'] === 'submitted', 'la copia pública marca la semana como apostada');
    check(!snap.monthsData['2026-11'].weekStatus, 'noviembre no lleva weekStatus');
}

// ======================================================================
console.log('\n4. Envío tarde, sin inicio, inicio repetido');
{
    const env = makeEnv(NEW_SOURCES, '2026-11-20T10:00:00Z');
    env.call({ action: 'startBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 'a' });
    env.clock.now += 20 * 60 * 1000; // 20 min: permitido 3 x 10 s + 180 s
    const late = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 'b',
        predictions: [{ match_id: '2026-12-m001', home_goals: 1, away_goals: 1 }] });
    check(!late.ok && late.code === 'LATE_SUBMISSION', 'envío tarde rechazado');
    const r = env.ss.sheets.Week_Unlocks.data[1];
    check(r[6] === 'rejected' && r[7] === 'ENVIO_TARDE' && r[8].includes('permitido 210 s'), 'marcado ENVIO_TARDE con detalle');
    check(!env.ss.sheets.Predictions_Current.data.some(x => x[1] === 'ana' && String(x[2]).startsWith('2026-12')), 'no se guarda ninguna apuesta');

    const ns = env.call({ action: 'saveBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 1, request_id: 'c',
        predictions: [{ match_id: '2026-12-m002', home_goals: 3, away_goals: 0 }] });
    check(ns.ok, 'sin aviso de inicio: se acepta');
    const rb = env.ss.sheets.Week_Unlocks.data.find(x => x[1] === 'bea');
    check(rb[6] === 'submitted' && rb[7] === 'SIN_INICIO', 'marcado SIN_INICIO');

    env.call({ action: 'startBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 2, request_id: 'd' });
    env.clock.now += 5000;
    env.call({ action: 'startBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 2, request_id: 'e' });
    env.clock.now += 20000;
    const rep = env.call({ action: 'saveBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 2, request_id: 'f',
        predictions: [{ match_id: '2026-12-m004', home_goals: 1, away_goals: 2 }] });
    const rr = env.ss.sheets.Week_Unlocks.data.find(x => x[1] === 'bea' && x[2] === '2');
    check(rep.ok && rr[4] === '2' && rr[7] === 'INICIO_REPETIDO', 'abierto dos veces: aceptado y marcado INICIO_REPETIDO');

    const report = env.call({ action: 'adminGetBlindReport', admin_token: 'ADMIN', month_id: '2026-12' });
    check(report.ok && report.rows.length === 3 && report.rows.every(x => x.flag), 'el panel de admin recibe las 3 filas con su aviso');
    const bad = env.call({ action: 'adminGetBlindReport', admin_token: 'NO', month_id: '2026-12' });
    check(!bad.ok, 'el informe exige código admin');
}

// ======================================================================
console.log('\n5. Bloque parcial y cierre a mitad');
{
    // El 1.er partido de la semana 1 cierra 2026-12-05T14:00Z. Empieza después.
    const env = makeEnv(NEW_SOURCES, '2026-12-05T14:30:00Z');
    env.call({ action: 'startBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 'p1' });
    env.clock.now += 15000;
    const sv = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 'p2',
        predictions: [
            { match_id: '2026-12-m001', home_goals: 9, away_goals: 9 },
            { match_id: '2026-12-m002', home_goals: 1, away_goals: 1 }
        ] });
    check(sv.ok && sv.dropped.length === 1 && sv.dropped[0] === '2026-12-m001' && sv.confirmed_predictions.length === 1, 'el partido ya cerrado al empezar se descarta');

    // Empieza 10 s antes del cierre del 2.º partido (19:00Z) y envía 70 s después.
    const env2 = makeEnv(NEW_SOURCES, '2026-12-05T18:59:50Z');
    env2.call({ action: 'startBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 1, request_id: 'q1' });
    env2.clock.now += 70000;
    const sv2 = env2.call({ action: 'saveBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 1, request_id: 'q2',
        predictions: [{ match_id: '2026-12-m002', home_goals: 2, away_goals: 2 }] });
    check(sv2.ok && sv2.confirmed_predictions.length === 1, 'empezó antes del cierre: vale aunque llegue después');
}

// ======================================================================
console.log('\n6. Modo prueba: mes cerrado para todos, solo admins');
{
    const env = makeEnv(NEW_SOURCES, '2026-11-20T10:00:00Z');
    const P = env.ss.sheets.Participants.data;
    P[0].push('is_admin'); P[1].push('true'); P[2].push('false');      // ana admin, bea no
    const M = env.ss.sheets.Months.data;
    M[0].push('test_mode'); M[1].push(''); M[2][2] = 'locked'; M[2].push('true');

    const snap = env.snapshot();
    const dec = snap.months.find(m => m.month_id === '2026-12');
    check(dec.status === 'locked' && String(dec.test_mode) === 'true', 'diciembre sale cerrado y en pruebas en la copia pública');
    check(snap.monthsData['2026-12'].matches.every(m => m.sealed), 'los partidos siguen codificados');

    const nb = env.call({ action: 'startBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 1, request_id: 't0' });
    check(!nb.ok, 'un no-admin no puede desbloquear');
    const nbs = env.call({ action: 'saveBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 1, request_id: 't0s', predictions: [] });
    check(!nbs.ok, 'un no-admin no puede enviar');

    const predsBefore = JSON.stringify(env.ss.sheets.Predictions_Current.data);
    const st = env.call({ action: 'startBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 't1' });
    env.clock.now += 20000;
    const sv = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 't2',
        predictions: [{ match_id: '2026-12-m001', home_goals: 2, away_goals: 0 }] });
    check(st.ok && sv.ok && sv.test_mode === true && sv.confirmed_predictions.length === 1, 'el admin desbloquea y envía con el mes cerrado');
    check(JSON.stringify(env.ss.sheets.Predictions_Current.data) === predsBefore, 'no se escribe ninguna apuesta real');
    check(!env.ss.sheets.Week_Unlocks && env.ss.sheets.Week_Unlocks_Test.data.length === 2, 'el registro va a Week_Unlocks_Test, no a Week_Unlocks');
    check(!Object.keys(env.snapshot().monthsData['2026-12'].weekStatus || {}).length, 'la copia pública no muestra nada de las pruebas');

    const again = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 't3', predictions: [] });
    check(!again.ok && again.code === 'ALREADY_SUBMITTED', 'en pruebas también se aplica "una sola vez"');

    const rep = env.call({ action: 'adminGetBlindReport', admin_token: 'ADMIN', month_id: '2026-12' });
    check(rep.ok && rep.test_mode === true && rep.rows.length === 1, 'el panel de admin ve las pruebas');
    const reset = env.call({ action: 'adminResetBlindTests', admin_token: 'ADMIN', month_id: '2026-12', request_id: 't4' });
    check(reset.ok && reset.deleted === 1 && env.ss.sheets.Week_Unlocks_Test.data.length === 1, 'Borrar pruebas vacía la hoja de pruebas');
    const redo = env.call({ action: 'saveBlindWeek', token: 'T_ANA', month_id: '2026-12', week_no: 1, request_id: 't5', predictions: [] });
    check(redo.ok, 'tras borrar, el admin puede volver a probar');
    const badReset = env.call({ action: 'adminResetBlindTests', admin_token: 'NO', month_id: '2026-12' });
    check(!badReset.ok, 'borrar pruebas exige código admin');

    // Salida a producción: test_mode vacío y mes abierto.
    M[2][2] = 'open'; M[2][M[0].indexOf('test_mode')] = '';
    const live = env.call({ action: 'startBlindWeek', token: 'T_BEA', month_id: '2026-12', week_no: 1, request_id: 't6' });
    check(live.ok && env.ss.sheets.Week_Unlocks.data.length === 2, 'al quitar test_mode y abrir, funciona para todos en la hoja real');
}

console.log(failures ? `\n${failures} comprobaciones fallidas` : '\nTodo correcto');
process.exit(failures ? 1 : 0);
