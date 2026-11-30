/**
 * "Mis apuestas" en meses con desbloqueo semanal (bet_mode = blind).
 *
 * En vez de la lista de partidos, se ven 4 tarjetas (una por semana). Al
 * desbloquear una se abre un popup que enseña los partidos de uno en uno con
 * una cuenta atrás; al terminar se manda todo el bloque de una vez.
 *
 * Todo funciona en local con los datos que ya trae la copia pública (los
 * partidos sin cerrar llegan codificados, ver utils/blind.js). Solo hay dos
 * llamadas a Apps Script: el aviso de inicio (sin esperar respuesta) y el
 * envío final. Las reglas de tiempos las aplica el servidor (Ciego.gs).
 */
import { state } from '../state.js';
import { startBlindWeek, saveBlindWeek, newBlindRequestId, refreshCoreData } from '../api.js';
import { formatDate } from '../utils/dates.js';
import { scorePrediction } from '../scoring.js';
import { matchCardHtml, bindMatchInfo } from './matchCard.js';
import { showToast } from '../utils/dom.js';
import {
    blindSettings, blindLockMs, isBlindMatchOpen, unsealMatch, groupBlindWeeks,
    loadRun, saveRun, clearRun, getLocalWeekStatus, setLocalWeekStatus,
    isBlindTestMonth, getTestPredictions, addTestPredictions
} from '../utils/blind.js';

const PAD_MAX = 5; // botones 0..5; con el teclado se puede poner más

function esc(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtDeadline(ms) {
    return new Date(ms).toLocaleString('es-ES', {
        weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid'
    });
}

function timeLeftText(ms) {
    const diff = ms - Date.now();
    if (diff <= 0) return '';
    const totalMin = Math.floor(diff / 60000);
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days >= 1) return `Quedan ${days} d ${hours} h`;
    if (hours >= 1) return `Quedan ${hours} h ${mins} min`;
    return `Quedan ${mins} min`;
}

function weekLabel(no) {
    return `Semana ${no}`;
}

// Estado final de un bloque para este usuario: lo que diga la copia pública o,
// mientras no se actualiza, lo que guardó este navegador.
function finalWeekStatus(monthData, userId, monthId, weekNo) {
    const server = monthData && monthData.weekStatus && monthData.weekStatus[userId]
        ? monthData.weekStatus[userId][weekNo] : null;
    if (server === 'submitted' || server === 'rejected') return server;
    const local = getLocalWeekStatus(userId, monthId, weekNo);
    if (local === 'submitted' || local === 'rejected') return local;
    return server || null; // 'started' (en otro dispositivo) o null
}

// ==========================================
// POPUP
// ==========================================

let overlay = null;
let tick = null;
let run = null; // recorrido en curso (también guardado en localStorage)

function getOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'blind-overlay';
    overlay.hidden = true;
    overlay.innerHTML = `
        <div class="blind-modal" role="dialog" aria-modal="true" aria-labelledby="blind-modal-title">
            <div class="blind-modal-head">
                <h3 id="blind-modal-title"></h3>
                <div class="blind-progress"></div>
            </div>
            <div class="blind-modal-body"></div>
        </div>`;
    document.body.appendChild(overlay);
    return overlay;
}

function modalBody() { return getOverlay().querySelector('.blind-modal-body'); }

function openOverlay(title) {
    const el = getOverlay();
    el.querySelector('#blind-modal-title').textContent = title;
    el.hidden = false;
    document.body.classList.add('blind-modal-open');
}

function closeOverlay() {
    clearInterval(tick);
    tick = null;
    if (overlay) overlay.hidden = true;
    document.body.classList.remove('blind-modal-open');
}

function setProgress(idx, total) {
    getOverlay().querySelector('.blind-progress').innerHTML = Array.from({ length: total }, (_, i) =>
        `<span class="${i < idx ? 'done' : i === idx ? 'now' : ''}"></span>`).join('');
}

function monthMatchesById(monthId) {
    const data = state.monthDataById[monthId];
    const byId = {};
    (data ? data.matches : []).forEach(m => byId[String(m.match_id)] = m);
    return byId;
}

function repaintBettingView() {
    const view = document.getElementById('view-betting');
    if (view) import('./bettingView.js').then(m => m.bettingView.showFromCache(view));
}

