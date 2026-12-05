import {
  getSession,
  onAuthStateChange,
  signInWithEmail,
  signUpWithEmail,
  signOut,
  fetchWorkspaceData,
  createCut,
  updateCut,
  deleteCut,
  addWeightLog,
  deleteWeightLog,
  hangFridgeCutInChamber,
  moveCutBetweenChambers,
  pullCutToFridge,
  completeCut,
  restoreCutToActive,
  createCutBatch,
} from './core/api.js?v=batch-cuts';
import {
  pad2,
  formatShortSlashedDate,
  parseIsoDateOnly,
  parseDateFlexible,
  todayIsoDate,
  formatOffsetIsoDate,
  formatCureMethodName,
  normalizeFridgeStatus,
  normalizeCutSilhouette,
  getLatestCutWeight,
  isInitialWeightLog,
  computeCutMetrics,
  computeFridgeScheduleInfo,
  computeFermentationInfo,
  getProgressTone,
  getFermentationStart,
} from './core/curingMath.js?v=card-visual-audit';
import {
  CUT_ARTWORK_OPTIONS,
  CUT_PRESET_GROUPS,
  getCutArtwork,
  getExplicitCutArtwork,
} from './core/cutArtwork.js?v=chamber-summary';
import { bindVoiceAssistant } from './core/voiceAssistant.js?v=voice-followups';
import { bindChamberSettings } from './core/chamberSettings.js?v=workspace-notifications';
import { bindCalendar } from './core/calendar.js?v=time-wheels';
import { bindQuickTour } from './core/quickTour.js';
import { bindChamberView } from './core/chamberView.js';
import { bindNotifications } from './core/notifications.js?v=clear-alerts';
import { exportWorkspace } from './core/workspaceExport.js';
import { bindRecipeTools } from './core/recipes.js?v=full-recipe-catalog';

let chamberSettings;
let notifications;
let quickTour;
let chamberView;
let recipeTools;

const CHAMBERS_ORDER = ['fridge', 'curing', 'fermentation', 'completed'];

const RING_COLORS = {
  sky: '#fb8a32',
  teal: '#f4b73e',
  amber: '#b4cf4d',
  emerald: '#42ce87',
  rose: '#f35459',
};

const state = {
  session: null,
  authInProgress: false,
  chambers: [],
  cuts: [],
  activeTab: 'fridge',
  summarySort: {},
  chamberSlideDir: 0,
  selectedCutId: '',
  holdState: null,
  drag: null,
  chamberSwipe: null,
  sheetSwipe: null,
  addModalSwipe: null,
  fabSwipe: null,
  suppressClickUntil: 0,
  edgeTimer: null,
  edgeDir: 0,
  toastTimer: null,
  sheetCloseTimer: null,
  addModalCloseTimer: null,
};

function computeVisualDimensions(cut) {
  const silhouette = normalizeCutSilhouette(cut?.cut_type, cut?.name);
  const weightRef = Math.max(150, Number(cut?.start_weight_g || cut?.current_weight_g || cut?.green_weight_g || 500));
  const weightNorm = Math.min(1, Math.max(0, (weightRef - 250) / 2250));
  const scale = 0.8 + weightNorm * 0.34;

  const { artwork, width, height } = getCutArtwork(silhouette, cut?.name, cut?.cut_type);
  return {
    artwork,
    widthPx: Math.round(width * scale),
    heightPx: Math.round(height * scale),
  };
}

function cutArtworkUrl(artwork) {
  if (artwork === 'chorizo') return './cuts/chorizo.svg?v=rope-attachment';
  const version = artwork === 'pork_leg' || artwork === 'pork_leg_bone_in' ? '?v=pork-leg' : '';
  return `./cuts/${artwork}.svg${version}`;
}

function renderCutArtwork(artwork, width, height, className = '') {
  return `<img class="cut-artwork ${className}" src="${cutArtworkUrl(artwork)}" width="${width}" height="${height}" alt="" draggable="false">`;
}

