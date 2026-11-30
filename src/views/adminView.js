import { state } from '../state.js';
import { adminGetMonths, adminGetMonthMatches, adminSaveResults, adminSetMonthStatus, adminGetBlindReport, adminResetBlindTests, refreshCoreData } from '../api.js';
import { isBlindMonth, clearLocalBlindMonth } from '../utils/blind.js';
import { showToast, htmlToElements, empty } from '../utils/dom.js';
import { formatDate } from '../utils/dates.js';

export const adminView = {
    adminToken: null,
    months: [],
    matches: [],
    results: [],

    render() {
        if (!this.adminToken) {
            return `
                <div class="card" style="text-align: center; padding: 4rem 2rem;">
                    <span style="font-size: 4rem; display: block; margin-bottom: 1rem;">⚙️</span>
                    <h2 style="color: var(--accent-secondary); margin-bottom: 1rem;">Panel de Administración</h2>
                    <form id="admin-login-form" style="max-width: 300px; margin: 0 auto;">
                        <div class="form-group">
                            <label class="form-label" for="admin-token-input">Código de administración:</label>
                            <input type="password" id="admin-token-input" class="form-input" required>
                        </div>
                        <button type="submit" class="btn btn-primary" id="btn-admin-login" style="width: 100%;">Entrar</button>
                    </form>
                </div>
            `;
        }

        const monthsHtml = this.months.map(m => `<option value="${m.month_id}">${m.title}</option>`).join('');

        return `
            <div class="card">
                <h2 class="card-title">⚙️ Administración</h2>
                
                <div class="form-group" style="max-width: 400px;">
                    <label class="form-label" for="admin-month-select">Seleccionar mes:</label>
                    <select id="admin-month-select" class="form-select">
                        <option value="">-- Elige un mes --</option>
                        ${monthsHtml}
                    </select>
                </div>

                <div id="admin-month-actions" style="display: none; margin-bottom: 1.5rem; padding: 1rem; background: var(--bg-dark); border-radius: var(--border-radius);">
                    <h3 style="margin-top: 0; font-size: 1.1rem;">Estado del mes: <span id="admin-month-status-badge"></span></h3>
                    <div style="margin-top: 1rem; display: flex; gap: 10px;">
                        <button id="btn-admin-open" class="btn btn-primary">Abrir Porra</button>
                        <button id="btn-admin-lock" class="btn btn-secondary">Cerrar Porra</button>
                    </div>
                </div>

                <div id="admin-matches-container">
                    <!-- Matches will be loaded here -->
                </div>

                <!-- Solo en meses con desbloqueo semanal (bet_mode = blind) -->
                <div id="admin-blind-report" class="blind-admin-report"></div>
            </div>
        `;
    },

    mount(container) {
        if (!this.adminToken) {
            const loginForm = container.querySelector('#admin-login-form');
            if (loginForm) {
                loginForm.addEventListener('submit', async (e) => {
                    e.preventDefault();
                    const btn = container.querySelector('#btn-admin-login');
                    btn.disabled = true;
                    btn.textContent = 'Verificando...';

                    const tokenInput = container.querySelector('#admin-token-input').value;
                    try {
                        const response = await adminGetMonths(tokenInput);
                        if (response.ok) {
                            this.adminToken = tokenInput;
                            this.months = response.months;
                            container.innerHTML = this.render();
                            this.mount(container);
                            
                            const select = container.querySelector('#admin-month-select');
                            if (response.active_month_id) {
                                select.value = response.active_month_id;
                                this.handleMonthChange(response.active_month_id, container);
                            }
                        } else {
                            showToast(response.message || 'Código incorrecto', 'error');
                            btn.disabled = false;
                            btn.textContent = 'Entrar';
                        }
                    } catch (err) {
                        showToast('Error de conexión', 'error');
                        btn.disabled = false;
                        btn.textContent = 'Entrar';
                    }
                });
            }
            return;
        }

        const select = container.querySelector('#admin-month-select');
        select.addEventListener('change', (e) => {
            this.handleMonthChange(e.target.value, container);
        });

        const btnOpen = container.querySelector('#btn-admin-open');
        const btnLock = container.querySelector('#btn-admin-lock');

        btnOpen.addEventListener('click', () => this.handleStatusChange('open', container));
        btnLock.addEventListener('click', () => this.handleStatusChange('locked', container));
    },

    async handleMonthChange(monthId, container) {
        const matchesContainer = container.querySelector('#admin-matches-container');
        const actionsContainer = container.querySelector('#admin-month-actions');
        
        empty(matchesContainer);
        const blindContainer = container.querySelector('#admin-blind-report');
        if (blindContainer) empty(blindContainer);
        if (!monthId) {
            actionsContainer.style.display = 'none';
            return;
        }

        const month = this.months.find(m => m.month_id === monthId);
        if (month) {
            actionsContainer.style.display = 'block';
            const badge = container.querySelector('#admin-month-status-badge');
            badge.textContent = month.status.toUpperCase();
            if (month.status === 'open') {
                badge.className = 'badge badge-success';
            } else {
                badge.className = 'badge badge-danger';
            }
        }

        matchesContainer.innerHTML = '<div style="text-align: center; padding: 2rem;">⏳ Cargando partidos...</div>';

        try {
            const response = await adminGetMonthMatches(this.adminToken, monthId);
            if (response.ok) {
                this.matches = response.matches;
                this.results = response.results || [];
                this.renderMatchesForm(monthId, container);
                if (isBlindMonth(month)) this.loadBlindReport(monthId, container);
            } else {
                showToast(response.message || 'Error al cargar partidos', 'error');
                empty(matchesContainer);
            }
        } catch (err) {
            showToast('Error de conexión', 'error');
            empty(matchesContainer);
        }
    },

    // Avisos del desbloqueo semanal: quién abrió cada bloque, cuándo lo envió
    // y si hubo algo raro (ver Ciego.gs).
    async loadBlindReport(monthId, container) {
        const box = container.querySelector('#admin-blind-report');
        if (!box) return;
        box.innerHTML = '<p class="blind-muted">⏳ Cargando avisos del desbloqueo semanal...</p>';
        try {
            const response = await adminGetBlindReport(this.adminToken, monthId);
            if (container.querySelector('#admin-month-select').value !== monthId) return;
            if (!response.ok) {
                box.innerHTML = `<p class="blind-muted">No se pudieron cargar los avisos: ${response.message || 'error'}</p>`;
                return;
            }
            box.innerHTML = this.renderBlindReport(response);
            const resetBtn = box.querySelector('[data-blind-reset]');
            if (resetBtn) resetBtn.addEventListener('click', () => this.resetBlindTests(monthId, container));
        } catch (err) {
            box.innerHTML = '<p class="blind-muted">No se pudieron cargar los avisos (error de conexión).</p>';
        }
    },

    async resetBlindTests(monthId, container) {
        if (!window.confirm('¿Borrar todas las pruebas de este mes? Solo afecta a la hoja Week_Unlocks_Test; las apuestas reales no se tocan.')) return;
        try {
            const response = await adminResetBlindTests(this.adminToken, monthId);
            if (!response.ok) {
                showToast(response.message || 'No se pudieron borrar las pruebas', 'error');
                return;
            }
            clearLocalBlindMonth(monthId);
            showToast(`Pruebas borradas (${response.deleted || 0} filas).`);
            this.loadBlindReport(monthId, container);
        } catch (err) {
            showToast('Error de conexión', 'error');
        }
    },

    renderBlindReport(data) {
        const esc = v => String(v === null || v === undefined ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const FLAGS = {
            ENVIO_TARDE: ['blind-flag-late', 'Envío tarde (rechazado)'],
            SIN_INICIO: ['blind-flag-nostart', 'Sin aviso de inicio'],
            INICIO_REPETIDO: ['blind-flag-repeat', 'Abierto varias veces']
        };
        const STATUS = { started: 'Empezado, sin enviar', submitted: 'Enviado', rejected: 'Rechazado' };
        const rows = data.rows || [];
        const flagged = rows.filter(r => r.flag).length;

        const body = rows.map(r => {
            const flags = String(r.flag || '').split(',').filter(Boolean).map(f => {
                const [cls, text] = FLAGS[f] || ['blind-flag-repeat', f];
                return `<span class="blind-flag ${cls}">${esc(text)}</span>`;
            }).join('');
            return `
                <tr class="${r.flag ? 'is-flagged' : ''}">
                    <td>${esc(r.display_name)}</td>
                    <td>${esc(r.week_no)}</td>
                    <td>${esc(STATUS[r.status] || r.status)}</td>
                    <td>${flags || '—'}${r.flag_details ? `<div class="blind-muted" style="font-size:0.75rem">${esc(r.flag_details)}</div>` : ''}</td>
                    <td>${r.started_at ? esc(formatDate(r.started_at)) : '—'}</td>
                    <td>${r.submitted_at ? esc(formatDate(r.submitted_at)) : '—'}</td>
                    <td>${r.elapsed_seconds !== null && r.elapsed_seconds !== undefined ? esc(r.elapsed_seconds) + ' s' : '—'}</td>
                    <td>${esc(r.start_count)}</td>
                </tr>`;
        }).join('');

        const s = data.settings || {};
        return `
            <h3>Avisos del desbloqueo semanal ${data.test_mode ? '<span class="badge badge-warning">Modo prueba</span>' : ''} ${flagged ? `<span class="badge badge-danger">${flagged} con aviso</span>` : ''}</h3>
            ${data.test_mode ? `<p class="blind-muted">Este mes está en pruebas: solo los admins pueden desbloquearlo y lo que envían no cuenta. Para abrirlo a todos, vacía <code>test_mode</code> en la hoja Months y pulsa "Abrir Porra".</p>
            <button type="button" class="btn blind-btn-ghost" data-blind-reset style="margin: 0.5rem 0 1rem;">🧹 Borrar pruebas de este mes</button>` : ''}
            <p class="blind-muted">${s.seconds_per_match} s por partido · cierre ${s.lock_offset_minutes} min antes de cada partido · margen de envío ${s.submit_margin_seconds} s.</p>
            ${rows.length === 0 ? '<p class="blind-muted">Nadie ha abierto todavía ningún bloque de este mes.</p>' : `
            <div class="table-container">
                <table>
                    <thead><tr><th>Usuario</th><th>Sem.</th><th>Estado</th><th>Aviso</th><th>Inicio</th><th>Envío</th><th>Tiempo</th><th>Intentos</th></tr></thead>
                    <tbody>${body}</tbody>
                </table>
            </div>`}`;
    },

    async handleStatusChange(status, container) {
        const monthId = container.querySelector('#admin-month-select').value;
        if (!monthId) return;

        try {
            const response = await adminSetMonthStatus(this.adminToken, monthId, status);
            if (response.ok) {
                showToast(response.message || `Estado actualizado a ${status}`);
                const month = this.months.find(m => m.month_id === monthId);
                if (month) month.status = status;
                
                const badge = container.querySelector('#admin-month-status-badge');
                badge.textContent = status.toUpperCase();
                badge.className = status === 'open' ? 'badge badge-success' : 'badge badge-danger';
                
                await refreshCoreData();
            } else {
                showToast(response.message || 'Error al actualizar', 'error');
            }
        } catch (err) {
            showToast('Error de conexión', 'error');
        }
    },

    renderMatchesForm(monthId, container) {
        const matchesContainer = container.querySelector('#admin-matches-container');
        
        let formHtml = `<form id="admin-results-form">`;
        
        const resultMap = {};
        this.results.forEach(r => resultMap[r.match_id] = r);

        this.matches.forEach(match => {
            const res = resultMap[match.match_id];
            const hg = res && res.home_goals !== undefined && res.home_goals !== null ? res.home_goals : '';
            const ag = res && res.away_goals !== undefined && res.away_goals !== null ? res.away_goals : '';
            const status = res && res.status ? res.status : 'pending';

            formHtml += `
                <div class="match-bet-row" style="background: var(--bg-dark);">
                    <div class="match-info">
                        <div class="match-meta">
                            <span>${match.competition} - ${formatDate(match.kickoff_at)}</span>
                        </div>
                        <div class="match-teams">${match.home_team} vs ${match.away_team}</div>
                    </div>
                    <div class="match-inputs" style="flex-wrap: wrap; gap: 10px; justify-content: flex-end;">
                        <input type="number" min="0" max="20" class="form-input goal-input" data-match="${match.match_id}" data-team="home" value="${hg}" placeholder="-" style="width: 60px;">
                        <span class="divider">-</span>
                        <input type="number" min="0" max="20" class="form-input goal-input" data-match="${match.match_id}" data-team="away" value="${ag}" placeholder="-" style="width: 60px;">
                        
                        <select class="form-select" data-match="${match.match_id}" data-field="status" style="width: 120px; padding: 0.3rem;">
                            <option value="pending" ${status === 'pending' ? 'selected' : ''}>Pending</option>
                            <option value="final" ${status === 'final' || status === 'finished' || status === 'finalized' ? 'selected' : ''}>Final</option>
                            <option value="cancelled" ${status === 'cancelled' ? 'selected' : ''}>Cancelled</option>
                        </select>
                    </div>
                </div>
            `;
        });

        formHtml += `
            <div style="margin-top: 1.5rem; text-align: right;">
                <button type="submit" class="btn btn-primary" id="btn-admin-save">Guardar Resultados</button>
            </div>
        </form>`;

        matchesContainer.innerHTML = formHtml;

        const form = container.querySelector('#admin-results-form');
        form.addEventListener('submit', (e) => this.handleSubmitResults(e, monthId, container));
    },

    async handleSubmitResults(e, monthId, container) {
        e.preventDefault();
        
        const btn = document.getElementById('btn-admin-save');
        btn.disabled = true;
        btn.textContent = 'Guardando...';

        try {
            const resultsToSave = [];
            this.matches.forEach(m => {
                const homeInput = document.querySelector(`input[data-match="${m.match_id}"][data-team="home"]`);
                const awayInput = document.querySelector(`input[data-match="${m.match_id}"][data-team="away"]`);
                const statusSelect = document.querySelector(`select[data-match="${m.match_id}"][data-field="status"]`);
                
                resultsToSave.push({
                    match_id: m.match_id,
                    home_goals: homeInput.value,
                    away_goals: awayInput.value,
                    status: statusSelect.value
                });
            });

            const response = await adminSaveResults(this.adminToken, monthId, resultsToSave);
            
            if (response.ok) {
                showToast(response.message || 'Resultados guardados correctamente');
                
                await refreshCoreData();
                
                this.handleMonthChange(monthId, container);
            } else {
                showToast(response.message || 'Error al guardar', 'error');
                btn.disabled = false;
                btn.textContent = 'Guardar Resultados';
            }

        } catch (error) {
            showToast('Error de conexión', 'error');
            btn.disabled = false;
            btn.textContent = 'Guardar Resultados';
        }
    }
};