function showIntro(monthId, week, settings, startedElsewhere) {
    const openMatches = week.matches.filter(m => isBlindMatchOpen(m, settings));
    const closedCount = week.matches.length - openMatches.length;
    if (openMatches.length === 0) {
        showToast('Este bloque ya no tiene partidos abiertos.', 'error');
        return;
    }
    const secs = settings.seconds_per_match;

    openOverlay(weekLabel(week.no));
    setProgress(-1, openMatches.length);

    const partialNote = closedCount > 0
        ? `<div class="blind-note blind-note-partial">Este bloque ya ha empezado: ${closedCount} ${closedCount === 1 ? 'partido ya cerró y queda' : 'partidos ya cerraron y quedan'} sin apuesta. Vas a apostar los ${openMatches.length} que siguen abiertos.</div>`
        : '';
    const elsewhereNote = startedElsewhere
        ? `<div class="blind-note blind-note-warn">Ya empezaste este bloque en otro dispositivo o navegador. Cuenta la hora de ese primer intento: si el envío llega fuera de tiempo, se rechazará.</div>`
        : '';

    modalBody().innerHTML = `
        <div class="blind-intro">
            ${elsewhereNote}${partialNote}
            <p><strong>${openMatches.length} ${openMatches.length === 1 ? 'partido' : 'partidos'} · ${secs} segundos por partido</strong></p>
            <ul>
                <li>Los partidos aparecen de uno en uno.</li>
                <li>Pulsa los números o escribe el resultado. Puedes cambiarlo mientras quede tiempo.</li>
                <li>Al llegar a 0 pasa al siguiente con lo que tengas marcado.</li>
                <li><strong>Si al llegar a 0 falta algún número, ese partido se queda sin apuesta.</strong></li>
                <li>No se puede volver atrás.</li>
            </ul>
            <div class="blind-note blind-note-warn">⚠️ Solo se puede desbloquear <strong>una vez</strong>. Si cierras la ventana o pierdes la conexión, el tiempo sigue corriendo y los partidos que falten se quedan sin apuesta.</div>
            <div class="blind-actions">
                <button type="button" class="btn blind-btn-ghost" data-blind="cancel">Ahora no</button>
                <button type="button" class="btn btn-primary blind-grow" data-blind="start">Empezar</button>
            </div>
        </div>`;

    modalBody().querySelector('[data-blind="cancel"]').onclick = closeOverlay;
    modalBody().querySelector('[data-blind="start"]').onclick = () => startRun(monthId, week, settings);
}

function startRun(monthId, week, settings) {
    // Se recalcula al pulsar: puede haber cerrado alguno mientras se leía.
    const now = Date.now();
    const open = week.matches.filter(m => isBlindMatchOpen(m, settings, now));
    if (open.length === 0) {
        closeOverlay();
        showToast('Este bloque ya no tiene partidos abiertos.', 'error');
        return;
    }
    run = {
        userId: state.currentUser.user_id,
        monthId,
        weekNo: week.no,
        seconds: settings.seconds_per_match,
        matchIds: open.map(m => String(m.match_id)),
        closedIds: week.matches.filter(m => !open.includes(m)).map(m => String(m.match_id)),
        startedAt: now,
        idx: 0,
        endsAt: now + settings.seconds_per_match * 1000,
        bets: {},
        phase: 'running',
        requestId: newBlindRequestId()
    };
    saveRun(run);
    // Sin await: el popup no espera al servidor.
    startBlindWeek(state.sessionToken, monthId, week.no);
    showMatch();
}

// Recupera un recorrido guardado tras recargar la página: los partidos cuyo
// tiempo ya pasó se dan por terminados con lo que hubiera marcado.
function catchUp() {
    const now = Date.now();
    while (run.idx < run.matchIds.length && now >= run.endsAt) {
        run.idx += 1;
        run.endsAt += run.seconds * 1000;
    }
    saveRun(run);
}

