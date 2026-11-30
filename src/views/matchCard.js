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