function formatShortDate(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1].slice(-2)}`;
  return String(isoStr).slice(0, 8);
}

function fridgePillTone(cut) {
  const raw = String(cut?.sheet_status || '').toLowerCase();
  if (raw.includes('post') || raw.includes('done') || raw.includes('finish')) return 'emerald';
  if (raw.includes('ferment')) return 'rose';
  if (raw.includes('mid') || raw.includes('cure') && !raw.includes('eq')) return 'amber';
  return 'sky';
}

function getCutStageTone(cut, m, ferment = null) {
  if (ferment) return ferment.tone;
  const maxPct = m.lossMax > 0 ? m.lossMax : Number(cut?.target_max_pct) || 35;
  const loss = Number(m?.lossPct) || 0;

  if (loss > maxPct) return 'rose';
  return getProgressTone(computeCompletionPct(cut, m));
}

function computeCompletionPct(cut, m, ferment = null) {
  if (ferment) {
    return Math.floor(Math.min(100, Math.max(0, Number(ferment.progressPct) || 0)));
  }
  const minPct = m.lossMin > 0 ? m.lossMin : Number(cut?.target_min_pct) || 30;
  const loss = Math.max(0, Number(m?.lossPct) || 0);
  if (minPct <= 0) return 0;
  return Math.floor(Math.min(100, (loss / minPct) * 100));
}

function renderProgressRing(pct, color = 'sky', label = '') {
  const r = 13;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, Number(pct) || 0));
  const offset = c - (clamped / 100) * c;
  const stroke = RING_COLORS[color] || RING_COLORS.sky;

  return `
    <div class="ring-overlay" style="--ring-accent:${stroke}" aria-hidden="true">
      <svg class="ring-svg" viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="${r}" fill="rgba(11,14,20,0.88)" stroke="rgba(255,255,255,0.16)" stroke-width="2.25"/>
        <circle cx="16" cy="16" r="${r}" fill="none" stroke="${stroke}" stroke-width="2.25"
          stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"/>
      </svg>
      ${label ? `<span class="ring-label">${label}</span>` : ''}
    </div>
  `;
}

function renderHangingStage(cut, completionPct, ringColor) {
  const dim = computeVisualDimensions(cut);
  return `
    <div class="cut-stage-box cut-stage-box--hanging">
      <div class="cut-visual-wrap" data-artwork="${dim.artwork}" style="--art-height:${dim.heightPx}px">
        <div class="hanger-stack" aria-hidden="true">
          <div class="hook-loop"></div>
          <div class="hook-line"></div>
        </div>
        ${renderCutArtwork(dim.artwork, dim.widthPx, dim.heightPx)}
        ${renderProgressRing(completionPct, ringColor, `${completionPct}%`)}
      </div>
    </div>
  `;
}

function renderCompletedStage(cut) {
  const { artwork, widthPx, heightPx } = computeVisualDimensions(cut);
  return `
    <div class="cut-stage-box cut-stage-box--completed" aria-hidden="true">
      <div class="completed-cut-rest" style="width:${heightPx}px;height:${widthPx}px;">
        ${renderCutArtwork(artwork, widthPx, heightPx)}
      </div>
      <div class="completed-cut-shelf"></div>
    </div>
  `;
}

function renderFridgeStage(cut) {
  const dim = computeVisualDimensions(cut);
  const w = Math.max(18, Math.min(48, Math.round(dim.widthPx * 0.72)));
  const h = Math.max(38, Math.min(64, Math.round(dim.heightPx * 0.72)));
  const method = String(cut?.cure_method || '').toLowerCase();

  if (method === 'wet_brine') {
    return `
      <div class="cut-stage-box cut-stage-box--fridge">
        <div class="brine-tank-frame">
          ${renderCutArtwork(dim.artwork, w, Math.min(h, 52), 'brine-cut-in-tank')}
          <div class="brine-liquid-fill"></div>
          <svg class="brine-wave-anim" viewBox="0 0 120 16" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0,8 C12,2 24,14 36,8 C48,2 60,14 72,8 C84,2 96,14 108,8 C114,5 117,6 120,8 L120,16 L0,16 Z" fill="rgba(56, 189, 248, 0.34)" />
            <path d="M0,8 C12,2 24,14 36,8 C48,2 60,14 72,8 C84,2 96,14 108,8 C114,5 117,6 120,8" fill="none" stroke="rgba(186, 230, 253, 0.9)" stroke-width="1.6" />
            <path d="M0,12 C15,7 27,15 42,11 C57,7 69,15 84,11 C99,7 111,14 120,11" fill="none" stroke="rgba(125, 211, 252, 0.55)" stroke-width="1.1" />
          </svg>
        </div>
      </div>
    `;
  }

  if (method === 'dry_cure') {
    return `
      <div class="cut-stage-box cut-stage-box--fridge">
        <div class="salt-container-frame">
          ${renderCutArtwork(dim.artwork, Math.max(24, w), Math.max(46, h), 'salt-cut-rotated')}
          <div class="salt-bed-fill"></div>
          <div class="salt-specks-layer"></div>
        </div>
      </div>
    `;
  }

  return `
    <div class="cut-stage-box cut-stage-box--fridge">
      <div class="vac-baggie-frame">
        <div class="vac-baggie-seal"></div>
        <div class="vac-baggie-inner">
          ${renderCutArtwork(dim.artwork, w, Math.min(h, 62))}
        </div>
      </div>
    </div>
  `;
}

function ensureBottomNavFourthTab() {
  const nav = document.querySelector('.bottom-nav');
  if (!nav) return;
  if (!nav.querySelector('[data-nav-tab="completed"]')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-tab';
    btn.setAttribute('data-nav-tab', 'completed');
    btn.innerHTML = `<span class="nav-label">Completed<br>Cuts</span>`;
    nav.appendChild(btn);
  }
}

function removeCompletedAccordionFromSheet() {
  const toggleBtn = document.getElementById('btn-toggle-completed');
  const container = toggleBtn?.closest('.card-box');
  if (container) container.remove();
}

function showToast(message, duration = 5000) {
  const toast = document.getElementById('toast');
  document.getElementById('toast-text').textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.add('hidden'), duration);
}

let exitPromptUntil = 0;

function dismissAndroidBackLayer() {
  const activeDialog = document.activeElement?.closest('dialog[open]');
  const dialog = activeDialog || [...document.querySelectorAll('dialog[open]')].at(-1);
  if (dialog) {
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    return true;
  }

  const modal = document.querySelector('#confirm-modal:not(.hidden)')
    || [...document.querySelectorAll('.modal-backdrop:not(.hidden), #inspector-sheet:not(.hidden)')].at(-1);
  if (modal) {
    if (modal.classList.contains('is-closing')) return true;
    const closeButton = modal.querySelector('[id^="btn-close-"]');
    closeButton?.click();
    return true;
  }

  return false;
}

function handleAndroidBack() {
  if (dismissAndroidBackLayer()) {
    exitPromptUntil = 0;
    return true;
  }
  const now = performance.now();
  if (now < exitPromptUntil) {
    exitPromptUntil = 0;
    document.getElementById('toast').classList.add('hidden');
    return false;
  }
  const exitDelay = 2500;
  exitPromptUntil = now + exitDelay;
  showToast('Press Back again to exit', exitDelay);
  return true;
}

if (window.Capacitor?.getPlatform() === 'android') {
  window.dismissCuringChamberBackLayer = dismissAndroidBackLayer;
  window.handleCuringChamberBack = handleAndroidBack;
}

function setAuthError(msg) {
  const el = document.getElementById('auth-error');
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.classList.add('hidden');
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

const WELCOME_PREFERENCE_KEY = 'curing-chamber.play-welcome';

function isWelcomeEnabled() {
  try {
    return localStorage.getItem(WELCOME_PREFERENCE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function playWelcome() {
  const intro = document.getElementById('welcome-intro');
  if (!isWelcomeEnabled() || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      intro.classList.add('hidden');
      intro.removeAttribute('src');
      resolve();
    };
    const onMessage = (event) => {
      if (event.origin === location.origin && event.source === intro.contentWindow
          && event.data === 'curing-intro-finished') finish();
    };
    const timeout = setTimeout(finish, 5800);
    window.addEventListener('message', onMessage);
    intro.src = './welcome-preview.html?intro=1';
    intro.classList.remove('hidden');
  });
}

function setAuthStage(stage = '') {
  const progress = document.getElementById('auth-progress');
  const card = document.getElementById('auth-form').closest('.auth-card');
  card.classList.toggle('hidden', Boolean(stage));
  progress.classList.toggle('hidden', !stage);
  progress.classList.toggle('is-verified', stage === 'verified');
  document.getElementById('auth-progress-label').textContent = {
    verifying: 'Verifying sign-in…',
    creating: 'Creating account…',
    verified: 'Signed in',
  }[stage] || '';
}

async function submitAuth(createAccount = false) {
  if (state.authInProgress) return;
  const form = document.getElementById('auth-form');
  if (!form.reportValidity()) return;

  const email = document.getElementById('auth-email').value.trim();
  const passwordInput = document.getElementById('auth-password');
  state.authInProgress = true;
  setAuthError('');
  setAuthStage(createAccount ? 'creating' : 'verifying');
  try {
    const action = createAccount ? signUpWithEmail : signInWithEmail;
    const { session } = await action(email, passwordInput.value);
    if (!session) {
      if (!createAccount) throw new Error('Sign-in did not return a session. Please try again.');
      setAuthStage();
      setAuthError('Account created. Check your email to confirm your account.');
      return;
    }

    passwordInput.value = '';
    setAuthStage('verified');
    await new Promise(resolve => setTimeout(resolve, 650));
    await syncAuthScreen(session);
    setAuthStage();
  } catch (error) {
    setAuthStage();
    setAuthError(error.message || 'Sign-in failed. Please try again.');
    passwordInput.value = '';
    passwordInput.focus();
  } finally {
    state.authInProgress = false;
  }
}

function getChamberMeta(zone) {
  if (zone === 'completed') {
    return { title: 'Completed Cuts', env: 'Finished & Archived' };
  }
  const found = state.chambers.find((c) => c.zone_key === zone);
  if (found) {
    return {
      title: found.name,
      env: `${found.temp_range || ''} • ${found.humidity_range || ''}`.replace(/^ • | • $/g, ''),
    };
  }
  if (zone === 'curing') return { title: 'Curing Chamber', env: '10–15°C • 70–80% RH' };
  if (zone === 'fermentation') return { title: 'Fermentation Chamber', env: '20–24°C • 85–90% RH' };
  return { title: 'EQ Fridge', env: '2–4°C • EQ / Brine' };
}

function compareManualSortOrder(a, b) {
  const ao = Number.isFinite(Number(a?.sort_order)) && Number(a.sort_order) > 0
    ? Number(a.sort_order)
    : Number.MAX_SAFE_INTEGER;
  const bo = Number.isFinite(Number(b?.sort_order)) && Number(b.sort_order) > 0
    ? Number(b.sort_order)
    : Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  const aTime = Date.parse(a?.created_at || '') || 0;
  const bTime = Date.parse(b?.created_at || '') || 0;
  if (aTime !== bTime) return aTime - bTime;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

function cutsForTab(tab) {
  if (tab === 'completed') {
    return state.cuts
      .filter((c) => c.status === 'completed')
      .sort(compareManualSortOrder);
  }
  return state.cuts
    .filter((c) => c.status === 'active' && c.zone === tab)
    .sort(compareManualSortOrder);
}

function ensureSelectedCut() {
  const inCurrent = cutsForTab(state.activeTab);
  if (inCurrent.length) {
    if (!inCurrent.some((c) => c.id === state.selectedCutId)) {
      state.selectedCutId = inCurrent[0].id;
    }
    return inCurrent.find((c) => c.id === state.selectedCutId) || inCurrent[0];
  }

  state.selectedCutId = '';
  return null;
}

function renderTopAndNav() {
  ensureBottomNavFourthTab();
  removeCompletedAccordionFromSheet();
  const meta = getChamberMeta(state.activeTab);
  document.getElementById('active-chamber-title').textContent = meta.title;
  document.getElementById('active-chamber-env').textContent = meta.env;
  chamberSettings?.render();

  document.querySelectorAll('.bottom-nav .nav-tab').forEach((btn) => {
    const tab = btn.getAttribute('data-nav-tab');
    btn.classList.toggle('is-active', tab === state.activeTab);
  });
}

function summaryTimingTone(days) {
  if (days === null) return '';
  if (days < 0) return 'overdue';
  return ['ready', 'tomorrow', 'two-days', 'three-days'][days] || '';
}

const DEFAULT_SUMMARY_SORT = {
  fridge: { column: 'target', direction: 'ascending' },
  curing: { column: 'finish', direction: 'ascending' },
  fermentation: { column: 'timing', direction: 'ascending' },
  completed: { column: 'final', direction: 'descending' },
};

function getSummarySort() {
  const saved = state.summarySort[state.activeTab];
  if (state.activeTab === 'fermentation' && saved?.column === 'loss') return DEFAULT_SUMMARY_SORT.fermentation;
  return saved || DEFAULT_SUMMARY_SORT[state.activeTab];
}

function renderSummarySortHeader(column, label) {
  const { column: sortedColumn, direction } = getSummarySort();
  const active = sortedColumn === column;
  const arrow = active ? (direction === 'ascending' ? '↑' : '↓') : '↕';
  return `<th scope="col" aria-sort="${active ? direction : 'none'}">
    <button class="summary-sort" type="button" data-summary-sort="${column}">${label}<span aria-hidden="true">${arrow}</span></button>
  </th>`;
}

function sortSummaryRows(rows) {
  const { column, direction } = getSummarySort();
  const order = direction === 'ascending' ? 1 : -1;
  return rows.sort((a, b) => {
    const first = a[column];
    const second = b[column];
    if (first == null || second == null) return Number(first == null) - Number(second == null);
    if (column === 'name') return String(first).localeCompare(String(second)) * order;
    return (first - second) * order;
  });
}

function formatCompactFermentationTiming(hours) {
  if (hours == null) return 'No start';
  if (hours > -1 / 60 && hours <= 0) return 'Check due';
  if (hours < 0) {
    const past = -hours;
    if (past < 1) return `${Math.max(1, Math.floor(past * 60))}m past`;
    const elapsed = Math.floor(past);
    const days = Math.floor(elapsed / 24);
    return days ? `${days}d ${elapsed % 24}h past` : `${elapsed}h past`;
  }
  const rounded = Math.ceil(hours);
  const days = Math.floor(rounded / 24);
  const remainder = rounded % 24;
  return days ? `~${days}d${remainder ? ` ${remainder}h` : ''}` : `~${remainder}h`;
}

function renderSummaryStrip() {
  const strip = document.getElementById('chamber-summary-strip');
  const cuts = cutsForTab(state.activeTab);

  if (state.activeTab === 'completed') {
    const totalStartG = cuts.reduce((sum, c) => sum + (Number(c.start_weight_g) || 0), 0);
    const totalFinalG = cuts.reduce((sum, c) => sum + (getLatestCutWeight(c, c.logs) || Number(c.start_weight_g) || 0), 0);
    const rowsHtml = cuts.length
      ? sortSummaryRows(cuts.map(c => ({
          name: c.name,
          start: Number(c.start_weight_g) || null,
          final: getLatestCutWeight(c, c.logs) || Number(c.start_weight_g) || null,
        })))
          .map(({ name, start, final }) => {
            return `<tr><td>${escapeCardName(name)}</td><td class="mono cut-weight-reference">${start > 0 ? `${start}g` : '—'}</td><td class="mono cut-weight--final">${final > 0 ? `${final}g` : '—'}</td></tr>`;
          })
          .join('')
      : `<tr><td colspan="3">No completed cuts yet.</td></tr>`;

    strip.innerHTML = `
      <div class="summary-totals">
        <span>Completed: <strong>${cuts.length}</strong></span>
        <span>Starting: <strong>${totalStartG.toFixed(0)}g</strong></span>
        <span>Final: <strong class="cut-weight--final">${totalFinalG.toFixed(0)}g</strong></span>
      </div>
      <div class="summary-scroll-body">
        <table class="summary-table summary-table--compact">
          <thead><tr>${renderSummarySortHeader('name', 'Cut name')}${renderSummarySortHeader('start', 'Starting')}${renderSummarySortHeader('final', 'Final')}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
    return;
  }

  if (!cuts.length) {
    const timerChamber = state.activeTab === 'fridge' || state.activeTab === 'fermentation';
    const emptyTitle = state.activeTab === 'fermentation' ? 'Fermenting' : 'EQ Fridge';
    const totals = timerChamber
      ? `<span>${emptyTitle}: <strong>0</strong></span><span>Due: <strong>0</strong></span>`
      : `<span>${getChamberMeta(state.activeTab).title}</span><span>Active: <strong>0</strong></span>`;
    strip.innerHTML = `
      <div class="summary-totals">
        ${totals}
      </div>
      <div class="summary-scroll-body">
        <div class="summary-row"><span class="mono" style="color:var(--muted)">No active cuts. Tap <strong>+</strong> to add one.</span></div>
      </div>
    `;
    return;
  }

  if (state.activeTab === 'fridge') {
    const schedule = sortSummaryRows(cuts.map(cut => {
      const sched = computeFridgeScheduleInfo(cut);
      return { cut, name: cut.name, target: sched.daysRemaining, timing: sched.daysRemaining, ...sched };
    }));
    strip.innerHTML = `
      <div class="summary-totals">
        <span>EQ Fridge: <strong>${cuts.length}</strong></span>
        <span>Due: <strong>${schedule.filter(item => item.daysRemaining !== null && item.daysRemaining <= 0).length}</strong></span>
      </div>
      <div class="summary-scroll-body">
        <table class="summary-table summary-table--fridge">
          <thead><tr>${renderSummarySortHeader('name', 'Cut name')}${renderSummarySortHeader('target', 'Target date')}${renderSummarySortHeader('timing', 'Timing')}</tr></thead>
          <tbody>${schedule.map(({ cut, daysRemaining, countdownLabel }) => {
            const date = formatShortSlashedDate(parseIsoDateOnly(cut.ready_date));
            const timing = daysRemaining === null ? '—' : daysRemaining === 0 ? 'Ready' : countdownLabel;
            const tone = summaryTimingTone(daysRemaining);
            return `<tr><td>${escapeCardName(cut.name)}</td><td class="mono">${date || 'No date'}</td><td class="mono summary-timing" data-tone="${tone}">${timing}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.activeTab === 'fermentation') {
    const now = Date.now();
    const fermentationRows = sortSummaryRows(cuts.map(cut => {
      const ferment = computeFermentationInfo(cut, now);
      const timing = ferment?.remainingHours == null ? null : ferment.remainingHours - ferment.overdueHours;
      return { name: cut.name, elapsed: timing === null ? null : ferment.elapsedHours, timing, timerTone: ferment?.tone };
    }));
    strip.innerHTML = `
      <div class="summary-totals">
        <span>Fermenting: <strong>${cuts.length}</strong></span>
        <span>Due: <strong>${fermentationRows.filter(row => row.timing !== null && row.timing <= 0).length}</strong></span>
      </div>
      <div class="summary-scroll-body">
        <table class="summary-table summary-table--compact">
          <thead><tr>${renderSummarySortHeader('name', 'Cut name')}${renderSummarySortHeader('elapsed', 'Elapsed')}${renderSummarySortHeader('timing', 'Timing')}</tr></thead>
          <tbody>${fermentationRows.map(({ name, elapsed, timing, timerTone }) => {
            return `<tr><td>${escapeCardName(name)}</td><td class="mono">${elapsed === null ? '—' : `${elapsed.toFixed(1)}h`}</td><td class="mono summary-loss" data-tone="${timing === null ? '' : timerTone}">${formatCompactFermentationTiming(timing)}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </div>
    `;
    return;
  }

  let initTotal = 0;
  let currTotal = 0;
  let expTotal = 0;
  const curingRows = sortSummaryRows(cuts.map((c) => {
    const m = computeCutMetrics(c, c.logs);
    initTotal += Number(c.start_weight_g) || 0;
    currTotal += getLatestCutWeight(c, c.logs);
    expTotal += Number(m.targetWeight) || 0;
    return { cut: c, name: c.name, loss: m.lossPct, finish: m.estFinishDate, metrics: m };
  }));
  const today = parseIsoDateOnly(todayIsoDate());

  strip.innerHTML = `
    <div class="summary-totals">
      <span>Start: <strong>${initTotal.toFixed(0)}g</strong></span>
      <span>Now: <strong style="color:var(--amber)">${currTotal.toFixed(0)}g</strong></span>
      <span>Target: <strong style="color:var(--emerald)">${expTotal.toFixed(0)}g</strong></span>
    </div>
    <div class="summary-scroll-body">
      <table class="summary-table summary-table--curing">
        <thead><tr>${renderSummarySortHeader('name', 'Cut name')}${renderSummarySortHeader('loss', 'Weight loss')}${renderSummarySortHeader('finish', 'Est. finish')}</tr></thead>
        <tbody>${curingRows.map(({ cut, metrics: m }) => {
          const date = m.estFinishDate;
          const days = date ? Math.round((date - today) / 86400000) : null;
          const timing = days > 0 ? `+${days}d` : days < 0 ? `−${Math.abs(days)}d` : 'Today';
          const estimate = m.estDaysLeft === 0 ? 'Ready' : date ? `${formatShortSlashedDate(date).slice(0, 5)} ${timing}` : 'Pending';
          const lossTone = getCutStageTone(cut, m);
          const tone = m.estDaysLeft === 0 && lossTone === 'rose'
            ? 'overdue'
            : summaryTimingTone(m.estDaysLeft === 0 ? 0 : days);
          const hint = estimate === 'Pending' ? ' title="More weight history is needed to estimate the finish date"' : '';
          return `<tr><td>${escapeCardName(cut.name)}</td><td class="mono summary-loss" data-tone="${lossTone}">${m.lossPct.toFixed(1)}%</td><td class="mono summary-timing" data-tone="${tone}"${hint}>${estimate}</td></tr>`;
        }).join('')}</tbody>
      </table>
    </div>
  `;
}

function escapeCardName(name) {
  const text = document.createElement('span');
  text.textContent = name || '';
  return text.innerHTML;
}

function renderCutsGrid() {
  const grid = document.getElementById('cuts-grid');
  const { view } = chamberView.get();
  const cuts = chamberView.sort(cutsForTab(state.activeTab));
  const meta = getChamberMeta(state.activeTab);
  grid.classList.toggle('cuts-grid--list', view === 'list');

  let cabinet = grid.closest('.fridge-cabinet-shell');
  if (!cabinet) {
    cabinet = document.createElement('div');
    cabinet.className = 'fridge-cabinet-shell';
    const topTrim = document.createElement('div');
    topTrim.className = 'fridge-cabinet-top-trim';
    topTrim.innerHTML = `
      <div class="cabinet-view-controls" role="group" aria-label="Cut view">
        <button type="button" class="btn-secondary" data-cut-view="visual">Visual</button>
        <button type="button" class="btn-secondary" data-cut-view="list">List</button>
      </div>
      <div class="cabinet-scale" aria-hidden="true"><span class="fridge-cabinet-handle"></span><span class="fridge-cabinet-scale-label mono">1cm / 5cm</span></div>
      <button type="button" class="btn-secondary" data-cut-sort aria-haspopup="dialog">Sort</button>
    `;
    chamberView.bindTrim(topTrim);
    grid.parentNode.insertBefore(cabinet, grid);
    cabinet.appendChild(topTrim);
    cabinet.appendChild(grid);
  }

  cabinet.style.transform = '';
  cabinet.className = `fridge-cabinet-shell zone--${state.activeTab}`;
  if (state.chamberSlideDir !== 0) {
    const animClass = state.chamberSlideDir > 0 ? 'slide-from-right' : 'slide-from-left';
    state.chamberSlideDir = 0;
    cabinet.classList.remove('slide-from-right', 'slide-from-left');
    void cabinet.offsetWidth;
    cabinet.classList.add(animClass);
  }

  chamberView.renderTrim(cabinet.querySelector('.fridge-cabinet-top-trim'));

  if (!cuts.length) {
    grid.innerHTML = `<div class="empty-state">Nothing in ${meta.title} right now. Swipe left/right to switch chambers.</div>`;
    return;
  }

  if (state.activeTab === 'completed') {
    grid.innerHTML = cuts
      .map((cut) => {
        const isSelected = cut.id === state.selectedCutId;
        const w = getLatestCutWeight(cut, cut.logs);
        const startWeight = Number(cut.start_weight_g);
        const weightChange = startWeight > 0 && w > 0 ? (startWeight - w) / startWeight * 100 : null;
        const completedAt = parseDateFlexible(cut.completed_at);
        const doneDate = completedAt ? formatShortSlashedDate(completedAt) : '—';
        const doneLabel = completedAt ? 'Completion date' : 'Completion date unknown';
        return `
          <div class="cut-card cut-card--completed ${isSelected ? 'is-selected' : ''}" data-cut-id="${cut.id}">
            <div class="cut-card-top">
              <span title="Start date">${formatShortDate(cut.start_date)}</span>
              <span class="pill-badge emerald" title="${doneLabel}" aria-label="${doneLabel}: ${doneDate}">${doneDate}</span>
            </div>
            ${renderCompletedStage(cut)}
            <div class="cut-card-info">
              <div class="cut-name">${escapeCardName(cut.name)}</div>
              <div class="cut-weight">
                <span class="cut-weight-reference" title="Starting weight">${startWeight > 0 ? `${startWeight}g` : '—'}</span>
                <span class="cut-weight-reference" aria-hidden="true">→</span>
                <span class="cut-weight--final" title="Final weight">${w > 0 ? `${w}g` : '—'}</span>
              </div>
              <div class="cut-meta">${weightChange === null ? 'Weight loss: —' : `Weight ${weightChange < 0 ? 'gain' : 'loss'}: ${Math.abs(weightChange).toFixed(1)}%`}</div>
            </div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('.cut-card[data-cut-id]').forEach((card) => {
      bindCardPressGestures(card, card.getAttribute('data-cut-id'));
    });
    return;
  }

  grid.innerHTML = cuts
    .map((cut) => {
      const isSelected = cut.id === state.selectedCutId;
      const w = getLatestCutWeight(cut, cut.logs);

      if (state.activeTab === 'fridge') {
        const sched = computeFridgeScheduleInfo(cut);
        const statusLabel = normalizeFridgeStatus(cut.sheet_status);
        const pillTone = fridgePillTone(cut);
        const formattedReady = cut.ready_date
          ? (formatShortSlashedDate(parseIsoDateOnly(cut.ready_date)) || formatShortDate(cut.ready_date))
          : '';
        return `
          <div class="cut-card cut-card--fridge ${isSelected ? 'is-selected' : ''}" data-cut-id="${cut.id}">
            <div class="cut-card-top">
              <span>${formatShortDate(cut.start_date)}</span>
              <span class="pill-badge ${pillTone}">${statusLabel}</span>
            </div>
            ${renderFridgeStage(cut)}
            <div class="cut-card-info">
              <div class="cut-name">${escapeCardName(cut.name)}</div>
              <div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>
              <div class="cut-meta cut-meta--countdown">${view === 'list' && formattedReady ? `${sched.countdownLabel} · Target ${formattedReady}` : sched.countdownLabel}</div>
              ${view !== 'list' && formattedReady ? `<div class="cut-meta">Target: ${formattedReady}</div>` : ''}
            </div>
          </div>
        `;
      }

      const m = computeCutMetrics(cut, cut.logs);
      const ferment = state.activeTab === 'fermentation' ? computeFermentationInfo(cut) : null;
      const tone = getCutStageTone(cut, m, ferment);
      const completionPct = computeCompletionPct(cut, m, ferment);
      const startWeight = Number(cut.start_weight_g);

      return `
        <div class="cut-card cut-card--${state.activeTab} ${isSelected ? 'is-selected' : ''}" data-cut-id="${cut.id}">
          <div class="cut-card-top">
            <span>${formatShortDate(cut.start_date)}</span>
            <span class="pill-badge ${tone}">${ferment ? formatCompactFermentationTiming(ferment.remainingHours == null ? null : ferment.remainingHours - ferment.overdueHours) : `${m.lossPct.toFixed(1)}%`}</span>
          </div>
          ${renderHangingStage(cut, completionPct, tone)}
          <div class="cut-card-info">
            <div class="cut-name">${escapeCardName(cut.name)}</div>
            <div class="cut-weight">
              <span title="Current weight">${w > 0 ? `${w}g` : '—'}</span>
              <span class="cut-weight-reference" aria-hidden="true">/</span>
              <span class="cut-weight-reference" title="Starting weight">${startWeight > 0 ? `${startWeight}g` : '—'}</span>
            </div>
            <div class="cut-meta">${ferment ? `Weight loss: <span class="weight-loss" data-tone="${getCutStageTone(cut, m)}">${m.lossPct.toFixed(1)}%</span>` : `Target: ${m.targetWeight}g`}</div>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('.cut-card[data-cut-id]').forEach((card) => {
    const cutId = card.getAttribute('data-cut-id');
    bindCardPressGestures(card, cutId);
  });
}

function triggerCardWiggle(card) {
  card.classList.remove('is-wiggling');
  void card.offsetWidth;
  card.classList.add('is-wiggling');
  setTimeout(() => card.classList.remove('is-wiggling'), 480);
}

function clearHoldTimer() {
  if (state.holdState?.timer) {
    clearTimeout(state.holdState.timer);
  }
}

/* Tap = Open Log Sheet | Hold = Wiggle (and arm drag) */
function bindCardPressGestures(card, cutId) {
  card.addEventListener('pointerdown', (e) => {
    if (chamberView.get().sort !== 'manual') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clearHoldTimer();

    const holdEntry = {
      pointerId: e.pointerId,
      cutId,
      card,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      wiggled: false,
      timer: null,
    };

    holdEntry.timer = setTimeout(() => {
      if (!state.holdState || state.holdState.pointerId !== e.pointerId || state.holdState.moved) return;
      holdEntry.wiggled = true;
      card.style.touchAction = 'none';
      document.body.classList.add('is-wiggling-armed');
      state.selectedCutId = cutId;
      gridHighlightSelected(cutId);
      triggerCardWiggle(card);
    }, 360);

    state.holdState = holdEntry;
  });

  card.addEventListener('click', () => {
    if (Date.now() < state.suppressClickUntil) return;
    if (state.drag) return;
    state.selectedCutId = cutId;
    gridHighlightSelected(cutId);
    openInspectorSheet();
  });
}

function gridHighlightSelected(cutId) {
  document.querySelectorAll('#cuts-grid .cut-card[data-cut-id]').forEach((el) => {
    el.classList.toggle('is-selected', el.getAttribute('data-cut-id') === cutId);
  });
}

function renderInspectorSheet() {
  
  removeCompletedAccordionFromSheet();

  const candidates = state.activeTab === 'completed'
    ? state.cuts.filter((c) => c.status === 'completed')
    : state.cuts.filter((c) => c.status === 'active');
  const weightForm = document.getElementById('sheet-weight-form');
  const prepBtn = document.getElementById('btn-sheet-prep-hang');
  const moveBtn = document.getElementById('btn-sheet-move-chamber');
  const pullBtn = document.getElementById('btn-sheet-pull-complete');
  const editBtn = document.getElementById('btn-sheet-edit-cut');
  const delBtn = document.getElementById('btn-sheet-delete-cut');


  const preFermentBox = document.getElementById('sheet-ferment-hours-box');
  if (preFermentBox) preFermentBox.classList.add('hidden');

  const cut = candidates.find((c) => c.id === state.selectedCutId) || null;
  document.getElementById('sheet-recipe-snapshot').hidden = !cut?.recipe_snapshot;
  const isCompletedCut = cut?.status === 'completed';
  const hasAnyActionTarget = Boolean(cut);

  pullBtn.disabled = !hasAnyActionTarget;
  editBtn.disabled = !hasAnyActionTarget;
  delBtn.disabled = !hasAnyActionTarget;

  if (!cut) {
    document.getElementById('sheet-cut-name').textContent = 'No Cut Selected';
    document.getElementById('sheet-cut-meta').textContent = 'Add or select a cut';
    document.getElementById('sheet-metrics-box').innerHTML = '';
    const fermentEditor = document.getElementById('sheet-ferment-hours-box');
    if (fermentEditor) fermentEditor.classList.add('hidden');
    weightForm.classList.add('hidden');
    prepBtn.classList.add('hidden');
    moveBtn.classList.add('hidden');
    pullBtn.textContent = 'Pull / Complete';
    document.getElementById('sheet-history-list').innerHTML = '';
    return;
  }

  const isFridge = !isCompletedCut && cut.zone === 'fridge';
  const latestW = getLatestCutWeight(cut, cut.logs) || Number(cut.start_weight_g) || 0;
  document.getElementById('sheet-cut-name').textContent = cut.name;
  document.getElementById('sheet-cut-badge').textContent = isCompletedCut
    ? 'COMPLETED'
    : (isFridge ? normalizeFridgeStatus(cut.sheet_status) : cut.zone.toUpperCase());

  if (isCompletedCut) {
    const m = computeCutMetrics(cut, cut.logs);
    document.getElementById('sheet-cut-meta').textContent = `Completed • Final: ${latestW > 0 ? `${latestW}g` : '—'}`;
    document.getElementById('sheet-metrics-box').innerHTML = `
      <div class="summary-row"><span>Final Weight</span><strong class="mono">${latestW > 0 ? `${latestW}g` : '—'}</strong></div>
      <div class="summary-row"><span>Start Weight</span><span class="mono">${cut.start_weight_g || '—'}g</span></div>
      <div class="summary-row"><span>Total Loss</span><span class="mono">${m.lossPct.toFixed(1)}%</span></div>
      ${cut.notes ? `<div class="cut-meta" style="margin-top:6px">${cut.notes}</div>` : ''}
    `;
    weightForm.classList.add('hidden');
    prepBtn.classList.add('hidden');
    moveBtn.classList.add('hidden');
    pullBtn.textContent = 'Restore Cut';
  } else if (isFridge) {
    const sched = computeFridgeScheduleInfo(cut);
    document.getElementById('sheet-cut-meta').textContent = `${formatCureMethodName(cut.cure_method)} • ${sched.countdownLabel}`;
    document.getElementById('sheet-metrics-box').innerHTML = `
      <div class="summary-row"><span>Weight</span><strong class="mono">${latestW > 0 ? `${latestW}g` : '—'}</strong></div>
      <div class="summary-row"><span>Start / Target</span><span class="mono">${cut.start_date || '—'} → ${cut.ready_date || '—'}</span></div>
      ${cut.notes ? `<div class="cut-meta" style="margin-top:6px">${cut.notes}</div>` : ''}
    `;
    weightForm.classList.add('hidden');
    prepBtn.classList.remove('hidden');
    moveBtn.classList.add('hidden');
    pullBtn.textContent = 'Pull / Complete';
  } else if (cut.zone === 'fermentation') {
    const ferment = computeFermentationInfo(cut);
    const currentHours = Number(cut.fermentation_target_hours) || 48;
    document.getElementById('sheet-cut-meta').textContent = `Fermentation • ${currentHours}h target`;
    document.getElementById('sheet-metrics-box').innerHTML = `
      <div class="summary-row"><span>Target Duration</span><strong class="mono">${currentHours}h</strong></div>
      <div class="summary-row"><span>Timer Start</span><span class="mono">${ferment.startedText}</span></div>
      <div class="summary-row"><span>Target End</span><strong class="mono">${ferment.endDateText}</strong></div>
      ${cut.notes ? `<div class="cut-meta" style="margin-top:6px">${cut.notes}</div>` : ''}
    `;

    weightForm.classList.add('hidden');
    prepBtn.classList.add('hidden');
    moveBtn.classList.remove('hidden');
    moveBtn.textContent = 'Move to Curing';
    pullBtn.textContent = 'Pull / Complete';

    renderFermentationEditor(cut, currentHours);
  } else {
    const fermentEditor = document.getElementById('sheet-ferment-hours-box');
    if (fermentEditor) fermentEditor.classList.add('hidden');
    const m = computeCutMetrics(cut, cut.logs);
    document.getElementById('sheet-cut-meta').textContent = `[${latestW}g / ${cut.start_weight_g}g] • ${m.lossPct.toFixed(1)}% loss`;
    document.getElementById('sheet-metrics-box').innerHTML = `
      <div class="summary-row"><span>Target (${m.targetLossPct}%)</span><strong class="mono">${m.targetWeight}g (rem ${m.remainingGrams}g)</strong></div>
      <div class="summary-row"><span>Est. Finish</span><span class="mono">${m.estFinishText}</span></div>
      ${cut.notes ? `<div class="cut-meta" style="margin-top:6px">${cut.notes}</div>` : ''}
    `;

    weightForm.classList.remove('hidden');
    prepBtn.classList.add('hidden');
    moveBtn.classList.remove('hidden');
    moveBtn.textContent = 'Move to Ferment';
    pullBtn.textContent = 'Pull / Complete';

    const weightInput = document.getElementById('sheet-weight-input');
    if (document.activeElement !== weightInput) {
      weightInput.value = latestW > 0 ? String(latestW) : '';
    }
    document.getElementById('sheet-log-date').value = todayIsoDate();
    updateLossPreview(cut);
  }

  const logs = Array.isArray(cut.logs) ? [...cut.logs].reverse() : [];
  const histEl = document.getElementById('sheet-history-list');
  histEl.innerHTML = logs.length
    ? logs
        .map(
          (l) => `
          <div class="history-row">
            <span>${l.logged_date || ''} • <strong>${l.weight_g}g</strong></span>
            ${isInitialWeightLog(l)
              ? '<span class="history-start-label">Initial</span>'
              : `<button type="button" class="mini-btn" data-del-log-id="${l.id}" data-cut-id="${cut.id}">Del</button>`}
          </div>`
        )
        .join('')
    : `<div class="cut-meta">No weight logs yet.</div>`;

  histEl.querySelectorAll('[data-del-log-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const logId = btn.getAttribute('data-del-log-id');
      const targetCutId = btn.getAttribute('data-cut-id');
      const confirmed = await openConfirmModal({
        title: 'Delete Weight Log',
        message: 'Delete this weight log entry?',
        confirmLabel: 'Delete',
      });
      if (!confirmed) return;
      try {
        await deleteWeightLog(logId, targetCutId);
        await refreshWorkspace();
      } catch (error) {
        showToast(error.message || 'Could not delete the weight log.');
      }
    });
  });
}

function renderFermentationEditor(cut, currentHours) {
  let editor = document.getElementById('sheet-ferment-hours-box');
  if (!editor) {
    editor = document.createElement('div');
    editor.id = 'sheet-ferment-hours-box';
    editor.className = 'card-box stack-gap compact-gap';
    document.getElementById('sheet-metrics-box').insertAdjacentElement('afterend', editor);
  }
  editor.classList.remove('hidden');

  const savedStart = getFermentationStart(cut);
  const localValue = date => date
    ? `${formatOffsetIsoDate(0, date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    : '';
  editor.innerHTML = `
    <label class="field-label">
      <span>Fermentation Start</span>
      <input type="datetime-local" id="sheet-ferment-start-input" class="input-field mono" value="${localValue(savedStart)}">
    </label>
    <button type="button" class="btn-secondary" id="btn-ferment-start-now">Start timer now</button>
    <div class="two-col">
      <label class="field-label">
        <span>Duration (hours)</span>
        <input type="number" id="sheet-ferment-hours-input" class="input-field mono" min="1" max="1000" step="1" value="${currentHours}">
      </label>
      <label class="field-label">
        <span>Target End</span>
        <input type="datetime-local" id="sheet-ferment-end-input" class="input-field mono">
      </label>
    </div>
    <div class="error-banner hidden" role="status" id="sheet-ferment-error"></div>
    <button type="button" class="btn-primary w-full" id="btn-save-ferment-hours">Update Timer</button>
  `;

  const startInput = editor.querySelector('#sheet-ferment-start-input');
  const hoursInput = editor.querySelector('#sheet-ferment-hours-input');
  const endInput = editor.querySelector('#sheet-ferment-end-input');
  const errorBox = editor.querySelector('#sheet-ferment-error');
  const saveButton = editor.querySelector('#btn-save-ferment-hours');
  const showError = (message = '') => {
    errorBox.textContent = message;
    errorBox.classList.toggle('hidden', !message);
  };
  const updateEnd = () => {
    const start = parseDateFlexible(startInput.value);
    const hours = hoursInput.valueAsNumber;
    endInput.value = start && Number.isInteger(hours) && hours >= 1 && hours <= 1000
      ? localValue(new Date(start.getTime() + hours * 3600000))
      : '';
    showError();
  };
  startInput.addEventListener('change', updateEnd);
  hoursInput.addEventListener('input', updateEnd);
  editor.querySelector('#btn-ferment-start-now').addEventListener('click', () => {
    startInput.value = localValue(new Date());
    updateEnd();
  });
  const updateDuration = () => {
    const start = parseDateFlexible(startInput.value);
    const end = parseDateFlexible(endInput.value);
    const hours = start && end ? (end - start) / 3600000 : NaN;
    if (!Number.isInteger(hours) || hours < 1 || hours > 1000) {
      showError('Choose an end time 1–1,000 whole hours after the start.');
      return false;
    }
    hoursInput.value = String(hours);
    showError();
    return true;
  };
  endInput.addEventListener('change', updateDuration);
  saveButton.addEventListener('click', async () => {
    if (!startInput.value) {
      showError('Set the fermentation start date and time.');
      return;
    }
    if (!endInput.value || !updateDuration()) {
      if (!endInput.value) showError('Enter a duration between 1 and 1,000 whole hours.');
      return;
    }
    const start = startInput.value === localValue(savedStart)
      ? savedStart : parseDateFlexible(startInput.value);
    const timestamp = start.toISOString();
    saveButton.disabled = true;
    try {
      const updated = await updateCut(cut.id, {
        fermentation_started_at: timestamp,
        last_fermentation_started_at: timestamp,
        fermentation_target_hours: hoursInput.valueAsNumber,
      });
      state.cuts = state.cuts.map(item => item.id === cut.id ? { ...item, ...updated } : item);
      renderAll();
    } catch (error) {
      showError(error.message || 'Could not save the fermentation timer.');
      saveButton.disabled = false;
    }
  });
  updateEnd();
}

function updateLossPreview(cut) {
  const el = document.getElementById('sheet-loss-preview');
  const val = parseFloat(document.getElementById('sheet-weight-input')?.value);
  const start = Number(cut?.start_weight_g) || 0;
  if (!el || start <= 0 || isNaN(val) || val <= 0) {
    if (el) el.textContent = '0.0g (0.0%)';
    return;
  }
  const lost = +(start - val).toFixed(1);
  const pct = +((lost / start) * 100).toFixed(1);
  el.textContent = `${lost.toFixed(1)}g (${pct.toFixed(1)}%)`;
}

function renderAll() {
  renderTopAndNav();
  renderSummaryStrip();
  renderCutsGrid();
  notifications?.refresh();
  if (!document.getElementById('inspector-sheet').classList.contains('hidden')) {
    renderInspectorSheet();
  }
}

async function refreshWorkspace() {
  const data = await fetchWorkspaceData();
  state.chambers = data.chambers;
  state.cuts = data.cuts;
  notifications?.workspaceLoaded();
  ensureSelectedCut();
  renderAll();
}

function switchToTabWithDirection(nextTab, explicitDir = null) {
  if (!CHAMBERS_ORDER.includes(nextTab)) return;
  if (nextTab === state.activeTab) return;

  if (explicitDir !== null) {
    state.chamberSlideDir = explicitDir;
  } else {
    const oldIdx = CHAMBERS_ORDER.indexOf(state.activeTab);
    const newIdx = CHAMBERS_ORDER.indexOf(nextTab);
    state.chamberSlideDir = newIdx > oldIdx ? 1 : -1;
  }

  state.activeTab = nextTab;
  ensureSelectedCut();
  renderAll();
}

function setActiveTab(tab) {
  if (tab === 'inspector') {
    openInspectorSheet();
    return;
  }
  switchToTabWithDirection(tab, null);
}

function openInspectorSheet() {
  clearTimeout(state.sheetCloseTimer);
  state.sheetCloseTimer = null;
  const sheet = document.getElementById('inspector-sheet');
  const panel = sheet?.querySelector('.sheet-panel');
  if (!sheet || !panel) return;
  panel.style.transform = '';
  panel.scrollTop = 0;
  state.sheetSwipe = null;
  renderInspectorSheet();
  sheet.classList.remove('is-closing', 'is-rising', 'hidden');
  void sheet.offsetWidth;
  sheet.classList.add('is-rising');
}

function closeInspectorSheet(animated = true) {
  clearTimeout(state.sheetCloseTimer);
  state.sheetCloseTimer = null;
  const sheet = document.getElementById('inspector-sheet');
  const panel = sheet?.querySelector('.sheet-panel');
  if (!sheet || sheet.classList.contains('hidden')) return;
  state.sheetSwipe = null;
  if (panel) panel.style.transform = '';

  if (!animated) {
    sheet.classList.remove('is-rising', 'is-closing');
    sheet.classList.add('hidden');
    return;
  }

  sheet.classList.remove('is-rising');
  sheet.classList.add('is-closing');
  state.sheetCloseTimer = setTimeout(() => {
    sheet.classList.remove('is-closing');
    sheet.classList.add('hidden');
    if (panel) panel.style.transform = '';
  }, 210);
}

function openAddCutModal() {
  clearTimeout(state.addModalCloseTimer);
  state.addModalCloseTimer = null;
  const modal = document.getElementById('add-cut-modal');
  const card = modal?.querySelector('.modal-card');
  if (card) {
    card.style.transform = '';
  }
  state.addModalSwipe = null;

  const form = document.getElementById('add-cut-form');
  form.reset();
  form.scrollTop = 0;
  recipeTools?.reset();
  setCutPickerLabel('new-cut-preset', 'Custom cut');
  setCutShape('new', '');
  const defaultZone = ['fridge', 'curing', 'fermentation'].includes(state.activeTab) ? state.activeTab : 'fridge';
  const zoneEl = document.getElementById('new-cut-zone');
  if (zoneEl) zoneEl.value = defaultZone;
  syncChoicePicker('new-cut-zone');
  syncChoicePicker('new-cure-method');
  const fridgeStartEl = document.getElementById('new-fridge-start');
  if (fridgeStartEl) fridgeStartEl.value = todayIsoDate();
  const fridgeReadyEl = document.getElementById('new-fridge-ready');
  if (fridgeReadyEl) fridgeReadyEl.value = formatOffsetIsoDate(7);
  const chamberStartEl = document.getElementById('new-chamber-start');
  if (chamberStartEl) chamberStartEl.value = todayIsoDate();
  const minEl = document.getElementById('new-target-min');
  if (minEl) minEl.value = '30';
  const maxEl = document.getElementById('new-target-max');
  if (maxEl) maxEl.value = '35';
  const fermHoursEl = document.getElementById('new-ferment-hours');
  if (fermHoursEl) fermHoursEl.value = '48';
  document.getElementById('new-ferment-start-time').value = new Date().toTimeString().slice(0, 5);
  toggleAddZoneFields();

  if (!modal) return;
  modal.classList.remove('is-closing', 'is-rising', 'hidden');
  void modal.offsetWidth;
  modal.classList.add('is-rising');
}

function closeAddCutModal(animated = true) {
  if (document.getElementById('add-cut-form')?.dataset.saving && animated) return;
  clearTimeout(state.addModalCloseTimer);
  state.addModalCloseTimer = null;
  const modal = document.getElementById('add-cut-modal');
  const card = modal?.querySelector('.modal-card');
  if (!modal || modal.classList.contains('hidden')) return;
  state.addModalSwipe = null;
  if (card) {
    card.style.setProperty('--add-cut-close-from', card.style.transform || 'translateY(0)');
    card.style.transform = '';
  }

  if (!animated) {
    modal.classList.remove('is-rising', 'is-closing');
    modal.classList.add('hidden');
    return;
  }

  modal.classList.remove('is-rising');
  modal.classList.add('is-closing');
  state.addModalCloseTimer = setTimeout(() => {
    modal.classList.remove('is-closing');
    modal.classList.add('hidden');
    if (card) card.style.transform = '';
  }, 210);
}

/* Plus (+) Tap or Swipe Up -> Rise from Bottom */
function bindPlusFabGestures() {
  const fab = document.getElementById('btn-open-add-cut');
  if (!fab) return;

  fab.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      state.fabSwipe = {
        startX: t.clientX,
        startY: t.clientY,
        swipedUp: false,
      };
    },
    { passive: true }
  );

  fab.addEventListener(
    'touchmove',
    (e) => {
      if (!state.fabSwipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = state.fabSwipe.startY - t.clientY;
      const dx = Math.abs(t.clientX - state.fabSwipe.startX);
      if (dy > 24 && dy > dx * 1.15) {
        state.fabSwipe.swipedUp = true;
        fab.classList.add('is-swiping-up');
      }
    },
    { passive: true }
  );

  const endFabTouch = (e) => {
    fab.classList.remove('is-swiping-up');
    if (!state.fabSwipe) return;
    const { swipedUp } = state.fabSwipe;
    state.fabSwipe = null;
    if (swipedUp && e.type === 'touchend') {
      state.suppressClickUntil = Date.now() + 450;
      openAddCutModal();
    }
  };

  fab.addEventListener('touchend', endFabTouch, { passive: true });
  fab.addEventListener('touchcancel', endFabTouch, { passive: true });

  fab.addEventListener('click', () => {
    if (Date.now() < state.suppressClickUntil) return;
    openAddCutModal();
  });
}

/* Close Add Cut Sheet on Backdrop Tap or Swipe Down with Slide Animation */
function bindAddCutDismissGestures() {
  const modal = document.getElementById('add-cut-modal');
  const card = modal?.querySelector('.modal-card');
  const collapseButton = document.getElementById('btn-collapse-add-cut');
  const form = document.getElementById('add-cut-form');
  if (!modal || !card || !form) return;

  collapseButton?.addEventListener('click', () => closeAddCutModal(true));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeAddCutModal(true);
  });

  card.addEventListener(
    'touchstart',
    (e) => {
      if (modal.classList.contains('hidden') || e.touches.length !== 1) return;
      const t = e.touches[0];
      state.addModalSwipe = {
        startX: t.clientX,
        startY: t.clientY,
        fromButton: e.target === collapseButton,
        draggingDown: false,
        deltaY: 0,
      };
    },
    { passive: true }
  );

  card.addEventListener(
    'touchmove',
    (e) => {
      if (!state.addModalSwipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - state.addModalSwipe.startY;
      const dx = Math.abs(t.clientX - state.addModalSwipe.startX);
      if ((state.addModalSwipe.fromButton || form.scrollTop <= 2) && dy > 10 && dy > dx) {
        state.addModalSwipe.draggingDown = true;
        state.addModalSwipe.deltaY = dy;
        const clampedDy = Math.min(280, dy);
        card.style.transform = `translateY(${clampedDy}px)`;
      }
    },
    { passive: true }
  );

  const finishAddSwipe = (e) => {
    if (!state.addModalSwipe) return;
    const { draggingDown, deltaY, fromButton } = state.addModalSwipe;
    state.addModalSwipe = null;
    if (e.type === 'touchend' && draggingDown && deltaY > (fromButton ? 42 : 95)) {
      state.suppressClickUntil = Date.now() + 450;
      closeAddCutModal(true);
    } else {
      card.style.transform = '';
    }
  };

  card.addEventListener('touchend', finishAddSwipe, { passive: true });
  card.addEventListener('touchcancel', finishAddSwipe, { passive: true });
}

/* Live Finger-Pull Horizontal Drag Between Chambers */
function bindChamberHorizontalSwipe() {
  const shell = document.getElementById('app-shell');
  const scrollArea = document.getElementById('chamber-scroll-area');
  if (!shell || !scrollArea) return;

  const getCabinet = () => scrollArea.querySelector('.fridge-cabinet-shell');

  shell.addEventListener(
    'touchstart',
    (e) => {
      if (state.drag || state.holdState?.wiggled || e.touches.length !== 1) return;
      const t = e.touches[0];
      const cab = getCabinet();
      if (cab) cab.classList.remove('slide-from-left', 'slide-from-right');
      state.chamberSwipe = {
        startX: t.clientX,
        startY: t.clientY,
        dx: 0,
        lockedHorizontal: false,
        lockedVertical: false,
      };
    },
    { passive: true }
  );

  shell.addEventListener(
    'touchmove',
    (e) => {
      if (!state.chamberSwipe || state.drag || state.holdState?.wiggled || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - state.chamberSwipe.startX;
      const dy = t.clientY - state.chamberSwipe.startY;
      if (state.chamberSwipe.lockedVertical) return;
      if (!state.chamberSwipe.lockedHorizontal && Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        state.chamberSwipe.lockedVertical = true;
        return;
      }
      state.chamberSwipe.dx = dx;

      if (!state.chamberSwipe.lockedHorizontal && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        state.chamberSwipe.lockedHorizontal = true;
        clearHoldTimer();
        const cab = getCabinet();
        if (cab) cab.classList.add('is-finger-pulling');
      }

      if (state.chamberSwipe.lockedHorizontal) {
        const cab = getCabinet();
        if (cab) {
          const clampedPull = Math.max(-130, Math.min(130, dx * 0.58));
          cab.style.transform = `translateX(${clampedPull}px)`;
        }
      }
    },
    { passive: true }
  );

  const finishChamberSwipe = (event) => {
    if (!state.chamberSwipe) return;
    const { dx, lockedHorizontal } = state.chamberSwipe;
    state.chamberSwipe = null;
    const cab = getCabinet();
    if (cab) cab.classList.remove('is-finger-pulling');

    if (event.type === 'touchend' && !state.drag && lockedHorizontal && Math.abs(dx) > 64) {
      const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
      const dir = dx < 0 ? 1 : -1;
      const nextIdx = (curIdx + dir + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length;
      state.suppressClickUntil = Date.now() + 450;
      if (cab) cab.style.transform = '';
      switchToTabWithDirection(CHAMBERS_ORDER[nextIdx], dir);
      return;
    }

    if (cab) {
      cab.style.transform = '';
    }
  };

  shell.addEventListener('touchend', finishChamberSwipe, { passive: true });
  shell.addEventListener('touchcancel', finishChamberSwipe, { passive: true });
}

/* Swipe Down on Logging Sheet to Close with Slide Animation */
function bindSheetSwipeToClose() {
  const sheet = document.getElementById('inspector-sheet');
  const panel = sheet?.querySelector('.sheet-panel');
  if (!sheet || !panel) return;

  panel.addEventListener(
    'touchstart',
    (e) => {
      if (sheet.classList.contains('hidden') || e.touches.length !== 1 || e.target.closest('#sheet-history-list')) return;
      const t = e.touches[0];
      state.sheetSwipe = {
        startY: t.clientY,
        startScrollTop: panel.scrollTop,
        draggingDown: false,
        deltaY: 0,
      };
    },
    { passive: true }
  );

  panel.addEventListener(
    'touchmove',
    (e) => {
      if (!state.sheetSwipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - state.sheetSwipe.startY;

      if (panel.scrollTop <= 2 && dy > 10) {
        state.sheetSwipe.draggingDown = true;
        state.sheetSwipe.deltaY = dy;
        panel.style.transform = `translateY(${Math.min(260, dy)}px)`;
      }
    },
    { passive: true }
  );

  const finishSheetSwipe = () => {
    if (!state.sheetSwipe) return;
    const { draggingDown, deltaY } = state.sheetSwipe;
    state.sheetSwipe = null;
    if (draggingDown && deltaY > 95) {
      closeInspectorSheet(true);
    } else {
      panel.style.transform = '';
    }
  };

  panel.addEventListener('touchend', finishSheetSwipe, { passive: true });
  panel.addEventListener('touchcancel', finishSheetSwipe, { passive: true });
}

/* Left/Right Edge Drag to Switch Chamber Tabs, Reorder in Chamber, Scroll, and Trash Delete */
const DRAG_CHAMBER_SEQUENCE = ['fridge', 'curing', 'fermentation', 'completed'];

function chamberDisplayLabel(tabKey) {
  if (tabKey === 'completed') return 'Completed';
  const meta = getChamberMeta(tabKey);
  return meta?.title || tabKey;
}

function clearDragAutoScroll() {
  if (state.dragScrollTimer) {
    clearInterval(state.dragScrollTimer);
    state.dragScrollTimer = null;
  }
  state.dragScrollDir = 0;
}

function clearEdgeState() {
  state.edgeDir = 0;
  if (state.edgeTimer) {
    clearInterval(state.edgeTimer);
    state.edgeTimer = null;
  }
  clearDragAutoScroll();
  clearHoveredNavTabs();
  setEdgeGuideTargetTheme(document.getElementById('edge-guide-left'), null, false);
  setEdgeGuideTargetTheme(document.getElementById('edge-guide-right'), null, false);
  removeDragGhost();
      document.body.classList.remove('is-dragging-cut');
  const leftEl = document.getElementById('edge-guide-left');
  const rightEl = document.getElementById('edge-guide-right');
  if (leftEl) {
    leftEl.classList.remove('is-hot');
    leftEl.textContent = '';
  }
  if (rightEl) {
    rightEl.classList.remove('is-hot');
    rightEl.textContent = '';
  }
  const trashEl = document.getElementById('drag-trash-zone');
  if (trashEl) trashEl.classList.remove('is-hot');
  document.querySelectorAll('.bottom-nav .nav-tab').forEach((b) => b.classList.remove('is-edge-target'));
}

function syncEdgeGuidesToCabinet() {
  const cab = document.querySelector('#chamber-scroll-area .fridge-cabinet-shell');
  const leftEl = document.getElementById('edge-guide-left');
  const rightEl = document.getElementById('edge-guide-right');
  const trashEl = document.getElementById('drag-trash-zone');
  if (!cab) return;
  const r = cab.getBoundingClientRect();
  if (!r.height || !r.width) return;

  const topPx = Math.round(r.top + 8);
  const hPx = Math.max(120, Math.round(r.height - 68));

  if (leftEl) {
    leftEl.style.left = `${Math.round(r.left + 2)}px`;
    leftEl.style.top = `${topPx}px`;
    leftEl.style.height = `${hPx}px`;
    leftEl.style.bottom = 'auto';
  }
  if (rightEl) {
    rightEl.style.right = 'auto';
    rightEl.style.left = `${Math.round(r.right - 40)}px`;
    rightEl.style.top = `${topPx}px`;
    rightEl.style.height = `${hPx}px`;
    rightEl.style.bottom = 'auto';
  }
  if (trashEl) {
    const inset = 0;
    const w = Math.max(160, Math.round(r.width - inset * 2));
    const bottomOffset = Math.max(72, Math.round(window.innerHeight - r.bottom + 2));
    trashEl.style.width = `${w}px`;
    trashEl.style.left = `${Math.round(r.left + inset)}px`;
    trashEl.style.right = 'auto';
    trashEl.style.transform = 'none';
    trashEl.style.bottom = `${bottomOffset}px`;
  }
}

function setEdgeGuideTargetTheme(el, targetTab, isHot) {
  if (!el) return;
  el.classList.remove(
    'is-hot',
    'edge-theme--fridge',
    'edge-theme--curing',
    'edge-theme--fermentation',
    'edge-theme--completed'
  );
  if (targetTab && ['fridge', 'curing', 'fermentation', 'completed'].includes(targetTab)) {
    el.classList.add(`edge-theme--${targetTab}`);
  }
  if (isHot) {
    el.classList.add('is-hot');
  }
}


function getActiveEdgeTargetTab() {
  if (!state.edgeDir) return null;
  const curIdx = Math.max(0, DRAG_CHAMBER_SEQUENCE.indexOf(state.activeTab));
  const nextIdx = (curIdx + state.edgeDir + DRAG_CHAMBER_SEQUENCE.length) % DRAG_CHAMBER_SEQUENCE.length;
  return DRAG_CHAMBER_SEQUENCE[nextIdx] || null;
}

function abortRunawayDrag() {
  if (!state.drag && !state.holdState && !state.edgeDir && !state.edgeTimer) return;
  const d = state.drag;
  state.drag = null;
  clearHoldTimer();
  if (state.holdState?.card) state.holdState.card.style.touchAction = '';
  state.holdState = null;
  if (d?.card) {
    d.card.style.touchAction = '';
    d.card.classList.remove('is-dragging');
  }
  document.body.classList.remove('is-dragging-cut', 'is-wiggling-armed');
  clearCardHoverFeedback();
  clearEdgeState();
}

function stepChamberFromEdge(dir) {
  if (!state.drag || !dir) {
    clearEdgeState();
    return;
  }
  const curIdx = Math.max(0, DRAG_CHAMBER_SEQUENCE.indexOf(state.activeTab));
  const nextIdx = (curIdx + dir + DRAG_CHAMBER_SEQUENCE.length) % DRAG_CHAMBER_SEQUENCE.length;
  const targetTab = DRAG_CHAMBER_SEQUENCE[nextIdx];
  const activeDragCutId = state.drag?.cutId || null;
  switchToTabWithDirection(targetTab, dir);
  if (state.drag && activeDragCutId) {
    const nextCard = document.querySelector(`#cuts-grid .cut-card[data-cut-id="${activeDragCutId}"]`);
    if (nextCard) {
      state.drag.card = nextCard;
      nextCard.classList.add('is-dragging');
    }
  }
  syncEdgeGuidesToCabinet();
  updateEdgeGuideLabels(dir);
}

function updateEdgeGuideLabels(activeDir = 0) {
  syncEdgeGuidesToCabinet();
  const curIdx = Math.max(0, DRAG_CHAMBER_SEQUENCE.indexOf(state.activeTab));
  const prevTab = DRAG_CHAMBER_SEQUENCE[(curIdx - 1 + DRAG_CHAMBER_SEQUENCE.length) % DRAG_CHAMBER_SEQUENCE.length];
  const nextTab = DRAG_CHAMBER_SEQUENCE[(curIdx + 1) % DRAG_CHAMBER_SEQUENCE.length];

  const leftEl = document.getElementById('edge-guide-left');
  const rightEl = document.getElementById('edge-guide-right');
  if (leftEl) {
    leftEl.textContent = `‹ ${chamberDisplayLabel(prevTab)}`;
    leftEl.classList.toggle('hidden', activeDir !== -1);
    setEdgeGuideTargetTheme(leftEl, prevTab, activeDir === -1);
  }
  if (rightEl) {
    rightEl.textContent = `${chamberDisplayLabel(nextTab)} ›`;
    rightEl.classList.toggle('hidden', activeDir !== 1);
    setEdgeGuideTargetTheme(rightEl, nextTab, activeDir === 1);
  }

  const targetTab = activeDir === -1 ? prevTab : (activeDir === 1 ? nextTab : null);
  document.querySelectorAll('.bottom-nav .nav-tab').forEach((btn) => {
    const t = btn.getAttribute('data-nav-tab');
    btn.classList.toggle('is-edge-target', Boolean(targetTab && t === targetTab));
  });
}

function updateEdgeSwitch(clientX) {
  const vw = window.innerWidth || 390;
  const edgePx = 28;
  let dir = 0;
  if (clientX <= edgePx) dir = -1;
  else if (clientX >= vw - edgePx) dir = 1;

  updateEdgeGuideLabels(dir);

  if (dir !== state.edgeDir) {
    state.edgeDir = dir;
    if (state.edgeTimer) {
      clearInterval(state.edgeTimer);
      state.edgeTimer = null;
    }
    if (dir !== 0) {
      state.edgeTimer = setInterval(() => {
        if (!state.drag || state.edgeDir !== dir) return;
        stepChamberFromEdge(dir);
      }, 620);
    }
  }
}


function getHoveredNavTab(clientX, clientY) {
  let matchedTab = null;
  document.querySelectorAll('.bottom-nav .nav-tab[data-nav-tab]').forEach((btn) => {
    const tab = btn.getAttribute('data-nav-tab');
    const rect = btn.getBoundingClientRect();
    const isHit = rect.width > 0 && rect.height > 0 &&
      clientX >= rect.left - 4 && clientX <= rect.right + 4 &&
      clientY >= rect.top - 8 && clientY <= rect.bottom + 8;
    btn.classList.toggle('is-drop-hot', Boolean(isHit));
    if (isHit && CHAMBERS_ORDER.includes(tab)) {
      matchedTab = tab;
    }
  });
  return matchedTab;
}

function clearHoveredNavTabs() {
  document.querySelectorAll('.bottom-nav .nav-tab[data-nav-tab]').forEach((btn) => {
    btn.classList.remove('is-drop-hot');
  });
}

function isOverTrashZone(clientX, clientY) {
  const trashEl = document.getElementById('drag-trash-zone');
  if (!trashEl) return false;
  const rect = trashEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;
  const over = clientX >= rect.left - 12 && clientX <= rect.right + 12 && clientY >= rect.top - 12 && clientY <= rect.bottom + 12;
  trashEl.classList.toggle('is-hot', over);
  return over;
}

function updateDragAutoScroll(clientY) {
  const grid = document.getElementById('cuts-grid');
  const scrollArea = document.getElementById('chamber-scroll-area');
  const scroller = (grid && grid.scrollHeight > grid.clientHeight + 4) ? grid : scrollArea;
  if (!scroller) return;

  const rect = scroller.getBoundingClientRect();
  const trashEl = document.getElementById('drag-trash-zone');
  const trashRect = trashEl ? trashEl.getBoundingClientRect() : null;
  const bottomSafeEdge = trashRect && trashRect.top > 0 ? Math.min(rect.bottom, trashRect.top - 14) : rect.bottom;

  let dir = 0;
  if (clientY < rect.top + 56) dir = -1;
  else if (clientY > bottomSafeEdge - 56 && clientY < bottomSafeEdge + 24) dir = 1;

  if (dir !== state.dragScrollDir) {
    state.dragScrollDir = dir;
    if (state.dragScrollTimer) {
      clearInterval(state.dragScrollTimer);
      state.dragScrollTimer = null;
    }
    if (dir !== 0) {
      state.dragScrollTimer = setInterval(() => {
        scroller.scrollTop += dir * 14;
      }, 24);
    }
  }
}

function clearCardHoverFeedback() {
  document.querySelectorAll('#cuts-grid .cut-card').forEach((el) => {
    el.classList.remove('is-drop-target', 'is-swap-target', 'is-shoved-left', 'is-shoved-right');
  });
  if (state.drag) {
    state.drag.hoverTargetId = null;
    state.drag.hoverSide = null;
  }
}

function updateCardHoverOnly(targetCard, clientX, clientY) {
  const targetCutId = targetCard?.getAttribute('data-cut-id') || null;
  if (!targetCard || !targetCutId || !state.drag || targetCutId === state.drag.cutId) {
    clearCardHoverFeedback();
    return;
  }
  const rect = targetCard.getBoundingClientRect();
  const midX = rect.left + rect.width / 2;
  const listMode = chamberView.get().view === 'list';
  const placeBefore = !listMode && Math.abs(clientX - midX) > 4
    ? clientX < midX
    : clientY < rect.top + rect.height / 2;
  const source = state.cuts.find(cut => cut.id === state.drag.cutId);
  const sourceTab = source?.status === 'completed' ? 'completed' : source?.zone;
  const centered = !listMode && Math.abs(clientX - midX) <= rect.width * 0.22
    && clientY >= rect.top && clientY <= rect.bottom;
  const side = centered && sourceTab === state.activeTab ? 'swap' : placeBefore ? 'before' : 'after';

  if (state.drag.hoverTargetId === targetCutId && state.drag.hoverSide === side) {
    return;
  }

  clearCardHoverFeedback();
  targetCard.classList.add('is-drop-target');
  targetCard.classList.add(side === 'swap' ? 'is-swap-target' : placeBefore ? 'is-shoved-right' : 'is-shoved-left');
  state.drag.hoverTargetId = targetCutId;
  state.drag.hoverSide = side;
}

function findNearestCutCard(clientX, clientY, excludeCutId = null, maxDist = 96) {
  let bestCard = null;
  let bestDist = maxDist;
  document.querySelectorAll('#cuts-grid .cut-card[data-cut-id]').forEach((card) => {
    const id = card.getAttribute('data-cut-id');
    if (!id || id === excludeCutId) return;
    const r = card.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    if (dist < bestDist) {
      bestDist = dist;
      bestCard = card;
    }
  });
  return bestCard;
}

async function commitHoverReorderIfAny(hoverTargetId = null, hoverSide = null, draggedCutId = null) {
  if (chamberView.get().sort !== 'manual') return false;
  const targetCutId = hoverTargetId || state.drag?.hoverTargetId;
  const sourceCutId = draggedCutId || state.drag?.cutId;
  const side = hoverSide || state.drag?.hoverSide || 'after';
  if (!targetCutId || !sourceCutId || targetCutId === sourceCutId) return false;

  const tabCuts = cutsForTab(state.activeTab);
  const fromIdx = tabCuts.findIndex((c) => c.id === sourceCutId);
  const targetIdx = tabCuts.findIndex((c) => c.id === targetCutId);
  if (fromIdx === -1 || targetIdx === -1) return false;

  const reordered = [...tabCuts];
  if (side === 'swap') {
    [reordered[fromIdx], reordered[targetIdx]] = [reordered[targetIdx], reordered[fromIdx]];
  } else {
    const [moved] = reordered.splice(fromIdx, 1);
    let insertIdx = side === 'before' ? targetIdx : targetIdx + 1;
    if (fromIdx < targetIdx) insertIdx -= 1;
    insertIdx = Math.max(0, Math.min(reordered.length, insertIdx));
    if (insertIdx === fromIdx) return false;
    reordered.splice(insertIdx, 0, moved);
  }
  for (const [index, item] of reordered.entries()) {
    const order = index + 1;
    if (Number(item.sort_order) !== order) {
      await updateCut(item.id, { sort_order: order });
      item.sort_order = order;
    }
  }
  return true;
}


async function placeCutAtTargetPosition(cutId, destTab, hoverTargetId = null, hoverSide = null) {
  const destCuts = cutsForTab(destTab).filter((c) => c.id !== cutId);
  const movedCut = state.cuts.find((c) => c.id === cutId);
  if (!movedCut) return;

  let insertIdx = destCuts.length;
  if (hoverTargetId && chamberView.get(destTab).sort === 'manual') {
    const tIdx = destCuts.findIndex((c) => c.id === hoverTargetId);
    if (tIdx !== -1) {
      insertIdx = hoverSide === 'before' ? tIdx : tIdx + 1;
    }
  }
  insertIdx = Math.max(0, Math.min(destCuts.length, insertIdx));
  destCuts.splice(insertIdx, 0, movedCut);

  for (let i = 0; i < destCuts.length; i += 1) {
    const item = destCuts[i];
    const nextOrder = i + 1;
    item.sort_order = nextOrder;
    await updateCut(item.id, { sort_order: nextOrder });
  }
}

  document.addEventListener('touchmove', (e) => {
    if (state.drag || state.holdState?.wiggled) {
      if (e.cancelable) e.preventDefault();
    }
  }, { passive: false });

  document.addEventListener('click', (e) => {
    if (Date.now() < state.suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);


let _dragGhostEl = null;
let _dragGhostOffsetX = 0;
let _dragGhostOffsetY = 0;

function ensureDragGhost(sourceCard, clientX, clientY) {
  removeDragGhost();
  if (!sourceCard) return;
  const rect = sourceCard.getBoundingClientRect();
  const cx = Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2;
  const cy = Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2;
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));

  const ghost = sourceCard.cloneNode(true);
  ghost.id = 'drag-floating-ghost';
  ghost.classList.remove('is-selected', 'is-dragging', 'is-wiggling', 'is-drop-target', 'is-swap-target', 'is-shoved-left', 'is-shoved-right');
  ghost.classList.add('is-floating-ghost');
  ghost.style.position = 'fixed';
  ghost.style.left = '0px';
  ghost.style.top = '0px';
  ghost.style.width = `${w}px`;
  ghost.style.height = `${h}px`;
  ghost.style.margin = '0';
  ghost.style.boxSizing = 'border-box';
  ghost.style.touchAction = 'none';
  ghost.style.pointerEvents = 'none';
  ghost.style.transition = 'none';
  ghost.style.animation = 'none';
  ghost.style.transformOrigin = 'center center';
  ghost.style.zIndex = '95';

  _dragGhostOffsetX = cx - (rect.left + rect.width / 2);
  _dragGhostOffsetY = cy - (rect.top + rect.height / 2);
  document.body.appendChild(ghost);
  _dragGhostEl = ghost;
  moveDragGhost(cx, cy);
}

function moveDragGhost(clientX, clientY) {
  if (!_dragGhostEl || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
  const gw = _dragGhostEl.offsetWidth || 0;
  const gh = _dragGhostEl.offsetHeight || 0;
  const x = Math.round(clientX - _dragGhostOffsetX - gw / 2);
  const y = Math.round(clientY - _dragGhostOffsetY - gh / 2);
  _dragGhostEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.04) rotate(-1.5deg)`;
}

function removeDragGhost() {
  if (_dragGhostEl && _dragGhostEl.parentNode) {
    _dragGhostEl.parentNode.removeChild(_dragGhostEl);
  }
  _dragGhostEl = null;
  _dragGhostOffsetX = 0;
  _dragGhostOffsetY = 0;
}

function bindGlobalDrag() {
  document.addEventListener('pointermove', (e) => {
    if (state.holdState && e.pointerId === state.holdState.pointerId && !state.drag) {
      const dist = Math.hypot(e.clientX - state.holdState.startX, e.clientY - state.holdState.startY);
      if (dist > 6) {
        state.holdState.moved = true;
        if (!state.holdState.wiggled) {
          clearHoldTimer();
          state.holdState = null;
          return;
        }
        if (e.cancelable) e.preventDefault();
        state.drag = {
          pointerId: e.pointerId,
          cutId: state.holdState.cutId,
          card: state.holdState.card,
          hoverTargetId: null,
          hoverSide: null,
        };
      ensureDragGhost(state.holdState.card, e.clientX, e.clientY);
        state.holdState.card.classList.add('is-dragging');
        document.body.classList.add('is-dragging-cut');
        state.suppressClickUntil = Date.now() + 500;
      }
    }

    if (state.drag && e.pointerId === state.drag.pointerId) {
      const vw = window.innerWidth || 390;
      const vh = window.innerHeight || 844;
      if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY) || e.clientX < -24 || e.clientX > vw + 24 || e.clientY < -24 || e.clientY > vh + 24) {
        abortRunawayDrag();
        return;
      }
      if (e.cancelable) e.preventDefault();
      moveDragGhost(e.clientX, e.clientY);
      const hoveredNavTab = getHoveredNavTab(e.clientX, e.clientY);
      updateEdgeSwitch(e.clientX);
      updateDragAutoScroll(e.clientY);
      const overTrash = isOverTrashZone(e.clientX, e.clientY);
      if (!overTrash && !hoveredNavTab && state.edgeDir === 0) {
        const hitEl = document.elementFromPoint(e.clientX, e.clientY);
        const targetCard = (hitEl ? hitEl.closest('#cuts-grid .cut-card[data-cut-id]') : null) || findNearestCutCard(e.clientX, e.clientY, state.drag.cutId);
        updateCardHoverOnly(targetCard, e.clientX, e.clientY);
      } else {
        clearCardHoverFeedback();
      }
    }
  }, { passive: false });

  const finishPressOrDrag = async (e, commit) => {
    if (!state.drag && state.holdState && e.pointerId === state.holdState.pointerId) {
      clearHoldTimer();
      if (state.holdState.card) state.holdState.card.style.touchAction = '';
      state.holdState = null;
      document.body.classList.remove('is-wiggling-armed');
    }
    if (state.drag && e.pointerId === state.drag.pointerId) {
      const d = state.drag;
      const droppedOnTrash = commit && isOverTrashZone(e.clientX, e.clientY);
      const navDropTab = commit && !droppedOnTrash ? getHoveredNavTab(e.clientX, e.clientY) : null;
      const edgeTargetTab = commit && !droppedOnTrash && !navDropTab ? getActiveEdgeTargetTab() : null;
      const targetChamberTab = navDropTab || edgeTargetTab || null;
      const landedTab = targetChamberTab || state.activeTab;
      const savedHoverTargetId = targetChamberTab ? null : (d.hoverTargetId || null);
      const savedHoverSide = targetChamberTab ? null : (d.hoverSide || null);
      const savedDraggedCutId = d.cutId;
      state.drag = null;
      state.holdState = null;
      removeDragGhost();
      document.body.classList.remove('is-dragging-cut', 'is-wiggling-armed');
      if (d.card) {
        d.card.style.touchAction = '';
        d.card.classList.remove('is-dragging');
      }
      clearCardHoverFeedback();
      updateEdgeGuideLabels(0);
      clearEdgeState();

      if (!commit) return;
      const cut = state.cuts.find((c) => c.id === d.cutId);
      if (!cut) return;

      if (droppedOnTrash) {
        const confirmed = await openConfirmModal({
          title: 'Delete Cut',
          message: `Delete "${cut.name}"? This cannot be undone.`,
          confirmLabel: 'Delete',
        });
        if (!confirmed) return;
        try {
          await deleteCut(cut.id);
          state.cuts = state.cuts.filter((c) => c.id !== cut.id);
          if (state.selectedCutId === cut.id) state.selectedCutId = '';
          ensureSelectedCut();
          renderAll();
        } catch (err) {
          console.error('Failed to delete cut:', err);
          alert(err.message || 'Failed to delete cut.');
        }
        return;
      }

      if (landedTab === 'completed') {
        if (cut.status !== 'completed') {
          state.selectedCutId = cut.id;
          gridHighlightSelected(cut.id);
          openPullModalForCut(cut, 'finish_complete', { completeOnly: true });
        } else if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
          renderAll();
        }
        return;
      }

      if (cut.status === 'completed') {
        if (cut.zone === landedTab) {
          await restoreCutToActive(cut, state.chambers);
        } else if (landedTab === 'fridge') {
          await pullCutToFridge(cut, { mode: 'eq_post_cure' }, state.chambers);
        } else {
          await moveCutBetweenChambers(cut, landedTab, state.chambers);
        }
        state.activeTab = landedTab;
        state.selectedCutId = cut.id;
        await refreshWorkspace();
        return;
      }

      if (cut.zone === landedTab) {
        if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
          renderAll();
        }
        return;
      }

      if ((cut.zone === 'curing' || cut.zone === 'fermentation') && (landedTab === 'curing' || landedTab === 'fermentation')) {
        state.selectedCutId = cut.id;
        gridHighlightSelected(cut.id);
        openPrepHangModalForCut(cut, landedTab);
        return;
      }

      if ((cut.zone === 'curing' || cut.zone === 'fermentation') && landedTab === 'fridge') {
        if (targetChamberTab && state.activeTab !== landedTab) {
          switchToTabWithDirection(landedTab, -1);
        }
        const draggedId = cut.id;
        state.selectedCutId = draggedId;
        const pm = document.getElementById('pull-modal');
        if (pm) {
          pm.dataset.dropHoverTargetId = savedHoverTargetId || '';
          pm.dataset.dropHoverSide = savedHoverSide || '';
        }
        openPullModalForCut(cut, 'eq_mid_cure', { equalizationOnly: true });
        return;
      }

      if (cut.zone === 'fridge' && (landedTab === 'curing' || landedTab === 'fermentation')) {
        if (edgeTargetTab && state.activeTab !== landedTab) {
          switchToTabWithDirection(landedTab, state.edgeDir || 1);
        }
        state.selectedCutId = cut.id;
        gridHighlightSelected(cut.id);
        openPrepHangModalForCut(cut, landedTab);
        return;
      }
      return;
    }
  };

  const finishDrop = (e) => {
    finishPressOrDrag(e, true).catch((err) => {
      renderAll();
      alert(err.message || 'Failed to save the drop.');
    });
  };
  document.addEventListener('pointerup', finishDrop);
  window.addEventListener('pointerup', (e) => {
    if (state.drag && e.pointerId === state.drag.pointerId) finishDrop(e);
  });
  document.addEventListener('pointercancel', (e) => finishPressOrDrag(e, false));
  window.addEventListener('pointercancel', () => abortRunawayDrag());
  window.addEventListener('blur', () => abortRunawayDrag());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) abortRunawayDrag();
  });
}

/* Modals */
function toggleAddZoneFields() {
  const z = document.getElementById('new-cut-zone').value;
  const isFridge = z === 'fridge';
  const isFerment = z === 'fermentation';
  document.getElementById('new-fridge-fields').classList.toggle('hidden', !isFridge);
  document.getElementById('new-chamber-fields').classList.toggle('hidden', isFridge);
  const fermentWrap = document.getElementById('new-ferment-target-wrap');
  if (fermentWrap) fermentWrap.classList.toggle('hidden', !isFerment);
}

function togglePrepHangZoneFields() {
  const z = document.getElementById('prep-hang-zone').value;
  document.getElementById('prep-ferment-target-wrap').classList.toggle('hidden', z !== 'fermentation');
}

let _confirmResolver = null;

function closeConfirmModal(result = false) {
  state.suppressClickUntil = Date.now() + 650;
  const modal = document.getElementById('confirm-modal');
  if (modal) modal.classList.add('hidden');
  if (_confirmResolver) {
    const resolve = _confirmResolver;
    _confirmResolver = null;
    setTimeout(() => resolve(Boolean(result)), 0);
  }
}

function openConfirmModal({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm' } = {}) {
  const modal = document.getElementById('confirm-modal');
  if (!modal) return Promise.resolve(window.confirm(message || title));
  document.getElementById('confirm-modal-title').textContent = title;
  document.getElementById('confirm-modal-message').textContent = message;
  document.getElementById('btn-accept-confirm-modal').textContent = confirmLabel;
  modal.classList.remove('hidden');
  return new Promise((resolve) => {
    _confirmResolver = resolve;
  });
}

function openPrepHangModalForCut(cut, presetZone = 'curing') {
  const latestW = getLatestCutWeight(cut, cut.logs);
  document.getElementById('prep-hang-subtitle').textContent = `${cut.name} • ${formatCureMethodName(cut.cure_method)}`;
  document.getElementById('prep-hang-zone').value = presetZone;
  syncChoicePicker('prep-hang-zone');
  document.getElementById('prep-hang-weight').value = latestW > 0 ? String(latestW) : '';
  document.getElementById('prep-hang-date').value = todayIsoDate();
  document.getElementById('prep-hang-start-time').value = new Date().toTimeString().slice(0, 5);
  document.getElementById('prep-hang-min').value = String(cut.target_min_pct || 30);
  document.getElementById('prep-hang-max').value = String(cut.target_max_pct || 35);
  document.getElementById('prep-hang-hours').value = String(cut.fermentation_target_hours || 48);
  document.getElementById('prep-hang-notes').value = cut.notes || '';
  togglePrepHangZoneFields();
  document.getElementById('prep-hang-modal').classList.remove('hidden');
}

function openPullModalForCut(cut, defaultMode = 'finish_complete', options = {}) {
  const eqOnly = Boolean(options.equalizationOnly);
  const completeOnly = Boolean(options.completeOnly);
  const titleEl = document.getElementById('pull-modal-title');
  const modeSelect = document.getElementById('pull-mode');
  const resolvedMode = eqOnly && defaultMode === 'finish_complete'
    ? 'eq_mid_cure'
    : (completeOnly ? 'finish_complete' : defaultMode);

  if (titleEl) {
    titleEl.textContent = eqOnly
      ? 'Fridge Equalization'
      : (completeOnly ? 'Confirm Completed Cut' : 'Pull or Complete Cut');
  }
  if (modeSelect) {
    Array.from(modeSelect.options).forEach((opt) => {
      if (opt.value === 'finish_complete') {
        opt.hidden = eqOnly;
        opt.disabled = eqOnly;
      } else {
        opt.hidden = completeOnly;
        opt.disabled = completeOnly;
      }
    });
    modeSelect.value = resolvedMode;
    syncChoicePicker('pull-mode');
  }

  document.getElementById('pull-modal-subtitle').textContent = `${cut.name} • Current: ${getLatestCutWeight(cut, cut.logs)}g`;
  document.getElementById('pull-eq-days').value = '7';
  document.getElementById('pull-eq-ready-date').value = formatOffsetIsoDate(7);
  document.getElementById('pull-notes').value = cut.notes || '';
  document.getElementById('pull-eq-options').classList.toggle('hidden', resolvedMode === 'finish_complete');
  const pm = document.getElementById('pull-modal');
  pm.dataset.targetCutId = cut.id;
  pm.classList.remove('hidden');
}

function openEditModalForCut(cut) {
  const isFridge = cut.zone === 'fridge';
  document.getElementById('edit-cut-name').value = cut.name || '';
  const category = normalizeCutSilhouette(cut.cut_type, cut.name);
  const { artwork } = getCutArtwork(category, cut.name, cut.cut_type);
  const cutType = getExplicitCutArtwork(cut.cut_type) ? cut.cut_type : category;
  setCutShape('edit', cutType, artwork);
  document.getElementById('edit-cut-start-date').value = cut.start_date || todayIsoDate();
  document.getElementById('edit-cut-notes').value = cut.notes || '';
  document.getElementById('edit-chamber-fields').classList.toggle('hidden', isFridge);
  document.getElementById('edit-fridge-fields').classList.toggle('hidden', !isFridge);

  if (isFridge) {
    document.getElementById('edit-cut-green-weight').value = String(getLatestCutWeight(cut, cut.logs) || '');
    document.getElementById('edit-cut-ready-date').value = cut.ready_date || formatOffsetIsoDate(7);
  } else {
    document.getElementById('edit-cut-start-weight').value = String(cut.start_weight_g || '');
    document.getElementById('edit-cut-min').value = String(cut.target_min_pct || 30);
    document.getElementById('edit-cut-max').value = String(cut.target_max_pct || 35);
  }
  document.getElementById('edit-cut-modal').classList.remove('hidden');
}

function setCutPickerLabel(triggerId, label) {
  document.getElementById(triggerId).firstElementChild.textContent = label;
}

function setCutShape(form, value, artwork = getExplicitCutArtwork(value)) {
  document.getElementById(`${form}-cut-shape`).value = value;
  const label = CUT_ARTWORK_OPTIONS.find(option => option.artwork === artwork)?.label || 'Automatic';
  setCutPickerLabel(`${form}-cut-shape-trigger`, label);
}

function syncChoicePicker(selectId) {
  const select = document.getElementById(selectId);
  setCutPickerLabel(`${selectId}-trigger`, select.selectedOptions[0]?.textContent.trim() || 'Choose');
}

function bindDialogBackdrop(dialog) {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      dialog.close();
    }
  });
}

function bindCutPickers() {
  const picker = document.getElementById('cut-picker');
  const title = document.getElementById('cut-picker-title');
  const list = document.getElementById('cut-picker-options');

  bindDialogBackdrop(picker);

  function bindPicker(triggerId, heading, groups, onSelect) {
    document.getElementById(triggerId).addEventListener('click', () => {
      title.textContent = heading;
      list.replaceChildren();
      for (const [label, options] of groups()) {
        const group = document.createElement('section');
        if (label) {
          const groupHeading = document.createElement('h3');
          groupHeading.textContent = label;
          group.append(groupHeading);
        }
        const grid = document.createElement('div');
        grid.className = 'cut-picker-grid';
        if (options.every(option => !option.artwork)) grid.classList.add('cut-picker-grid--text');
        for (const option of options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'cut-picker-option';
          if (option.artwork) {
            const image = document.createElement('img');
            image.src = cutArtworkUrl(option.artwork);
            image.alt = '';
            button.append(image);
          }
          const label = document.createElement('span');
          label.textContent = option.label;
          button.append(label);
          button.addEventListener('click', () => {
            onSelect(option);
            picker.close();
          });
          grid.append(button);
        }
        group.append(grid);
        list.append(group);
      }
      list.scrollTop = 0;
      picker.showModal();
    });
  }

  function bindChoicePicker(selectId, heading) {
    const select = document.getElementById(selectId);
    const trigger = document.createElement('button');
    trigger.id = `${selectId}-trigger`;
    trigger.type = 'button';
    trigger.className = 'input-field cut-picker-trigger cut-picker-trigger--centered';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.append(document.createElement('span'));
    select.after(trigger);
    select.classList.add('hidden');
    const label = select.closest('label');
    if (label) label.htmlFor = trigger.id;
    syncChoicePicker(selectId);

    bindPicker(trigger.id, heading, () => {
      const options = Array.from(select.options)
        .filter(option => !option.disabled && !option.hidden)
        .map(option => ({ label: option.textContent.trim(), value: option.value }));
      return [['', options]];
    }, (option) => {
      select.value = option.value;
      syncChoicePicker(selectId);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  const nameInput = document.getElementById('new-cut-name');
  const presetGroups = [
    ['', [{ label: 'Custom cut', value: '' }]],
    ...CUT_PRESET_GROUPS.map(([label, entries]) => [
      label,
      entries.map(([name, category]) => ({
        label: name, value: name, artwork: getCutArtwork(category, name).artwork,
      })),
    ]),
  ];
  bindPicker('new-cut-preset', 'Choose a cut preset', () => presetGroups, (option) => {
    setCutPickerLabel('new-cut-preset', option.label);
    recipeTools.setPreset(option.value);
    if (!option.value) return;
    nameInput.value = option.value;
    setCutShape('new', `artwork:${option.artwork}`);
    const preset = CUT_PRESET_GROUPS.flatMap(([, cuts]) => cuts).find(([name]) => name === option.value);
    const zone = document.getElementById('new-cut-zone');
    if (preset?.[1] === 'salami') zone.value = 'fermentation';
    syncChoicePicker(zone.id);
    zone.dispatchEvent(new Event('change'));
  });
  const shapeGroups = [
    ['', [{ label: 'Automatic from cut name', value: '' }]],
    ['Artwork', CUT_ARTWORK_OPTIONS],
  ];
  bindPicker('new-cut-shape-trigger', 'Choose artwork', () => shapeGroups, (option) => {
    setCutShape('new', option.value);
    setCutPickerLabel('new-cut-preset', 'Custom cut');
  });
  bindPicker('edit-cut-shape-trigger', 'Choose artwork', () => shapeGroups, (option) => {
    setCutShape('edit', option.value);
  });
  nameInput.addEventListener('input', () => setCutPickerLabel('new-cut-preset', 'Custom cut'));
  bindChoicePicker('new-cut-zone', 'Starting chamber');
  bindChoicePicker('new-cure-method', 'Curing method');
  bindChoicePicker('prep-hang-zone', 'Destination chamber');
  bindChoicePicker('pull-mode', 'Choose an action');
  bindChoicePicker('recipe-zone', 'Starting chamber');
  bindChoicePicker('recipe-artwork', 'Choose artwork');
  bindChoicePicker('recipe-cure-method', 'Curing method');
}

function bindUIEvents() {
  bindCalendar();
  chamberView = bindChamberView({ getZone: () => state.activeTab, onChange: () => {
    renderCutsGrid();
    document.getElementById('cuts-grid').scrollTop = 0;
  } });
  bindDialogBackdrop(chamberView.dialog);
  quickTour = bindQuickTour();
  ensureBottomNavFourthTab();
  removeCompletedAccordionFromSheet();
  const voice = bindVoiceAssistant({
    getCuts: () => state.cuts,
    createCut: async ({ id, logId, name, zone, cutType, weightG }) => {
      const input = { name, zone, cutType, greenWeightG: weightG, startWeightG: weightG };
      await createCutBatch([{ id, logId, input }], state.chambers, state.session?.user?.id);
      await refreshWorkspace().catch(() => showToast('Cut saved. Refresh the workspace to see it.'));
    },
    logWeight: async (cut, action) => {
      await addWeightLog(cut.id, {
        weightG: action.weightG,
        loggedDate: action.date || todayIsoDate(),
      });
      await refreshWorkspace();
    },
    moveCut: (cut, zone) => {
      state.selectedCutId = cut.id;
      if (zone === 'fridge') openPullModalForCut(cut, 'eq_mid_cure', { equalizationOnly: true });
      else openPrepHangModalForCut(cut, zone);
    },
  });
  bindDialogBackdrop(voice);
  const summary = document.getElementById('chamber-summary-strip');
  summary.addEventListener('click', (event) => {
    const button = event.target.closest('[data-summary-sort]');
    if (!button) return;
    const column = button.dataset.summarySort;
    const current = getSummarySort();
    const direction = column === current.column
      ? (current.direction === 'ascending' ? 'descending' : 'ascending')
      : (['loss', 'start', 'final'].includes(column) ? 'descending' : 'ascending');
    state.summarySort[state.activeTab] = { column, direction };
    const restoreFocus = document.activeElement === button;
    renderSummaryStrip();
    if (restoreFocus) summary.querySelector(`[data-summary-sort="${column}"]`)?.focus();
  });

  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitAuth();
  });

  document.getElementById('btn-sign-up').addEventListener('click', () => submitAuth(true));

  const accountMenu = document.getElementById('account-menu');
  document.getElementById('btn-quick-tour').addEventListener('click', () => {
    accountMenu.close();
    quickTour.open(state.session?.user?.id, true);
  });
  const themeButtons = [...document.querySelectorAll('#account-theme [data-theme-mode]')];
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  let themeMode = 'system';
  try {
    const saved = localStorage.getItem('curing-chamber.theme');
    if (themeButtons.some(button => button.dataset.themeMode === saved)) themeMode = saved;
  } catch {
    // The device preference is still available when storage is disabled.
  }
  const renderTheme = () => {
    document.documentElement.dataset.theme = themeMode === 'system'
      ? (systemTheme.matches ? 'dark' : 'light') : themeMode;
    for (const button of themeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.themeMode === themeMode));
    }
  };
  renderTheme();
  systemTheme.addEventListener('change', renderTheme);
  for (const button of themeButtons) {
    button.addEventListener('click', () => {
      themeMode = button.dataset.themeMode;
      renderTheme();
      try {
        localStorage.setItem('curing-chamber.theme', themeMode);
      } catch {
        showToast('Theme changed for this session.');
      }
    });
  }
  chamberSettings = bindChamberSettings({
    getChambers: () => state.chambers,
    getZone: () => state.activeTab,
    onRangesSaved(updated) {
      state.chambers = state.chambers.map(chamber => chamber.id === updated.id ? updated : chamber);
      renderTopAndNav();
    },
  });
  bindDialogBackdrop(chamberSettings.dialog);
  notifications = bindNotifications({
    getWorkspace: () => ({ cuts: state.cuts, chambers: state.chambers, getReadings: chamberSettings.getReadings }),
    openAlert({ zone, cutId }) {
      setActiveTab(zone);
      if (cutId && state.cuts.some(cut => cut.id === cutId && cut.zone === zone && cut.status === 'active')) {
        state.selectedCutId = cutId;
        gridHighlightSelected(cutId);
        openInspectorSheet();
      }
    },
  });
  bindDialogBackdrop(notifications.dialog);
  document.getElementById('btn-notifications').addEventListener('click', () => {
    accountMenu.close();
    notifications.open();
  });
  const exportButton = document.getElementById('btn-workspace-export');
  const exportStatus = document.getElementById('workspace-export-status');
  exportButton.addEventListener('click', async () => {
    const userId = state.session?.user?.id;
    if (!userId) return;
    exportButton.disabled = true;
    exportStatus.textContent = 'Preparing workbook…';
    try {
      const message = await exportWorkspace(userId);
      if (state.session?.user?.id === userId) exportStatus.textContent = message;
    } catch (error) {
      if (state.session?.user?.id === userId) exportStatus.textContent = error.message || 'Could not export the workspace.';
    } finally {
      exportButton.disabled = false;
    }
  });
  document.getElementById('btn-chamber-settings').addEventListener('click', () => {
    accountMenu.close();
    chamberSettings.open();
  });
  const welcomeToggle = document.getElementById('account-play-welcome');
  welcomeToggle.checked = isWelcomeEnabled();
  welcomeToggle.addEventListener('change', () => {
    try {
      localStorage.setItem(WELCOME_PREFERENCE_KEY, welcomeToggle.checked ? 'on' : 'off');
    } catch {
      welcomeToggle.checked = isWelcomeEnabled();
      accountMenu.close();
      showToast('Could not save your appearance setting.');
    }
  });
  bindDialogBackdrop(accountMenu);
  document.getElementById('btn-account').addEventListener('click', () => {
    document.getElementById('account-email').textContent = state.session?.user?.email || '';
    accountMenu.showModal();
  });
  const signOutButton = document.getElementById('btn-sign-out');
  signOutButton.addEventListener('click', async () => {
    signOutButton.disabled = true;
    try {
      await signOut();
      accountMenu.close();
    } catch (error) {
      accountMenu.close();
      showToast(error.message || 'Could not sign out.');
    } finally {
      signOutButton.disabled = false;
    }
  });

  document.querySelectorAll('.bottom-nav .nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.getAttribute('data-nav-tab')));
  });

  document.getElementById('btn-close-inspector-sheet').addEventListener('click', () => closeInspectorSheet(true));
  document.getElementById('inspector-sheet').addEventListener('click', (e) => {
    if (e.target.id === 'inspector-sheet') closeInspectorSheet(true);
  });
  document.getElementById('sheet-weight-input').addEventListener('input', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    updateLossPreview(cut);
  });

  document.getElementById('sheet-weight-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut) return;
    const weightG = parseFloat(document.getElementById('sheet-weight-input').value);
    const loggedDate = document.getElementById('sheet-log-date').value || todayIsoDate();
    const note = document.getElementById('sheet-log-note').value.trim();
    try {
      await addWeightLog(cut.id, { weightG, loggedDate, note });
      document.getElementById('sheet-log-note').value = '';
      await refreshWorkspace();
      closeInspectorSheet(true);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-sheet-prep-hang').addEventListener('click', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (cut) openPrepHangModalForCut(cut, 'curing');
  });

  document.getElementById('btn-sheet-move-chamber').addEventListener('click', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut) return;
    const nextZone = cut.zone === 'fermentation' ? 'curing' : 'fermentation';
    openPrepHangModalForCut(cut, nextZone);
  });

  document.getElementById('btn-sheet-pull-complete').addEventListener('click', async () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut) return;
    if (cut.status === 'completed') {
      await restoreCutToActive(cut, state.chambers);
      state.activeTab = cut.zone || 'curing';
      closeInspectorSheet(false);
      await refreshWorkspace();
      return;
    }
    if (cut.zone === 'fridge') {
      await completeCut(cut);
      closeInspectorSheet(false);
      await refreshWorkspace();
    } else {
      openPullModalForCut(cut, 'finish_complete');
    }
  });

  document.getElementById('btn-sheet-edit-cut').addEventListener('click', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (cut) openEditModalForCut(cut);
  });

  document.getElementById('btn-sheet-delete-cut').addEventListener('click', async () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut) return;
    const confirmed = await openConfirmModal({
      title: 'Delete Cut',
      message: `Delete "${cut.name}"? This cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (!confirmed) return;
    await deleteCut(cut.id);
    closeInspectorSheet(false);
    await refreshWorkspace();
  });

  /* Add Cut Modal */
  const addField = id => document.getElementById(id);
  const addForm = addField('add-cut-form');
  const batchMode = addField('new-cut-batch');
  const batchCount = addField('new-batch-count');
  const batchFields = addField('new-batch-fields');
  const batchWeights = addField('new-batch-weights');
  const saveStatus = addField('new-cut-save-status');
  const saveCut = addField('btn-create-cut');
  let pendingBatch = null;
  const weightInputs = () => [...batchWeights.querySelectorAll('input')];
  const batchTotal = () => weightInputs().reduce((sum, input) => sum + (input.valueAsNumber || 0), 0);

  function syncBatchFields() {
    const enabled = batchMode.checked;
    batchFields.classList.toggle('hidden', !enabled);
    batchCount.disabled = !enabled;
    for (const id of ['new-green-weight', 'new-start-weight']) {
      addField(id).disabled = enabled;
      addField(`${id}-label`).classList.toggle('hidden', enabled);
    }
    if (enabled && !batchCount.validity.valid) return;
    const count = enabled ? batchCount.valueAsNumber : 0;
    while (batchWeights.childElementCount > count) batchWeights.lastElementChild.remove();
    while (batchWeights.childElementCount < count) {
      const label = document.createElement('label');
      label.className = 'field-label';
      label.textContent = `Piece ${batchWeights.childElementCount + 1} (g)`;
      const input = document.createElement('input');
      Object.assign(input, { type: 'number', inputMode: 'decimal', min: '0.1', step: 'any', required: true,
        className: 'input-field mono', placeholder: 'e.g., 880' });
      label.append(input);
      batchWeights.append(label);
    }
    saveCut.textContent = count > 1 ? `Create ${count} Cuts` : 'Create Cut';
    recipeTools.refreshDraft();
  }

  batchMode.addEventListener('change', syncBatchFields);
  batchCount.addEventListener('input', syncBatchFields);
  batchWeights.addEventListener('input', () => recipeTools.refreshDraft());
  addForm.addEventListener('reset', () => queueMicrotask(() => {
    pendingBatch = null;
    addForm.inert = false;
    saveStatus.hidden = true;
    syncBatchFields();
  }));
  batchCount.required = true;
  const getDraft = () => {
    const zone = addField('new-cut-zone').value;
    return {
      zone,
      weight: batchMode.checked ? batchTotal() : Number(addField(zone === 'fridge' ? 'new-green-weight' : 'new-start-weight').value),
      isBatch: batchMode.checked,
      artwork: addField('new-cut-shape').value,
      cureMethod: addField('new-cure-method').value,
      targetMinPct: Number(addField('new-target-min').value),
      targetMaxPct: Number(addField('new-target-max').value),
      fermentationHours: Number(addField('new-ferment-hours').value),
      readyDate: zone === 'fridge' ? addField('new-fridge-ready').value : null,
    };
  };
  recipeTools = bindRecipeTools({
    getUserId: () => state.session?.user?.id,
    getDraft,
    syncPicker: syncChoicePicker,
    applyRecipe(recipe, weight) {
      if (addField('add-cut-modal').classList.contains('hidden')) openAddCutModal();
      const zone = recipe.starting_zone;
      addField('new-cut-name').value = recipe.name;
      const preset = recipe.presets?.[0] || '';
      setCutPickerLabel('new-cut-preset', preset || 'Custom cut');
      recipeTools.setPreset(preset);
      setCutShape('new', recipe.cut_type);
      addField('new-cut-zone').value = zone;
      addField('new-cure-method').value = recipe.cure_method;
      if (recipe.target_min_pct != null) addField('new-target-min').value = recipe.target_min_pct;
      if (recipe.target_max_pct != null) addField('new-target-max').value = recipe.target_max_pct;
      if (recipe.fermentation_hours != null) addField('new-ferment-hours').value = recipe.fermentation_hours;
      const start = parseIsoDateOnly(addField('new-fridge-start').value) || new Date();
      if (zone === 'fridge' && recipe.eq_days) {
        addField('new-fridge-ready').value = formatOffsetIsoDate(recipe.eq_days, start);
      }
      if (!batchMode.checked && weight > 0) addField(zone === 'fridge' ? 'new-green-weight' : 'new-start-weight').value = weight;
      syncChoicePicker('new-cut-zone');
      syncChoicePicker('new-cure-method');
      toggleAddZoneFields();
    },
  });
  recipeTools.dialogs.forEach(bindDialogBackdrop);
  addField('new-cut-tools').addEventListener('click', () => recipeTools.openTools());
  addField('sheet-recipe-snapshot').addEventListener('click', () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (cut) recipeTools.showSnapshot(cut);
  });
  bindCutPickers();
  bindPlusFabGestures();
  bindAddCutDismissGestures();
  document.getElementById('new-cut-zone').addEventListener('change', toggleAddZoneFields);
  document.getElementById('btn-close-add-cut').addEventListener('click', () => closeAddCutModal(true));
  document.getElementById('btn-cancel-add-cut').addEventListener('click', () => closeAddCutModal(true));

  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const zone = document.getElementById('new-cut-zone').value;
    if (saveCut.disabled) return;
    saveCut.disabled = true;
    addForm.dataset.saving = 'true';
    try {
      const input = {
          name: document.getElementById('new-cut-name').value.trim(),
          zone,
          cutType: document.getElementById('new-cut-shape').value,
          cureMethod: document.getElementById('new-cure-method').value,
          greenWeightG: document.getElementById('new-green-weight').value,
          startDate: zone === 'fridge'
            ? document.getElementById('new-fridge-start').value
            : document.getElementById('new-chamber-start').value,
          readyDate: document.getElementById('new-fridge-ready').value,
          startWeightG: document.getElementById('new-start-weight').value,
          targetMinPct: document.getElementById('new-target-min').value,
          targetMaxPct: document.getElementById('new-target-max').value,
          fermentationTargetHours: document.getElementById('new-ferment-hours').value,
          fermentationStartTime: document.getElementById('new-ferment-start-time').value,
          notes: document.getElementById('new-cut-notes').value.trim(),
      };
      if (batchMode.checked && !pendingBatch) {
        const weights = weightInputs().map(field => field.valueAsNumber);
        if (!weights.length || weights.some(weight => !(weight > 0))) {
          throw new Error('Enter a weight for each piece.');
        }
        pendingBatch = {
          userId: state.session?.user?.id,
          chambers: state.chambers,
          pieces: weights.map((weight, index) => ({
            id: crypto.randomUUID(),
            logId: crypto.randomUUID(),
            input: {
              ...input,
              name: weights.length === 1 ? input.name : `${input.name} ${index + 1}`,
              greenWeightG: weight,
              startWeightG: weight,
              recipeSnapshot: recipeTools.makeSnapshot(weight),
            },
          })),
        };
      }
      if (pendingBatch) {
        addForm.inert = true;
        saveStatus.hidden = false;
        saveStatus.textContent = `Saving ${pendingBatch.pieces.length} cuts…`;
      }
      const created = pendingBatch
        ? await createCutBatch(pendingBatch.pieces, pendingBatch.chambers, pendingBatch.userId)
        : await createCut({ ...input, recipeSnapshot: recipeTools.makeSnapshot() }, state.chambers);
      pendingBatch = null;
      closeAddCutModal(false);
      state.activeTab = zone;
      state.selectedCutId = created.id;
      await refreshWorkspace();
    } catch (err) {
      if (pendingBatch) {
        saveStatus.textContent = `${err.message} Tap Retry batch to finish saving these same pieces.`;
        saveCut.textContent = 'Retry batch';
      } else {
        showToast(err.message);
      }
    } finally {
      delete addForm.dataset.saving;
      saveCut.disabled = false;
    }
  });

  /* Prep & Hang Modal */
  document.getElementById('prep-hang-zone').addEventListener('change', togglePrepHangZoneFields);
  document.getElementById('btn-close-prep-hang').addEventListener('click', () => document.getElementById('prep-hang-modal').classList.add('hidden'));
  document.getElementById('btn-cancel-prep-hang').addEventListener('click', () => document.getElementById('prep-hang-modal').classList.add('hidden'));

  document.getElementById('prep-hang-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut) return;
    const zone = document.getElementById('prep-hang-zone').value;
    try {
      await hangFridgeCutInChamber(
        cut,
        {
          zone,
          hangWeightG: document.getElementById('prep-hang-weight').value,
          hangDate: document.getElementById('prep-hang-date').value,
          targetMinPct: document.getElementById('prep-hang-min').value,
          targetMaxPct: document.getElementById('prep-hang-max').value,
          fermentationTargetHours: document.getElementById('prep-hang-hours').value,
          fermentationStartTime: document.getElementById('prep-hang-start-time').value,
          notes: document.getElementById('prep-hang-notes').value.trim(),
        },
        state.chambers
      );
      document.getElementById('prep-hang-modal').classList.add('hidden');
      closeInspectorSheet(false);
      state.activeTab = zone;
      await refreshWorkspace();
    } catch (err) {
      showToast(err.message);
    }
  });

  /* Pull Modal */
  document.getElementById('pull-mode').addEventListener('change', () => {
    const mode = document.getElementById('pull-mode').value;
    document.getElementById('pull-eq-options').classList.toggle('hidden', mode === 'finish_complete');
  });
  document.getElementById('btn-close-pull-modal').addEventListener('click', () => document.getElementById('pull-modal').classList.add('hidden'));
  document.getElementById('btn-cancel-pull-modal').addEventListener('click', () => document.getElementById('pull-modal').classList.add('hidden'));

  document.getElementById('pull-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const targetId = document.getElementById('pull-modal').dataset.targetCutId || state.selectedCutId;
    const cut = state.cuts.find((c) => c.id === targetId);
    if (!cut) return;
    const mode = document.getElementById('pull-mode').value;
    const notes = document.getElementById('pull-notes').value.trim();

    if (mode === 'finish_complete') {
      await completeCut(cut, notes);
    } else {
      const days = parseInt(document.getElementById('pull-eq-days').value, 10) || 7;
      const readyDate = document.getElementById('pull-eq-ready-date').value || formatOffsetIsoDate(days);
      const pmEl = document.getElementById('pull-modal');
      const dropTargetId = pmEl?.dataset.dropHoverTargetId || null;
      const dropSide = pmEl?.dataset.dropHoverSide || null;
      if (pmEl) {
        delete pmEl.dataset.dropHoverTargetId;
        delete pmEl.dataset.dropHoverSide;
      }
      pmEl?.classList.add('hidden');
      closeInspectorSheet(false);

      cut.stage = 'fridge';
      cut.zone = 'fridge';
      cut.status = 'active';
      cut.cure_method = 'eq_vacuum';
      cut.sheet_status = normalizeFridgeStatus(mode === 'eq_post_cure' ? 'Post-Cure EQ' : 'Mid-Cure EQ');
      cut.ready_date = readyDate;
      state.activeTab = 'fridge';
      state.selectedCutId = cut.id;
      renderAll();

      await pullCutToFridge(cut, { mode, days, readyDate, notes }, state.chambers);
      if (dropTargetId) {
        await placeCutAtTargetPosition(cut.id, 'fridge', dropTargetId, dropSide);
      }
      await refreshWorkspace();
      return;
    }

    document.getElementById('pull-modal').classList.add('hidden');
    closeInspectorSheet(false);
    await refreshWorkspace();
  });

  /* Edit Cut Modal */
  document.getElementById('btn-close-edit-cut').addEventListener('click', () => document.getElementById('edit-cut-modal').classList.add('hidden'));
  document.getElementById('btn-cancel-edit-cut').addEventListener('click', () => document.getElementById('edit-cut-modal').classList.add('hidden'));

  document.getElementById('edit-cut-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut) return;
    const isFridge = cut.zone === 'fridge';
    const name = document.getElementById('edit-cut-name').value.trim();
    const cutType = document.getElementById('edit-cut-shape').value;
    const patch = {
      name,
      cut_type: getExplicitCutArtwork(cutType) ? cutType : normalizeCutSilhouette(cutType, name),
      start_date: document.getElementById('edit-cut-start-date').value || cut.start_date,
      notes: document.getElementById('edit-cut-notes').value.trim(),
    };

    try {
      if (isFridge) {
        const rawGw = document.getElementById('edit-cut-green-weight').value;
        const gw = rawGw === '' ? 0 : parseFloat(rawGw);
        if (isNaN(gw) || gw < 0) throw new Error('Weight must be 0g or greater.');
        patch.green_weight_g = gw;
        patch.current_weight_g = gw;
        patch.ready_date = document.getElementById('edit-cut-ready-date').value || cut.ready_date;
      } else {
        const sw = parseFloat(document.getElementById('edit-cut-start-weight').value);
        if (isNaN(sw) || sw <= 0) throw new Error('Starting weight must be greater than 0g.');
        patch.start_weight_g = sw;
        patch.target_min_pct = parseFloat(document.getElementById('edit-cut-min').value) || 30;
        patch.target_max_pct = parseFloat(document.getElementById('edit-cut-max').value) || 35;
      }

      await updateCut(cut.id, patch);
      document.getElementById('edit-cut-modal').classList.add('hidden');
      await refreshWorkspace();
    } catch (err) {
      showToast(err.message);
    }
  });

  
  const bindConfirmBtn = (id, val) => {
    const el = document.getElementById(id);
    if (!el || el.dataset.confirmBound) return;
    el.dataset.confirmBound = '1';
    const onTap = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeConfirmModal(val);
    };
    el.addEventListener('click', onTap);
    el.addEventListener('pointerup', onTap);
  };
  bindConfirmBtn('btn-close-confirm-modal', false);
  bindConfirmBtn('btn-cancel-confirm-modal', false);
  bindConfirmBtn('btn-accept-confirm-modal', true);
  const confirmBackdrop = document.getElementById('confirm-modal');
  if (confirmBackdrop && !confirmBackdrop.dataset.confirmBound) {
    confirmBackdrop.dataset.confirmBound = '1';
    confirmBackdrop.addEventListener('click', (ev) => {
      if (ev.target === confirmBackdrop) closeConfirmModal(false);
    });
  }

  bindGlobalDrag();
  bindChamberHorizontalSwipe();
  bindSheetSwipeToClose();
  if (!window._pinchGuardBound) {
    window._pinchGuardBound = true;
    document.addEventListener('gesturestart', (ev) => ev.preventDefault(), { passive: false });
    document.addEventListener('touchmove', (ev) => {
      if (ev.touches && ev.touches.length > 1) {
        const tag = ev.target && ev.target.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          ev.preventDefault();
        }
      }
    }, { passive: false });
  }
}