function showMatch() {
    if (run.idx >= run.matchIds.length) { sendRun(); return; }

    const byId = monthMatchesById(run.monthId);
    const raw = byId[run.matchIds[run.idx]];
    const m = unsealMatch(raw) || { home_team: '?', away_team: '?' };
    const total = run.matchIds.length;
    const idx = run.idx;
    const matchId = run.matchIds[idx];
    const bet = run.bets[matchId] || { h: '', a: '' };
    run.bets[matchId] = bet;

    openOverlay(weekLabel(run.weekNo));
    setProgress(idx, total);

    const pad = side => `<div class="blind-pad">${Array.from({ length: PAD_MAX + 1 }, (_, n) =>
        `<button type="button" data-side="${side}" data-n="${n}">${n}</button>`).join('')}</div>`;
    const C = 2 * Math.PI * 27;

    modalBody().innerHTML = `
        <div class="blind-timer-row">
            <div class="blind-match-count">Partido ${idx + 1} de ${total}</div>
            <div class="blind-ring">
                <svg width="64" height="64" aria-hidden="true"><circle class="bg" cx="32" cy="32" r="27"/><circle class="fg" cx="32" cy="32" r="27" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>
                <div class="blind-ring-num" aria-live="off"></div>
            </div>
        </div>
        <div class="blind-comp-line">${esc(m.competition)}${m.kickoff_at ? ' · ' + esc(formatDate(m.kickoff_at)) : ''}</div>
        <div class="blind-teams">
            <div class="blind-team">
                <div class="blind-team-name">${esc(m.home_team)}</div>
                <input class="blind-goal-input" data-side="h" type="number" inputmode="numeric" min="0" max="99" value="${esc(bet.h)}" aria-label="Goles de ${esc(m.home_team)}">
                ${pad('h')}
            </div>
            <div class="blind-team">
                <div class="blind-team-name">${esc(m.away_team)}</div>
                <input class="blind-goal-input" data-side="a" type="number" inputmode="numeric" min="0" max="99" value="${esc(bet.a)}" aria-label="Goles de ${esc(m.away_team)}">
                ${pad('a')}
            </div>
        </div>
        <div class="blind-actions"><button type="button" class="btn btn-primary blind-grow" data-blind="next">${idx + 1 < total ? 'Siguiente →' : 'Terminar'}</button></div>
        <div class="blind-hint">Puedes pasar antes de tiempo cuando tengas los dos números.</div>`;

    const body = modalBody();
    const inputs = { h: body.querySelector('input[data-side="h"]'), a: body.querySelector('input[data-side="a"]') };
    const nextBtn = body.querySelector('[data-blind="next"]');

    const sync = () => {
        bet.h = inputs.h.value;
        bet.a = inputs.a.value;
        saveRun(run);
        ['h', 'a'].forEach(s => inputs[s].classList.toggle('is-filled', bet[s] !== ''));
        body.querySelectorAll('.blind-pad button').forEach(b =>
            b.classList.toggle('is-selected', String(bet[b.dataset.side]) === b.dataset.n));
        nextBtn.disabled = !(bet.h !== '' && bet.a !== '');
    };
    body.querySelectorAll('.blind-pad button').forEach(b => b.onclick = () => {
        inputs[b.dataset.side].value = b.dataset.n;
        sync();
    });
    Object.values(inputs).forEach(input => input.oninput = () => {
        if (input.value.length > 2) input.value = input.value.slice(0, 2);
        if (input.value !== '' && (isNaN(parseInt(input.value, 10)) || parseInt(input.value, 10) < 0)) input.value = '';
        sync();
    });
    nextBtn.onclick = advance;
    sync();

    // Cuenta atrás por reloj real (endsAt), no por número de ticks: si el
    // móvil se duerme o la pestaña pierde el foco, el tiempo sigue corriendo.
    const ring = body.querySelector('.blind-ring');
    const fg = ring.querySelector('.fg');
    const num = ring.querySelector('.blind-ring-num');
    const totalMs = run.seconds * 1000;
    clearInterval(tick);
    const draw = () => {
        const left = Math.max(0, run.endsAt - Date.now());
        const s = Math.ceil(left / 1000);
        num.textContent = s;
        fg.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(1, left / totalMs))));
        ring.classList.toggle('is-hurry', s <= 3);
        if (left <= 0) advance();
    };
    draw();
    tick = setInterval(draw, 100);
}

function advance() {
    clearInterval(tick);
    tick = null;
    if (!run) return;
    run.idx += 1;
    // El siguiente partido tiene su tiempo completo desde ahora (si se pasa
    // antes de tiempo, no se "ahorra" para después).
    run.endsAt = Date.now() + run.seconds * 1000;
    saveRun(run);
    showMatch();
}

