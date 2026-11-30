import { formatDate } from '../utils/dates.js';
import { scorePrediction } from '../scoring.js';

// Tarjeta de un partido en "Mis apuestas": equipos, resultado real en gris,
// la apuesta del usuario y, si ya hay resultado final, los puntos ganados.
// La usan la vista de siempre (partido a partido) y, en solo lectura, la de
// desbloqueo semanal para enseñar lo ya apostado.
//
// opts.locked   → casillas desactivadas.
// opts.showInfo → botón "i" con la descripción (la vista de siempre lo engancha).
export function matchCardHtml(match, pred, realResult, scoringRules, opts = {}) {
    const { locked = false, showInfo = true } = opts;
    const hg = pred && pred.home_goals !== undefined && pred.home_goals !== null ? pred.home_goals : '';
    const ag = pred && pred.away_goals !== undefined && pred.away_goals !== null ? pred.away_goals : '';
    const cardStateClass = pred ? 'is-saved' : 'is-pending';
    const ribbonText = pred ? 'Guardado' : 'Pendiente';

    let realHome = '–';
    let realAway = '–';
    let isCancelled = false;
    if (realResult) {
        const statusLower = String(realResult.status || '').toLowerCase().trim();
        isCancelled = statusLower === 'cancelled' || statusLower === 'cancelado';
        if (!isCancelled && realResult.home_goals !== '' && realResult.away_goals !== '') {
            realHome = realResult.home_goals;
            realAway = realResult.away_goals;
        }
    }

    const homeChip = isCancelled
        ? `<span class="betting-match-real-chip is-cancelled">Cancelado</span>`
        : `<span class="betting-match-real-chip tab-num">${realHome}</span>`;
    const awayChip = isCancelled
        ? `<span class="betting-match-real-chip is-cancelled">Cancelado</span>`
        : `<span class="betting-match-real-chip tab-num">${realAway}</span>`;

    // Solo hay puntos que mostrar si el partido ya tiene resultado
    // final: scorePrediction ya devuelve computable=false para
    // partidos pendientes/cancelados o sin apuesta guardada.
    const scoreResult = scorePrediction(pred, realResult, scoringRules);
    const pointsBadge = scoreResult.computable
        ? `<div class="betting-match-points-badge" title="Puntos conseguidos en este partido">+${scoreResult.points}</div>`
        : '';

    // La descripción viene de la columna `description` de la hoja
    // Matches. El texto no se mete en el HTML: se lee del partido al
    // abrir la ventanita (ver bindMatchInfo), así no hay que escaparlo.
    const infoBtn = showInfo && String(match.description || '').trim()
        ? `<button type="button" class="betting-match-info-btn" data-match-info="${match.match_id}" aria-label="Información del partido ${match.home_team} - ${match.away_team}" aria-expanded="false">i</button>`
        : '';

    return `
        <div class="betting-match-card ${cardStateClass}">
            ${pointsBadge}
            <div class="betting-match-ribbon" title="${ribbonText === 'Guardado' ? 'Apuesta guardada' : 'Apuesta pendiente'}">${ribbonText}</div>
            ${infoBtn}
            <div class="betting-match-comp-line"><span class="betting-match-comp">${match.competition}</span> · <span class="betting-match-horario">${formatDate(match.kickoff_at)}</span></div>
            <div class="betting-match-split">
                <div class="betting-match-team-name">${match.home_team}</div>
                <div class="betting-match-team-name">${match.away_team}</div>
                <div class="betting-match-results">
                    ${homeChip}
                    <input type="number" min="0" max="20" class="betting-match-bet-input" data-match="${match.match_id}" data-team="home" value="${hg}" ${locked ? 'disabled' : ''} aria-label="Tu apuesta, goles de ${match.home_team}">
                </div>
                <div class="betting-match-results">
                    ${awayChip}
                    <input type="number" min="0" max="20" class="betting-match-bet-input" data-match="${match.match_id}" data-team="away" value="${ag}" ${locked ? 'disabled' : ''} aria-label="Tu apuesta, goles de ${match.away_team}">
                </div>
            </div>
        </div>
    `;
}

// Estado de la ventanita de información (una sola para toda la vista).
// `anchor` es la "i" que la abrió y `fromHover` distingue si se abrió al pasar
// el ratón (se cierra al salir) o con un clic/toque (se queda abierta).
let infoPopover = null;

function getInfoPopover() {
    if (infoPopover) return infoPopover;

    const el = document.createElement('div');
    el.className = 'match-info-popover';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    document.body.appendChild(el);
    infoPopover = { el, anchor: null, fromHover: false, get hidden() { return el.hidden; } };

    // Listeners globales, registrados una única vez: cualquier clic fuera,
    // Escape, scroll o cambio de tamaño cierra la ventanita.
    document.addEventListener('click', (e) => {
        if (!el.hidden && !el.contains(e.target)) hideInfoPopover();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hideInfoPopover();
    });
    window.addEventListener('scroll', hideInfoPopover, true);
    window.addEventListener('resize', hideInfoPopover);

    return infoPopover;
}

function showInfoPopover(anchor, text, fromHover) {
    const popover = getInfoPopover();
    const { el } = popover;
    if (popover.anchor && popover.anchor !== anchor) {
        popover.anchor.setAttribute('aria-expanded', 'false');
    }

    el.textContent = text;
    el.hidden = false;
    popover.anchor = anchor;
    popover.fromHover = fromHover;
    anchor.setAttribute('aria-expanded', 'true');

    // Debajo de la "i", alineada a su borde derecho y sin salirse de la
    // pantalla; si no cabe debajo, se abre hacia arriba.
    const margin = 8;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = Math.min(r.right - w, window.innerWidth - w - margin);
    left = Math.max(margin, left);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - margin) top = Math.max(margin, r.top - h - 6);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
}

function hideInfoPopover() {
    if (!infoPopover || infoPopover.el.hidden) return;
    infoPopover.el.hidden = true;
    if (infoPopover.anchor) infoPopover.anchor.setAttribute('aria-expanded', 'false');
    infoPopover.anchor = null;
    infoPopover.fromHover = false;
}

// Ventanita con la descripción del partido. Es un único elemento en
// <body> con position: fixed, porque la tarjeta tiene overflow: hidden y
// la recortaría. En ordenador se abre al pasar el ratón; en móvil (sin
// hover) se abre y cierra al tocar la "i".
export function bindMatchInfo(matchesContainer, matches) {
    const byId = {};
    matches.forEach(m => byId[m.match_id] = m);

    const popover = getInfoPopover();
    const canHover = window.matchMedia('(hover: hover)').matches;

    matchesContainer.querySelectorAll('.betting-match-info-btn').forEach(btn => {
        const match = byId[btn.getAttribute('data-match-info')];
        if (!match) return;
        const text = String(match.description || '').trim();

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (popover.anchor === btn && !popover.hidden && !popover.fromHover) {
                hideInfoPopover();
            } else {
                showInfoPopover(btn, text, false);
            }
        });

        if (canHover) {
            btn.addEventListener('mouseenter', () => {
                if (popover.hidden) showInfoPopover(btn, text, true);
            });
            btn.addEventListener('mouseleave', () => {
                if (popover.fromHover) hideInfoPopover();
            });
        }
    });
}