async function syncAuthScreen(session) {
  const sameUser = session && state.session?.user?.id === session.user?.id;
  if (!sameUser) {
    state.cuts = [];
    state.chambers = [];
  }
  state.session = session;
  notifications?.setUser(session?.user?.id || null);
  chamberSettings?.setUser(session?.user?.id || null);
  const authScreen = document.getElementById('auth-screen');
  const appShell = document.getElementById('app-shell');

  if (!session) {
    quickTour?.close();
    recipeTools?.signOut();
    document.getElementById('workspace-export-status').textContent = '';
    document.getElementById('account-menu').close();
    document.getElementById('voice-assistant').close();
    authScreen.classList.remove('hidden');
    appShell.classList.add('hidden');
    return;
  }

  if (sameUser && !appShell.classList.contains('hidden')) return;
  authScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  try {
    await refreshWorkspace();
    if (state.session?.user?.id === session.user.id) quickTour?.open(session.user.id);
  } catch (err) {
    showToast(`Load error: ${err.message}`);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  bindUIEvents();
  const [, session] = await Promise.all([
    playWelcome(),
    getSession().catch(error => {
      setAuthError(error.message || 'Could not check your session. Please sign in.');
      return null;
    }),
  ]);
  await syncAuthScreen(session);
  onAuthStateChange((nextSession) => {
    if (!state.authInProgress) syncAuthScreen(nextSession);
  });
});