async function sendRun() {
    clearInterval(tick);
    tick = null;
    run.phase = 'pending_send';
    saveRun(run);

    openOverlay(weekLabel(run.weekNo));
    setProgress(run.matchIds.length, run.matchIds.length);
    modalBody().innerHTML = `<div class="blind-saving"><div class="blind-spinner"></div><p>Guardando tu apuesta…</p></div>`;

    const predictions = run.matchIds
        .map(id => ({ id, bet: run.bets[id] }))
        .filter(x => x.bet && x.bet.h !== '' && x.bet.a !== '')
        .map(x => ({ match_id: x.id, home_goals: parseInt(x.bet.h, 10), away_goals: parseInt(x.bet.a, 10) }));

    const sent = run;
    let response;
    try {
        response = await saveBlindWeek(state.sessionToken, sent.monthId, sent.weekNo, predictions, Date.now() - sent.startedAt, sent.requestId);
    } catch (err) {
        showSendError(sent, 'No se ha podido conectar con el servidor.');
        return;
    }

    if (response && response.ok) {
        setLocalWeekStatus(sent.userId, sent.monthId, sent.weekNo, 'submitted');
        if (response.test_mode) {
            // Modo prueba: no es una apuesta real, se guarda solo aquí.
            addTestPredictions(sent.userId, sent.monthId, response.confirmed_predictions || []);
        } else if (response.confirmed_predictions && response.confirmed_predictions.length) {
            state.setMyPredictionsForMonth(sent.monthId, response.confirmed_predictions);
        }
        clearRun();
        run = null;
        showSummary(sent, response.confirmed_predictions || [], response.dropped || []);
        if (!response.test_mode) refreshCoreData().catch(err => console.error('Error refrescando datos:', err));
        return;
    }

    const code = response ? response.code : '';
    if (code === 'LATE_SUBMISSION' || code === 'ALREADY_SUBMITTED') {
        setLocalWeekStatus(sent.userId, sent.monthId, sent.weekNo, code === 'LATE_SUBMISSION' ? 'rejected' : 'submitted');
        clearRun();
        run = null;
        modalBody().innerHTML = `
            <div class="blind-result">
                <h4>${code === 'LATE_SUBMISSION' ? '⛔ Apuesta no guardada' : 'Este bloque ya estaba enviado'}</h4>
                <p>${esc(response.message || '')}</p>
                <div class="blind-actions"><button type="button" class="btn btn-primary blind-grow" data-blind="close">Cerrar</button></div>
            </div>`;
        modalBody().querySelector('[data-blind="close"]').onclick = () => { closeOverlay(); repaintBettingView(); };
        refreshCoreData().catch(() => {});
        return;
    }

    if (code === 'SESSION_INVALID') {
        showSendError(sent, 'Tu sesión ha caducado. Vuelve a entrar sin cerrar esta pestaña y pulsa Reintentar.');
        return;
    }
    showSendError(sent, response && response.message ? response.message : 'Error al guardar.');
}

function showSendError(sent, message) {
    modalBody().innerHTML = `
        <div class="blind-result">
            <h4>No se ha podido enviar</h4>
            <p>${esc(message)}</p>
            <p class="blind-muted">Tus resultados siguen guardados en este navegador. Reinténtalo cuanto antes: el servidor acepta el envío solo dentro del tiempo del bloque más un pequeño margen.</p>
            <div class="blind-actions">
                <button type="button" class="btn blind-btn-ghost" data-blind="later">Cerrar</button>
                <button type="button" class="btn btn-primary blind-grow" data-blind="retry">Reintentar</button>
            </div>
        </div>`;
    modalBody().querySelector('[data-blind="retry"]').onclick = () => { run = sent; sendRun(); };
    modalBody().querySelector('[data-blind="later"]').onclick = () => { closeOverlay(); repaintBettingView(); };
}

function showSummary(sent, confirmed, dropped) {
    const byId = monthMatchesById(sent.monthId);
    const saved = {};
    confirmed.forEach(p => saved[String(p.match_id)] = p);
    const ids = sent.closedIds.concat(sent.matchIds);
    const rows = ids.map(id => {
        const m = unsealMatch(byId[id]) || { home_team: '?', away_team: '?' };
        const p = saved[id];
        const label = `${esc(m.home_team)} – ${esc(m.away_team)}`;
        return p
            ? `<li><span>${label}</span><b>${p.home_goals}-${p.away_goals}</b></li>`
            : `<li class="is-empty"><span>${label}</span><b>Sin apuesta</b></li>`;
    }).join('');
    const droppedNote = dropped.length
        ? `<p class="blind-note blind-note-warn">${dropped.length} ${dropped.length === 1 ? 'partido había cerrado' : 'partidos habían cerrado'} antes de empezar y no ${dropped.length === 1 ? 'cuenta' : 'cuentan'}.</p>`
        : '';

    modalBody().innerHTML = `
        <div class="blind-result">
            <h4>✅ ${weekLabel(sent.weekNo)} guardada</h4>
            ${droppedNote}
            <ul class="blind-summary">${rows}</ul>
            <div class="blind-actions"><button type="button" class="btn btn-primary blind-grow" data-blind="close">Cerrar</button></div>
        </div>`;
    modalBody().querySelector('[data-blind="close"]').onclick = () => { closeOverlay(); repaintBettingView(); };
}

// ==========================================
// VISTA (tarjetas de semana)
// ==========================================

export const blindBettingView = {
    // Si hay un recorrido a medias de este usuario (p. ej. se recargó la
    // página), se retoma: el tiempo ha seguido corriendo mientras tanto.
    resumePending() {
        if (!state.currentUser) return;
        if (overlay && !overlay.hidden) return; // ya está en pantalla
        const saved = loadRun();
        if (!saved || saved.userId !== state.currentUser.user_id) return;
        if (!state.monthDataById[saved.monthId]) return;
        run = saved;
        if (run.phase === 'pending_send') {
            openOverlay(weekLabel(run.weekNo));
            showSendError(run, 'El envío anterior no llegó a completarse.');
            return;
        }
        catchUp();
        showMatch();
    },

    hasActiveRun() {
        return !!(overlay && !overlay.hidden);
    },

    render(matchesContainer, statusContainer, monthId) {
        const userId = state.currentUser.user_id;
        const monthData = state.monthDataById[monthId];
        const settings = blindSettings(state.config);
        // Modo prueba: el mes está cerrado para todos menos para los admins.
        const testMode = isBlindTestMonth(state.getSelectedMonthObj());
        const isAdmin = state.isAdmin();
        const canBet = testMode ? isAdmin : state.canBet();
        const { weeks, unassigned } = groupBlindWeeks(monthData ? monthData.matches : [], settings);

        const myPreds = {};
        (testMode ? getTestPredictions(userId, monthId) : state.getMyPredictionsForMonth(monthId))
            .forEach(p => myPreds[String(p.match_id)] = p);
        const results = {};
        (monthData ? monthData.results : []).forEach(r => results[String(r.match_id)] = r);
        const savedRun = loadRun();

        const submittedWeeks = weeks.filter(w => finalWeekStatus(monthData, userId, monthId, w.no) === 'submitted').length;
        statusContainer.innerHTML = `
            <span class="badge ${submittedWeeks === weeks.length && weeks.length ? 'badge-success' : submittedWeeks ? 'badge-warning' : 'blind-badge-neutral'}">${submittedWeeks}/${weeks.length} semanas apostadas</span>
            <p class="blind-muted" style="margin-top: 8px;">Cada semana se desbloquea una sola vez. Los partidos no se ven hasta que la abres y tendrás ${settings.seconds_per_match} segundos por partido.</p>
            ${testMode && isAdmin ? `<div class="blind-note blind-note-test" style="margin-top: 10px;">🧪 <strong>Modo prueba.</strong> Solo los admins pueden desbloquear este mes. Lo que envíes no cuenta como apuesta y se puede borrar desde Admin → "Borrar pruebas".</div>` : ''}
            ${testMode && !isAdmin ? `<div style="margin-top: 10px;"><span class="badge badge-danger">Este mes todavía no está disponible</span></div>` : ''}
            ${!testMode && !canBet ? `<div style="margin-top: 10px;"><span class="badge badge-danger">La porra está cerrada</span></div>` : ''}`;

        if (weeks.length === 0) {
            matchesContainer.innerHTML = `<p class="blind-muted">Todavía no hay partidos para este mes.</p>`;
            return;
        }

        const cards = weeks.map(w => this.renderWeekCard(w, { userId, monthId, monthData, settings, canBet, myPreds, results, savedRun })).join('');
        const unassignedNote = unassigned.length
            ? `<p class="blind-muted" style="margin-top: 1rem;">Hay ${unassigned.length} partido(s) sin semana asignada.</p>`
            : '';
        matchesContainer.innerHTML = `<div class="blind-weeks-grid">${cards}</div>${unassignedNote}${this.renderBetsDetail(weeks, myPreds, results)}`;

        // La "i" de la descripción en el detalle de lo apostado. Solo hay
        // botón en partidos ya apostados, así que no destapa nada nuevo.
        const betMatches = weeks.flatMap(w => w.matches)
            .filter(raw => myPreds[String(raw.match_id)])
            .map(raw => unsealMatch(raw));
        bindMatchInfo(matchesContainer, betMatches);

        matchesContainer.querySelectorAll('[data-blind-open]').forEach(btn => {
            const week = weeks.find(w => w.no === Number(btn.dataset.blindOpen));
            btn.addEventListener('click', () => {
                const startedElsewhere = finalWeekStatus(monthData, userId, monthId, week.no) === 'started';
                showIntro(monthId, week, settings, startedElsewhere);
            });
        });
        matchesContainer.querySelectorAll('[data-blind-resume]').forEach(btn => {
            btn.addEventListener('click', () => this.resumePending());
        });
    },

    // Detalle de lo ya apostado, con la tarjeta de siempre en solo lectura
    // (resultado real y puntos por partido). Solo salen los partidos que el
    // usuario apostó: los demás siguen sin enseñarse hasta que cierren.
    renderBetsDetail(weeks, myPreds, results) {
        const groups = weeks.map(w => {
            const cards = w.matches
                .filter(raw => myPreds[String(raw.match_id)])
                .map(raw => {
                    const m = unsealMatch(raw);
                    return matchCardHtml(m, myPreds[String(m.match_id)], results[String(m.match_id)], state.scoringRules, { locked: true });
                }).join('');
            return cards
                ? `<h4 class="blind-detail-week">${weekLabel(w.no)}</h4><div class="betting-matches-grid">${cards}</div>`
                : '';
        }).join('');
        return groups ? `<div class="blind-detail"><h3 class="blind-detail-title">Tus apuestas</h3>${groups}</div>` : '';
    },

    renderWeekCard(week, ctx) {
        const { userId, monthId, monthData, settings, canBet, myPreds, results, savedRun } = ctx;
        const status = finalWeekStatus(monthData, userId, monthId, week.no);
        const total = week.matches.length;
        const label = weekLabel(week.no);

        if (status === 'submitted') {
            const items = week.matches.map(raw => {
                const m = unsealMatch(raw);
                const p = myPreds[String(m.match_id)];
                const r = results[String(m.match_id)];
                const score = scorePrediction(p, r, state.scoringRules);
                const rStatus = r ? String(r.status || '').toLowerCase().trim() : '';
                const realOk = r && rStatus !== 'cancelled' && rStatus !== 'cancelado'
                    && r.home_goals !== '' && r.away_goals !== '' && r.home_goals !== undefined && r.away_goals !== undefined;
                const extra = realOk
                    ? `<small class="blind-mini-real">real ${esc(r.home_goals)}-${esc(r.away_goals)}${score.computable ? ` · +${score.points}` : ''}</small>`
                    : '';
                const bet = p ? `${esc(p.home_goals)}-${esc(p.away_goals)}` : '– –';
                return `<li><span>${esc(m.home_team)} – ${esc(m.away_team)}${extra}</span><b class="${p ? '' : 'is-empty'}">${bet}</b></li>`;
            }).join('');
            return `
                <div class="blind-week-card is-done">
                    <span class="blind-ribbon">Apostada</span>
                    <div class="blind-week-label">${label}</div>
                    <ul class="blind-mini-bets">${items}</ul>
                </div>`;
        }

        if (status === 'rejected') {
            return `
                <div class="blind-week-card is-closed">
                    <span class="blind-ribbon">Rechazada</span>
                    <div class="blind-week-label">${label}</div>
                    <p class="blind-muted blind-push">El envío llegó fuera de tiempo y no se guardó. El administrador lo revisará.</p>
                </div>`;
        }

        const myRun = savedRun && savedRun.userId === userId && savedRun.monthId === monthId && savedRun.weekNo === week.no;
        if (myRun) {
            const pending = savedRun.phase === 'pending_send';
            return `
                <div class="blind-week-card is-available">
                    <span class="blind-ribbon">${pending ? 'Sin enviar' : 'En curso'}</span>
                    <div class="blind-week-lock">⏱️</div>
                    <div class="blind-week-label">${label}</div>
                    <p class="blind-week-meta">${pending ? 'Tu apuesta no llegó a enviarse.' : 'Tienes este bloque a medias. El tiempo sigue corriendo.'}</p>
                    <button type="button" class="btn btn-primary blind-push" data-blind-resume="${week.no}">${pending ? 'Reintentar envío' : 'Continuar'}</button>
                </div>`;
        }

        const now = Date.now();
        const open = week.matches.filter(m => isBlindMatchOpen(m, settings, now));
        const locks = week.matches.map(m => blindLockMs(m, settings)).filter(x => x !== null);
        const firstLock = locks.length ? Math.min(...locks) : null;

        if (!canBet && open.length > 0) {
            return `
                <div class="blind-week-card is-closed">
                    <span class="blind-ribbon">Próximamente</span>
                    <div class="blind-week-lock">🔒</div>
                    <div class="blind-week-label">${label}</div>
                    <p class="blind-week-meta">${total} ${total === 1 ? 'partido' : 'partidos'}</p>
                    <p class="blind-muted blind-push">Todavía no se puede desbloquear.</p>
                </div>`;
        }

        if (!canBet || open.length === 0) {
            return `
                <div class="blind-week-card is-closed">
                    <span class="blind-ribbon">Cerrada</span>
                    <div class="blind-week-label">${label}</div>
                    <p class="blind-week-meta">${total} ${total === 1 ? 'partido' : 'partidos'}</p>
                    ${firstLock ? `<div class="blind-week-deadline">Cerró el<strong>${fmtDeadline(firstLock)}</strong></div>` : ''}
                    <p class="blind-muted blind-push">${canBet ? 'No la desbloqueaste a tiempo.' : 'La porra está cerrada.'}</p>
                </div>`;
        }

        const secs = open.length * settings.seconds_per_match;
        const elsewhere = status === 'started'
            ? `<p class="blind-week-warn">Empezada en otro dispositivo</p>` : '';

        if (open.length === total) {
            return `
                <div class="blind-week-card is-available">
                    <span class="blind-ribbon">Disponible</span>
                    <div class="blind-week-lock">🔒</div>
                    <div class="blind-week-label">${label}</div>
                    <p class="blind-week-meta">${total} ${total === 1 ? 'partido' : 'partidos'} · ${secs} s en total</p>
                    ${firstLock ? `<div class="blind-week-deadline">Apuesta hasta<strong>${fmtDeadline(firstLock)}</strong></div>
                    <div class="blind-week-countdown">${timeLeftText(firstLock)}</div>` : ''}
                    ${elsewhere}
                    <button type="button" class="btn btn-primary blind-push" data-blind-open="${week.no}">Desbloquear ${label.toLowerCase()}</button>
                </div>`;
        }

        const nextLocks = open.map(m => blindLockMs(m, settings)).filter(x => x !== null);
        const nextLock = nextLocks.length ? Math.min(...nextLocks) : null;
        return `
            <div class="blind-week-card is-partial">
                <span class="blind-ribbon">Parcial</span>
                <div class="blind-week-lock">🔓</div>
                <div class="blind-week-label">${label}</div>
                <p class="blind-week-meta">Quedan <strong>${open.length} de ${total}</strong> partidos · ${secs} s</p>
                ${nextLock ? `<div class="blind-week-deadline">Siguiente partido cierra<strong>${fmtDeadline(nextLock)}</strong></div>
                <div class="blind-week-countdown">${timeLeftText(nextLock)} para apostar ${open.length}</div>` : ''}
                ${elsewhere}
                <button type="button" class="btn btn-primary blind-push" data-blind-open="${week.no}">Desbloquear (${open.length} ${open.length === 1 ? 'partido' : 'partidos'})</button>
            </div>`;
    }
};
