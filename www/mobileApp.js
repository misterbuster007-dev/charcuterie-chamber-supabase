import { supabase } from './core/supabaseClient.js';
import {
  getSession,
  onAuthStateChange,
  signInWithEmail,
  signUpWithEmail,
  signInAsGuest,
  signInWithGoogle,
  addEmailToAccount,
  deleteAccount,
  clearLocalSession,
  signOut,
  fetchWorkspaceData,
  createCut,
  updateCut,
  canRevertCuringToFridgeEq,
  revertCuringCutToFridgeEq,
  deleteCut,
  addWeightLog,
  updateWeightLog,
  deleteWeightLog,
  hangFridgeCutInChamber,
  pullCutToFridge,
  completeCut,
  createCutBatch,
  correctCutHistoryDate,
} from './core/api.js?v=revert-eq-2';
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
  getCutEqRests,
  isCuringReturn,
  hasCuringBaseline,
  suggestedWeighInDate,
  currentBaselineLog,
  isInitialWeightLog,
  computeCutMetrics,
  canEnterPostCureEq,
  getInitialCuringForecast,
  computeFridgeScheduleInfo,
  computeFermentationInfo,
  getFermentationStart,
  WEIGHT_LOSS_ALERT_BUFFER,
} from './core/curingMath.js?v=completion-prompt-1';
import {
  CUT_ARTWORK_OPTIONS,
  CUT_PRESET_GROUPS,
  getCutArtwork,
  getExplicitCutArtwork,
} from './core/cutArtwork.js?v=chamber-summary';
import { bindVoiceAssistant } from './core/voiceAssistant.js?v=voice-followups';
import { bindChamberSettings } from './core/chamberSettings.js?v=settings-sections-6';
import { formatChamberRange } from './core/chamberRanges.js';
import { renderCutProgress, renderStageTimer } from './core/cutProgress.js?v=workshop-42';
import { bindCalendar } from './core/calendar.js?v=dialog-buttons-2';
import { bindNumberPicker } from './core/numberPicker.js?v=number-picker-1';
import { bindChamberView } from './core/chamberView.js?v=workshop-79';
import { batchPieceLabel, bindBatchView } from './core/batchView.js?v=workshop-98';
import { bindNotifications } from './core/notifications.js?v=notif-open-1';
import { createOnboarding } from './core/onboarding.js?v=workshop-106';

import { exportWorkspace } from './core/workspaceExport.js';
import { bindRecipeTools } from './core/recipes.js?v=workshop-83';

let chamberSettings;
let notifications;
let chamberView;
let batchView;
const viewStack = [];
function pushView(restore) { viewStack.push(restore); }
function popView() { const restore = viewStack.pop(); if (restore) restore(); }
function hasView() { return viewStack.length > 0; }
let recipeTools;
let onboarding;

const CHAMBERS_ORDER = ['fridge', 'fermentation', 'curing'];
const SWIPE_ORDER = ['workshop', 'fridge', 'fermentation', 'curing'];

const RING_COLORS = {
  sky: 'var(--sky)',
  teal: 'var(--teal)',
  amber: 'var(--amber)',
  lime: 'var(--chamber-temperature)',
  emerald: 'var(--emerald)',
  rose: 'var(--rose)',
};

const state = {
  session: null,
  authInProgress: false,
  chambers: [],
  cuts: [],
  activeTab: 'workshop',
  chamberSlideDir: 0,
  selectedCutId: '',
  holdState: null,
  drag: null,
  chamberSwipe: null,
     sheetSwipe: null,
   batchSwipe: null,
  addModalSwipe: null,
  fabSwipe: null,
  suppressClickUntil: 0,
  edgeTimer: null,
  edgeDir: 0,
  toastTimer: null,
  sheetCloseTimer: null,
  workshopScrollTop: 0,
  savedWorkshopScrollTop: 0,
  archiveOpenBehindInspector: false,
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

function renderListThumbnail(cuts) {
  const visible = cuts.slice(0, 3);
  return `<div class="cut-list-thumbnail${visible.length > 1 ? ' cut-list-thumbnail--stack' : ''}">${visible.map((cut, index) => {
    const { artwork } = computeVisualDimensions(cut);
    return `<span class="cut-list-thumb-layer" style="--thumb-offset:${index - (visible.length - 1) / 2}">${renderCutArtwork(artwork, 44, 44)}</span>`;
  }).join('')}</div>`;
}

function renderWorkshopFeaturedArt(cuts) {
  const visible = (cuts || []).slice(0, 3);
  if (!visible.length) return '';
  if (visible.length === 1) {
    const dim = computeVisualDimensions(visible[0]);
    return dim ? renderCutArtwork(dim.artwork, dim.widthPx, dim.heightPx) : '';
  }
  return `<div class="cut-list-thumbnail cut-list-thumbnail--stack" style="width:100%;height:100%;display:grid;place-items:center;">${visible.map((cut, index) => {
    const { artwork } = computeVisualDimensions(cut);
    const offset = index - (visible.length - 1) / 2;
    return `<span class="cut-list-thumb-layer" style="--thumb-offset:${offset};transform:translate(calc(${offset} * 12px), calc(${offset} * 8px))">${renderCutArtwork(artwork, 52, 52)}</span>`;
  }).join('')}</div>`;
}

function formatShortDate(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1].slice(-2)}`;
  return String(isoStr).slice(0, 8);
}

const progressPalette = {
  blue: [66, 165, 245],
  teal: [0, 188, 212],
  green: [76, 175, 80],
  yellow: [255, 193, 7],
  red: [244, 67, 54],
};

function blendProgress(from, to, fraction) {
  const ratio = Math.max(0, Math.min(1, fraction));
  return 'rgb(' + from.map((channel, index) => Math.round(channel + (to[index] - channel) * ratio)).join(', ') + ')';
}

function weightProgressColor(loss, lower, upper) {
  const { blue, teal, green, yellow, red } = progressPalette;
  const tealAt = lower / 3;
  if (loss > upper + WEIGHT_LOSS_ALERT_BUFFER) return blendProgress(red, red, 0);
  if (loss > upper) return blendProgress(yellow, yellow, 0);
  if (loss < tealAt) return blendProgress(blue, teal, loss / tealAt);
  if (loss < lower) return blendProgress(teal, green, (loss - tealAt) / (lower - tealAt));
  if (lower === upper) return blendProgress(green, green, 0);
  return blendProgress(green, yellow, (loss - lower) / (upper - lower));
}

function timerProgressColor(percent, overdue) {
  const { blue, teal, green, red } = progressPalette;
  if (overdue) return blendProgress(red, red, 0);
  if (percent == null) return 'sky';
  if (percent < 80) return blendProgress(blue, teal, percent / 80);
  return blendProgress(teal, green, (percent - 80) / 20);
}

function progressColor(tone) {
  return RING_COLORS[tone] || tone || RING_COLORS.sky;
}

function progressPill(label, tone) {
  return `<span class="pill-badge progress-pill" style="--progress-color:${progressColor(tone)}">${label}</span>`;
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
  const stroke = progressColor(color);

  return `
    <div class="ring-overlay" style="--ring-accent:${stroke}" aria-hidden="true">
      <svg class="ring-svg" viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="${r}" fill="var(--bg-card)" stroke="var(--border)" stroke-width="2.25"/>
        <circle cx="16" cy="16" r="${r}" fill="none" stroke="${stroke}" stroke-width="2.25"
          stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"/>
      </svg>
      ${label ? `<span class="ring-label">${label}</span>` : ''}
    </div>
  `;
}

function renderHangingStage(cut, ring = '') {
  const dim = computeVisualDimensions(cut);
  return `
    <div class="cut-stage-box cut-stage-box--hanging">
      <div class="cut-visual-wrap" data-artwork="${dim.artwork}" style="--art-height:${dim.heightPx}px">
        <div class="hanger-stack" aria-hidden="true">
          <div class="hook-loop"></div>
          <div class="hook-line"></div>
        </div>
        ${renderCutArtwork(dim.artwork, dim.widthPx, dim.heightPx)}
        ${ring}
      </div>
    </div>
  `;
}

function renderCardArtwork(cuts, zone, view, percent, tone) {
  if (view === 'list') return renderListThumbnail(cuts);
  const ring = percent == null ? '' : renderProgressRing(percent, tone, `${Math.round(percent)}%`);
  const visible = cuts.slice(0, 3);
  return `<div class="cut-card-art ${cuts.length > 1 ? 'cut-card-art--stack' : ''}" style="--art-front-offset:${(visible.length - 1) / 2}">
    ${visible.map((cut, index) => {
      const art = zone === 'fridge' ? renderFridgeStage(cut) : zone === 'completed' ? renderCompletedStage(cut)
        : renderHangingStage(cut, index === visible.length - 1 ? ring : '');
      return `<div class="cut-card-art-layer" style="--art-layer:${index};--art-offset:${index - (visible.length - 1) / 2}">${art}</div>`;
    }).join('')}
    ${zone === 'fridge' ? ring : ''}
  </div>`;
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
  nav.querySelector('[data-nav-tab="completed"]')?.remove();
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
    guest: 'Starting guest workspace…',
    verified: 'Signed in',
  }[stage] || '';
}

function isGuestUser(user = state.session?.user) {
  return Boolean(user && (user.is_anonymous || !user.email));
}

async function continueAsGuest() {
  if (state.authInProgress) return;
  state.authInProgress = true;
  setAuthError('');
  setAuthStage('guest');
  try {
    const { session } = await signInAsGuest();
    if (!session) throw new Error('Guest mode did not return a session. Please try again.');
    setAuthStage('verified');
    await new Promise(resolve => setTimeout(resolve, 300));
    await syncAuthScreen(session);
    setAuthStage();
    showToast('Guest workspace ready. Add an email in Account to sign in on other devices.');
  } catch (error) {
    setAuthStage();
    setAuthError(error.message || 'Could not start guest mode. Please try again.');
  } finally {
    state.authInProgress = false;
  }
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
  if (zone === 'workshop' || zone === 'completed') {
    return { title: 'Workshop', env: "Today's agenda" };
  }
  const found = state.chambers.find((c) => c.zone_key === zone);
  if (found) {
    return {
      title: found.name,
      env: [formatChamberRange(found.temp_range, '°C'), formatChamberRange(found.humidity_range, '% RH')].filter(Boolean).join(' • ') || 'No range set',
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

function escapeCardName(name) {
  const text = document.createElement('span');
  text.textContent = name || '';
  return text.innerHTML;
}

function originalCutStart(cut) {
  if (cut.original_start_date) return cut.original_start_date;
  return [cut.start_date, cut.chamber_start_date, cut.last_fermentation_started_at,
    ...(cut.initial_stages ?? []).map(stage => stage.started_at)]
    .filter(Boolean).map(value => value.slice(0, 10)).filter(parseIsoDateOnly).sort()[0];
}

function fridgeProgress(cut, today = todayIsoDate()) {
  const start = parseIsoDateOnly(cut.start_date);
  const end = parseIsoDateOnly(cut.ready_date);
  if (!start || !end || end < start) return null;
  const now = parseIsoDateOnly(today);
  if (now >= end) return 100;
  if (now <= start) return 0;
  return (now - start) / (end - start) * 100;
}

function renderListProgress(percent, tone, zone) {
  if (percent == null) return '';
  const label = zone === 'fridge' ? 'EQ progress' : zone === 'fermentation' ? 'Fermentation progress' : 'Curing progress';
  return `<progress class="batch-card-progress" aria-label="${label}" max="100" value="${percent}" style="--batch-progress-color:${progressColor(tone)}"></progress>`;
}

function renderEqVisualDetails(status, weight, countdown, readyDate) {
  return `<div class="cut-card-info">
    <div class="cut-batch-summary">${status}</div>
    <div class="cut-weight">${weight || '—'}</div>
    <div class="cut-meta cut-meta--countdown">${countdown}</div>
    <div class="cut-meta">${readyDate ? 'Target: ' + readyDate : ''}</div>
  </div>`;
}

function renderCompletedWeights(start, final, loss) {
  const formatWeight = value => value > 0
    ? value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' g' : '—';
  return `<div class="cut-weight">
    <span class="cut-weight-reference" title="Starting weight">${formatWeight(start)}</span>
    <span class="cut-weight-reference" aria-hidden="true">→</span>
    <span class="cut-weight--final" title="Final weight">${formatWeight(final)}</span>
  </div>
  <div class="cut-meta">${loss == null ? 'Weight loss: —' : `Weight ${loss < 0 ? 'gain' : 'loss'}: ${Math.abs(loss).toFixed(1)}%`}</div>`;
}

function renderBatchPieceCard(cut, { showChamber = true } = {}) {
  const zone = cut.status === 'completed' ? 'completed' : cut.zone;
  const name = escapeCardName(batchPieceLabel(cut));
  const date = formatShortDate(originalCutStart(cut)) || '—';
  const w = getLatestCutWeight(cut, cut.logs);
  const chamber = showChamber ? `<div class="cut-meta">${escapeCardName(getChamberMeta(zone).title)}</div>` : '';
  if (zone === 'completed') {
    const startWeight = Number(cut.start_weight_g);
    const weightChange = startWeight > 0 && w > 0 ? (startWeight - w) / startWeight * 100 : null;
    const completedAt = parseDateFlexible(cut.completed_at);
    const doneDate = completedAt ? formatShortSlashedDate(completedAt) : '—';
    return `<div class="cut-card-top"><span title="Start date">${date}</span><span class="pill-badge emerald" title="Completion date">${doneDate}</span></div>
      ${renderListThumbnail([cut])}
      <div class="cut-card-info">
        <div class="cut-name">${name}</div>
        ${renderCompletedWeights(startWeight, w, weightChange)}
        ${chamber}
      </div>`;
  }
  if (zone === 'fridge') {
    const sched = computeFridgeScheduleInfo(cut);
    const statusLabel = normalizeFridgeStatus(cut.sheet_status);
    const formattedReady = cut.ready_date
      ? (formatShortSlashedDate(parseIsoDateOnly(cut.ready_date)) || formatShortDate(cut.ready_date)) : '';
    const percent = fridgeProgress(cut);
    const tone = timerProgressColor(percent, sched.daysRemaining < 0);
    return `<div class="cut-card-top"><span title="Start date">${date}</span>${progressPill(statusLabel, tone)}</div>
      ${renderListThumbnail([cut])}
      <div class="cut-card-info">
        <div class="cut-name">${name}</div>
        <div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>
        <div class="cut-meta cut-meta--countdown">${formattedReady ? `${sched.countdownLabel} · Target ${formattedReady}` : sched.countdownLabel}</div>
        ${chamber}
        ${renderListProgress(percent, tone, 'fridge')}
      </div>`;
  }
  const m = computeCutMetrics(cut, cut.logs);
  const ferment = zone === 'fermentation' ? computeFermentationInfo(cut) : null;
  const tone = ferment ? timerProgressColor(ferment.remainingHours == null ? null : ferment.progressPct, ferment.overdueHours > 0)
    : weightProgressColor(m.lossPct, m.lossMin, m.lossMax);
  const completionPct = ferment?.remainingHours === null ? null : computeCompletionPct(cut, m, ferment);
  const startWeight = Number(cut.start_weight_g);
  const stageValue = ferment ? formatCompactFermentationTiming(ferment.remainingHours == null ? null : ferment.remainingHours - ferment.overdueHours) : `${m.lossPct.toFixed(1)}%`;
  const meta = ferment
    ? (ferment.remainingHours == null ? 'Set a start time' : `Elapsed: ${ferment.elapsedHours.toFixed(1)}h`)
    : (w > 0 && m.targetWeight > 0 ? (w > m.targetWeight ? `${Math.ceil(w - m.targetWeight)}g to target` : 'At target weight') : `Target: ${m.targetWeight}g`);
  const weightHtml = ferment
    ? `<div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>`
    : `<div class="cut-weight">
        <span title="Current weight">${w > 0 ? `${w}g` : '—'}</span>
        <span class="cut-weight-reference" aria-hidden="true">/</span>
        <span class="cut-weight-reference" title="Starting weight">${startWeight > 0 ? `${startWeight}g` : '—'}</span>
      </div>`;
  return `<div class="cut-card-top"><span title="Start date">${date}</span>${progressPill(stageValue, tone)}</div>
    ${renderListThumbnail([cut])}
    <div class="cut-card-info">
      <div class="cut-name">${name}</div>
      ${weightHtml}
      <div class="cut-meta">${meta}</div>
      ${chamber}
      ${renderListProgress(completionPct, tone, zone)}
    </div>`;
}

function getBatchCardSummary(cuts, zone) {
  const starts = cuts.map(originalCutStart).filter(Boolean).sort();
  const first = starts[0];
  const last = starts.at(-1);
  const firstDate = parseIsoDateOnly(first);
  const lastDate = parseIsoDateOnly(last);
  const date = firstDate && lastDate && first !== last
    ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).formatRange(firstDate, lastDate)
    : formatShortDate(first);
  const compactDate = first && first !== last
    ? `${first.slice(0, 7) === last.slice(0, 7) ? first.slice(8, 10) : formatShortDate(first).slice(0, 5)}–${formatShortDate(last).slice(0, 5)}`
    : date;
  if (zone === 'completed') {
    const starts = cuts.map(cut => Number(cut.start_weight_g));
    const finals = cuts.map(cut => getLatestCutWeight(cut, cut.logs));
    const total = weights => weights.every(weight => weight > 0) ? weights.reduce((sum, weight) => sum + weight, 0) : 0;
    const start = total(starts), final = total(finals);
    const completionDates = cuts.map(cut => parseDateFlexible(cut.completed_at)).filter(Boolean).map(Number).sort((a, b) => a - b);
    const firstDone = completionDates[0], lastDone = completionDates.at(-1);
    const doneDate = firstDone ? formatShortSlashedDate(new Date(firstDone)) : '—';
    const lastDoneDate = lastDone ? formatShortSlashedDate(new Date(lastDone)) : doneDate;
    return {
      date, compactDate, start, final,
      loss: start && final ? (start - final) / start * 100 : null,
      doneDate: lastDoneDate === doneDate ? doneDate : `${doneDate}–${lastDoneDate}`,
    };
  }
  if (zone === 'curing') {
    let start = 0, current = 0, minLoss = 0, maxLoss = 0, gramsToTarget = 0;
    for (const cut of cuts) {
      const base = Number(cut.start_weight_g);
      const weight = getLatestCutWeight(cut, cut.logs);
      if (!(base > 0) || !(weight > 0)) continue;
      const metrics = computeCutMetrics(cut, cut.logs);
      start += base;
      current += weight;
      minLoss += base * metrics.lossMin / 100;
      maxLoss += base * metrics.lossMax / 100;
      gramsToTarget += Math.max(0, weight - metrics.targetWeight);
    }
    if (!start) return { date, compactDate };
    const loss = start - current;
    const percent = Math.max(0, Math.min(100, minLoss ? loss / minLoss * 100 : 100));
    const grams = value => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
    return {
      date, compactDate, percent, tone: weightProgressColor(loss / start * 100, minLoss / start * 100, maxLoss / start * 100),
      value: `${(loss / start * 100).toFixed(1)}%`,
      detail: `${grams(current)} / ${grams(start)} g`,
      remainingDetail: gramsToTarget > 0 ? `${Math.ceil(gramsToTarget)}g to target` : 'At target weight',
    };
  }
  const knownWeights = cuts.map(cut => getLatestCutWeight(cut, cut.logs)).filter(weight => weight > 0);
  const totalWeight = knownWeights.reduce((total, weight) => total + weight, 0);
  const totalWeightLabel = knownWeights.length === cuts.length ? 'total' : 'logged';
  if (zone === 'fermentation') {
    const now = Date.now();
    const timers = cuts.flatMap(cut => {
      const start = getFermentationStart(cut);
      if (!start) return [];
      const timing = computeFermentationInfo(cut, now);
      return [{ start: +start, end: +start + timing.targetHours * 3600000, timing }];
    }).sort((a, b) => a.end - b.end);
    const next = timers[0];
    if (!next) return { date, compactDate, totalWeight, totalWeightLabel, detail: 'Set a start time' };
    const due = timers.filter(timer => timer.end <= now).length;
    const nextDate = new Date(next.end);
    const checkDate = nextDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const checkTime = nextDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s(?=[ap]m$)/i, '');
    return {
      date, compactDate, totalWeight, totalWeightLabel, percent: next.timing.progressPct, tone: timerProgressColor(next.timing.progressPct, next.end < now),
      value: due ? `${due} due` : formatCompactFermentationTiming(next.timing.remainingHours),
      detail: `Check ${checkDate} ${checkTime}`,
    };
  }
  const today = todayIsoDate();
  const next = cuts.filter(cut => parseIsoDateOnly(cut.ready_date)).sort((a, b) => a.ready_date.localeCompare(b.ready_date)).at(-1);
  const labels = new Set(cuts.map(cut => normalizeFridgeStatus(cut.sheet_status)));
  const countdown = next ? computeFridgeScheduleInfo(next, today).countdownLabel : '';
  const readyDate = next ? formatShortDate(next.ready_date) : '';
  return {
    date, compactDate, value: labels.size === 1 ? [...labels][0] : 'EQ',
    totalWeight,
    totalWeightLabel,
    percent: next ? fridgeProgress(next, today) : null,
    tone: timerProgressColor(next ? fridgeProgress(next, today) : null, next?.ready_date < today),
    countdown,
    readyDate,
    detail: next ? `${countdown} · Due ${readyDate}` : '',
  };
}

function renderWorkshop() {
  const grid = document.getElementById('cuts-grid');
  if (!grid) return;
  const cabinet = grid.closest('.fridge-cabinet-shell');
  if (cabinet?.parentNode) {
    cabinet.parentNode.insertBefore(grid, cabinet);
    cabinet.remove();
  }
  grid.style.display = 'block';
  grid.style.gridTemplateColumns = 'minmax(0, 1fr)';
  grid.style.paddingTop = '0';
  document.getElementById('workshop-archive-bar')?.classList.remove('hidden');
  const today = todayIsoDate();
  const nowMs = Date.now();
  function workshopActionLabel(cut) {
    if (cut.zone === 'fridge') {
      if (cut.sheet_status === 'Mid-Cure EQ') return 'Return cut';
      if (cut.sheet_status === 'Post-Cure EQ') return 'Complete cut';
      return cut.eq_only ? 'Complete cut' : 'Hang cut';
    }
    if (cut.zone === 'fermentation') return 'Hang cut';
    const metrics = computeCutMetrics(cut, cut.logs);
    const weighIn = suggestedWeighInDate(cut, metrics);
    if (weighIn && weighIn <= today) return 'Log weigh-in';
    if (metrics.lossMin > 0 && metrics.lossPct >= metrics.lossMin) return 'Complete cut';
    return 'Open';
  }
  function workshopDueTiming(cut) {
    if (cut.status !== 'active') return null;
    if (cut.zone === 'fridge') {
      return dateTiming(computeFridgeScheduleInfo(cut, today).daysRemaining);
    }
    if (cut.zone === 'fermentation') {
      const timing = computeFermentationInfo(cut, nowMs);
      if (timing?.remainingHours !== 0) return null;
      const hours = timing.overdueHours;
      return {
        overdueHours: hours,
        label: hours >= 1 ? `${Math.floor(hours)} h overdue` : hours > 0 ? '<1 h overdue' : 'Due now',
      };
    }
    const metrics = computeCutMetrics(cut, cut.logs);
    const weighIn = suggestedWeighInDate(cut, metrics);
    if (weighIn && weighIn <= today) {
      return dateTiming(computeFridgeScheduleInfo({ ready_date: weighIn }, today).daysRemaining);
    }
    return metrics.lossMin > 0 && metrics.lossPct >= metrics.lossMin
      ? { overdueHours: 0, label: 'In target range' }
      : null;
  }
  function dateTiming(days) {
    if (days === null || days > 0) return null;
    return {
      overdueHours: -days * 24,
      label: days === 0 ? 'Due today' : `${-days} day${days === -1 ? '' : 's'} overdue`,
    };
  }
  function workshopActionKey(cut) {
    if (cut.zone === 'fridge') {
      if (cut.sheet_status === 'Mid-Cure EQ') return 'return';
      if (cut.sheet_status === 'Post-Cure EQ') return 'complete';
      return cut.eq_only ? 'complete' : 'hang';
    }
    if (cut.zone === 'fermentation') return 'hang';
    const metrics = computeCutMetrics(cut, cut.logs);
    const weighIn = suggestedWeighInDate(cut, metrics);
    if (weighIn && weighIn <= today) return 'weigh';
    if (metrics.lossMin > 0 && metrics.lossPct >= metrics.lossMin) return 'complete';
    return 'open';
  }
  const due = state.cuts.flatMap(cut => {
    const timing = workshopDueTiming(cut);
    return timing ? [{ cut, timing }] : [];
  });

  function workshopZoneLabel(cut) { return cut.zone === 'fridge' ? 'EQ Fridge' : cut.zone === 'fermentation' ? 'Fermentation' : 'Curing'; }
  function workshopActionIcon(key) {
    if (key === 'complete') return COMPLETE_TICK_SVG;
    if (key === 'weigh') return SCALE_SVG;
    if (key === 'hang') return HANG_SVG;
    if (key === 'return') return ROTATE_CCW_SVG;
    return '';
  }
  function workshopActionClass(key) {
    if (key === 'complete') return 'btn-emerald btn-tick';
    if (key === 'weigh') return 'btn-primary';
    if (key === 'hang' || key === 'return') return 'btn-primary';
    return 'btn-secondary';
  }

  const name = state.session?.user?.user_metadata?.name || state.session?.user?.email?.split('@')[0] || 'Guest';
  const groups = [];
  const groupMap = new Map();
  for (const { cut, timing } of due) {
    const batchId = cut.batch_id || cut.id;
    const action = workshopActionKey(cut);
    const key = batchId + '|' + cut.zone + '|' + action;
    if (!groupMap.has(key)) {
      groupMap.set(key, { batchId, zone: cut.zone, action, cuts: [], timing });
      groups.push(groupMap.get(key));
    }
    const group = groupMap.get(key);
    group.cuts.push(cut);
    if (timing.overdueHours > group.timing.overdueHours) group.timing = timing;
  }
  groups.sort((a, b) => b.timing.overdueHours - a.timing.overdueHours);
  function workshopMeta(cut, timing) {
    return `${workshopZoneLabel(cut)} · <span class="${timing.overdueHours > 0 ? 'workshop-overdue' : ''}">${escapeCardName(timing.label)}</span>`;
  }
  const featuredGroup = groups[0] || null;
  const featured = featuredGroup ? featuredGroup.cuts[0] : null;
  const featuredDim = featured ? computeVisualDimensions(featured) : null;
  const featuredAttrs = (featuredGroup && (featuredGroup.batchId !== featured?.id || featuredGroup.cuts.length > 1))
    ? `data-cut-ids="${featuredGroup.cuts.map(c => c.id).join(',')}"`
    : '';
  const featuredCardHtml = featuredGroup ? `<div class="workshop-featured" data-cut-id="${featured.id}" data-batch-id="${featuredGroup.batchId}" data-zone="${featuredGroup.zone}" data-action="${featuredGroup.batchId === featured.id ? 'open' : 'batch'}" ${featuredAttrs}>
        <div>
          <div class="name">${escapeCardName(featured.batch_name || featured.name)}${featuredGroup.cuts.length > 1 ? ' · ' + featuredGroup.cuts.length + ' pieces' : ''}</div>
          <div class="meta">${workshopMeta(featured, featuredGroup.timing)}</div>
          <div class="metrics"><span>${getLatestCutWeight(featured, featured.logs) || '—'} g</span></div>
          <button class="action ${workshopActionClass(featuredGroup.action)}" type="button" data-cut-id="${featured.id}" data-batch-id="${featuredGroup.batchId}" data-zone="${featuredGroup.zone}" data-workshop-action="${featuredGroup.action}">${workshopActionIcon(featuredGroup.action)}<span>${escapeCardName(workshopActionLabel(featured))}</span></button>
        </div>
        <div class="art">${featuredGroup ? renderWorkshopFeaturedArt(featuredGroup.cuts) : ''}</div>
      </div>` : '';
  grid.innerHTML = `
    <div class="workshop-view">
      <div class="workshop-welcome">Welcome, ${escapeCardName(name)}</div>
      <div class="workshop-sub">${due.length === 1 ? '1 cut needs attention today' : `${due.length} cuts need attention today`}</div>
      ${featuredCardHtml}
      ${groups.slice(1).map((g) => { const c = g.cuts[0]; const d = computeVisualDimensions(c); const k = g.action; const isBatch = g.batchId !== c.id || g.cuts.length > 1; return `<div class="workshop-small" data-batch-id="${g.batchId}" data-zone="${g.zone}" data-action="${isBatch ? 'batch' : 'open'}" ${isBatch ? '' : 'data-cut-id="' + c.id + '"'}><div class="thumb">${g.cuts.length > 1 ? renderListThumbnail(g.cuts) : renderCutArtwork(d.artwork, 36, 48)}</div><div><div class="name">${escapeCardName(c.batch_name || c.name)}${g.cuts.length > 1 ? ' · ' + g.cuts.length + ' pieces' : ''}</div><div class="meta">${workshopMeta(c, g.timing)}</div></div><button class="action ${workshopActionClass(k)}" type="button" data-cut-id="${c.id}" data-batch-id="${g.batchId}" data-zone="${g.zone}" data-workshop-action="${k}">${workshopActionIcon(k)}<span>${escapeCardName(workshopActionLabel(c))}</span></button></div>`; }).join('')}
    </div>
  `;
  grid.querySelectorAll('[data-action="open"]').forEach((el) => {
    el.addEventListener('click', () => {
      const cutId = el.getAttribute('data-cut-id');
      const cut = state.cuts.find((c) => c.id === cutId);
      if (!cut) return;
      const sourceTab = state.activeTab;
      const grid = document.getElementById('cuts-grid');
      if (sourceTab === 'workshop' && grid) state.savedWorkshopScrollTop = grid.scrollTop;
      if (cut.status !== 'completed') switchToTabWithDirection(cut.zone);
      state.selectedCutId = cut.id;
      pushView(() => {
        switchToTabWithDirection(sourceTab);
        if (sourceTab === 'workshop') {
          const g = document.getElementById('cuts-grid');
          if (g) g.scrollTop = state.savedWorkshopScrollTop;
        }
      });
      history.pushState({ ...history.state }, '');
      openInspectorSheet();
    });
  });
    grid.querySelectorAll('[data-action="batch"]').forEach((el) => {
    el.addEventListener('click', () => {
      const batchId = el.getAttribute('data-batch-id');
      const zone = el.getAttribute('data-zone');
      if (!batchId || !batchView) return;
      batchView.open(batchId, zone || undefined);
    });
  });
  grid.querySelectorAll('[data-workshop-action]').forEach((el) => {
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      const cutId = el.getAttribute('data-cut-id');
      const batchId = el.getAttribute('data-batch-id');
      const zone = el.getAttribute('data-zone');
      const cut = state.cuts.find((c) => c.id === cutId) || state.cuts.find((c) => c.batch_id === batchId);
      if (!cut) return;
      const action = el.getAttribute('data-workshop-action');
      const card = el.closest('[data-cut-ids]');
      let cutIds = (card?.getAttribute('data-cut-ids') || el.getAttribute('data-cut-ids') || '').split(',').filter(Boolean);
      if (!cutIds.length && action) {
        const group = groups.find((g) => g.batchId === batchId && g.zone === (zone || cut.zone) && g.action === action);
        if (group) cutIds = group.cuts.map((c) => c.id);
      }
      if (batchId && cut.batch_id) {
        if (action === 'weigh') { batchView?.weigh(batchId, zone || cut.zone, cutIds.length ? cutIds : null); return; }
        if (action === 'complete') { batchView?.move(batchId, zone || cut.zone, 'completed', cutIds.length ? cutIds : null); return; }
        if (action === 'hang' || action === 'return') { batchView?.move(batchId, zone || cut.zone, 'curing', cutIds.length ? cutIds : null); return; }
        if (batchView) batchView.open(batchId, zone || cut.zone);
        return;
      }
      if (action === 'weigh') window.workshopWeighIn?.(cutId);
      else if (action === 'hang' || action === 'return') window.workshopPrepHang?.(cutId, 'curing');
      else if (action === 'complete') window.workshopComplete?.(cutId);
      else {
        const sourceTab = state.activeTab;
        if (cut.status !== 'completed') switchToTabWithDirection(cut.zone);
        state.selectedCutId = cut.id;
        pushView(() => switchToTabWithDirection(sourceTab));
        history.pushState({ ...history.state }, '');
        openInspectorSheet();
      }
    });
  });
}

function renderWorkshopArchiveList(list) {
  list.replaceChildren();
  const completed = state.cuts.filter((c) => c.status === 'completed');
  if (!completed.length) {
    const empty = document.createElement('p');
    empty.className = 'sheet-meta';
    empty.textContent = 'No completed cuts yet.';
    list.append(empty);
  } else {
    const groups = new Map();
    for (const cut of completed) {
      const key = cut.batch_id || cut.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(cut);
    }
    const orderedGroups = [...groups.values()].sort((a, b) => {
      const aDate = Math.max(...a.map((c) => parseDateFlexible(c.completed_at)?.getTime() || 0));
      const bDate = Math.max(...b.map((c) => parseDateFlexible(c.completed_at)?.getTime() || 0));
      return bDate - aDate;
    });
    for (const members of orderedGroups) {
      const batchId = members[0]?.batch_id || null;
      if (batchId) {
        const summary = getBatchCardSummary(members, 'completed');
        const name = escapeCardName(members[0]?.batch_name || 'Batch');
        const count = members.length;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'archive-item archive-item--batch';
        item.innerHTML = `
          <div class="archive-item-top"><span title="Start date">${escapeCardName(summary.date || '—')}</span><span class="pill-badge emerald" title="Completion date">${summary.doneDate}</span></div>
          ${renderListThumbnail(members)}
          <div class="archive-item-info">
            <div class="cut-name">${name} · ${count} ${count === 1 ? 'piece' : 'pieces'}</div>
            ${renderCompletedWeights(summary.start, summary.final, summary.loss)}
          </div>`;
        item.addEventListener('click', () => {
          batchView.open(batchId, 'completed');
        });
        list.append(item);
      } else {
        const cut = members[0];
        const w = getLatestCutWeight(cut, cut.logs);
        const startWeight = Number(cut.start_weight_g);
        const weightChange = startWeight > 0 && w > 0 ? (startWeight - w) / startWeight * 100 : null;
        const completedAt = parseDateFlexible(cut.completed_at);
        const doneDate = completedAt ? formatShortSlashedDate(completedAt) : '—';
        const startDate = formatShortDate(originalCutStart(cut)) || '—';
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'archive-item';
        item.innerHTML = `
          <div class="archive-item-top"><span title="Start date">${startDate}</span><span class="pill-badge emerald" title="Completion date">${doneDate}</span></div>
          ${renderListThumbnail([cut])}
          <div class="archive-item-info">
            <div class="cut-name">${escapeCardName(cut.name)}</div>
            ${renderCompletedWeights(startWeight, w, weightChange)}
          </div>`;
        item.addEventListener('click', () => {
          state.selectedCutId = cut.id;
          openInspectorSheet();
        });
        list.append(item);
      }
    }
  }
}

function refreshWorkshopArchiveIfOpen() {
  const overlay = document.getElementById('workshop-archive-overlay');
  const list = document.getElementById('workshop-archive-list');
  if (!overlay || !list || overlay.classList.contains('hidden') || !overlay.classList.contains('is-open')) return;
  const panel = overlay.querySelector('.archive-panel');
  const scroll = panel ? panel.scrollTop : 0;
  renderWorkshopArchiveList(list);
  if (panel) panel.scrollTop = scroll;
}

function openWorkshopArchive() {
  const overlay = document.getElementById('workshop-archive-overlay');
  const list = document.getElementById('workshop-archive-list');
  if (!overlay || !list) return;
  const welcome = document.querySelector('.workshop-welcome');
  const rect = welcome?.getBoundingClientRect();
  overlay.style.top = rect ? `${Math.max(0, Math.round(rect.top))}px` : '0';
  renderWorkshopArchiveList(list);
  const panel = overlay.querySelector('.archive-panel');
  if (panel) panel.scrollTop = 0;
  overlay.classList.remove('hidden');
  void overlay.offsetWidth;
  overlay.classList.add('is-open');
}
function closeWorkshopArchive(immediate = false) {
  const overlay = document.getElementById('workshop-archive-overlay');
  if (!overlay) return;
  overlay.classList.remove('is-open');
  if (immediate) {
    overlay.classList.add('hidden');
    overlay.style.top = '';
    return;
  }
  setTimeout(() => { overlay.classList.add('hidden'); overlay.style.top = ''; }, 250);
}

function renderCutsGrid() {
  if (state.activeTab === 'workshop' || state.activeTab === 'completed') {
    renderWorkshop();
    return;
  }
  document.getElementById('workshop-archive-bar')?.classList.add('hidden');
  const grid = document.getElementById('cuts-grid');
  if (grid) {
    grid.style.display = '';
    grid.style.gridTemplateColumns = '';
    grid.style.paddingTop = '';
  }
  const { view } = chamberView.get();
  const batches = new Map();
  const cuts = chamberView.sort(cutsForTab(state.activeTab)).filter(cut => {
    if (!cut.batch_id) return true;
    const batch = batches.get(cut.batch_id);
    if (batch) {
      batch.push(cut);
      return false;
    }
    batches.set(cut.batch_id, [cut]);
    return true;
  });
  const meta = getChamberMeta(state.activeTab);
  grid.classList.toggle('cuts-grid--list', view === 'list');
  const isList = view === 'list';
  const cardHeading = (name, date, label = '') => `<div class="cut-batch-heading">
    <span class="cut-name">${name}</span><span class="cut-card-date" title="Start date">${date}</span>
    ${label ? `<span class="cut-meta">${label}</span>` : ''}
  </div>`;
  const singleDetails = (name, pill) => isList ? `<div class="cut-name">${name}</div>` : `<div class="cut-batch-summary">${pill}</div>`;

  const renderBatchCard = (cut, members) => {
    const zone = state.activeTab;
    const count = members.length;
    const name = escapeCardName(cut.batch_name || 'Batch');
    const label = `${count} ${count === 1 ? 'piece' : 'pieces'}`;
    const summary = getBatchCardSummary(members, zone);
    const pill = zone === 'completed'
      ? `<span class="pill-badge emerald" title="Completion dates">${summary.doneDate}</span>`
      : summary.value ? progressPill(summary.value, summary.tone) : '';
    const dateAndPill = `<span title="Start date">${escapeCardName(summary.date || '—')}</span>${pill}`;
    const artwork = renderCardArtwork(members, zone, view, summary.percent, summary.tone);
    const batchWeight = summary.totalWeight > 0
      ? `${summary.totalWeight.toLocaleString(undefined, { maximumFractionDigits: 1 })} g ${summary.totalWeightLabel}` : '';
    return `
      <div class="cut-card cut-card--${zone} cut-card--batch" data-cut-id="${cut.id}" data-batch-id="${cut.batch_id}" role="button" tabindex="0">
        ${isList ? `<div class="cut-card-top">${dateAndPill}</div>`
          : cardHeading(name, escapeCardName(summary.compactDate || '—'), label)}
        ${artwork}
        ${!isList && zone === 'fridge' ? renderEqVisualDetails(pill, batchWeight, summary.countdown, summary.readyDate) : `<div class="cut-card-info${zone === 'completed' ? '' : ' cut-batch-info'}">
          ${view === 'list' ? `<div class="cut-name cut-batch-list-name"><span>${name}</span><span>– ${label}</span></div>`
            : `<div class="cut-batch-summary">${pill}</div>`}
          ${zone === 'completed' ? renderCompletedWeights(summary.start, summary.final, summary.loss)
            : isList ? `<div class="cut-weight">${batchWeight || (zone === 'curing' ? summary.detail : '') || '—'}</div>` : ''}
          ${isList && zone === 'curing' && summary.remainingDetail ? `<div class="cut-meta">${summary.remainingDetail}</div>` : ''}
          ${summary.detail && (!isList || zone === 'fridge' || zone === 'fermentation') ? `<div class="cut-meta">${summary.detail}</div>` : ''}
          ${view === 'list' ? renderListProgress(summary.percent, summary.tone, zone) : ''}
        </div>`}
      </div>
    `;
  };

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
      <div class="cabinet-view-controls cabinet-view-actions">
        <button type="button" class="btn-secondary hidden" data-group-cuts aria-haspopup="dialog" aria-label="Group cuts into a batch">Group</button>
        <button type="button" class="btn-secondary" data-cut-sort aria-haspopup="dialog">Sort</button>
      </div>
    `;
    chamberView.bindTrim(topTrim);
    topTrim.querySelector('[data-group-cuts]').addEventListener('click', () => batchView.group(state.activeTab));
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
  cabinet.querySelector('[data-group-cuts]').classList.toggle('hidden', cuts.filter(cut => !cut.batch_id).length < 2);

  if (!cuts.length) {
    grid.innerHTML = `<div class="empty-state">Nothing in ${meta.title} right now. Swipe left/right to switch chambers.</div>`;
    return;
  }

  if (state.activeTab === 'completed' || state.activeTab === 'workshop') {
    grid.innerHTML = cuts
      .map((cut) => {
        if (cut.batch_id) return renderBatchCard(cut, batches.get(cut.batch_id));
        const isSelected = cut.id === state.selectedCutId;
        const w = getLatestCutWeight(cut, cut.logs);
        const startWeight = Number(cut.start_weight_g);
        const weightChange = startWeight > 0 && w > 0 ? (startWeight - w) / startWeight * 100 : null;
        const completedAt = parseDateFlexible(cut.completed_at);
        const doneDate = completedAt ? formatShortSlashedDate(completedAt) : '—';
        const doneLabel = completedAt ? 'Completion date' : 'Completion date unknown';
        const name = escapeCardName(cut.name);
        const date = formatShortDate(originalCutStart(cut)) || '—';
        const pill = `<span class="pill-badge emerald" title="${doneLabel}" aria-label="${doneLabel}: ${doneDate}">${doneDate}</span>`;
        return `
          <div class="cut-card cut-card--completed ${isSelected ? 'is-selected' : ''}" data-cut-id="${cut.id}">
            ${isList ? `<div class="cut-card-top"><span title="Start date">${date}</span>${pill}</div>` : cardHeading(name, date)}
            ${isList ? renderListThumbnail([cut]) : renderCompletedStage(cut)}
            <div class="cut-card-info">
              ${singleDetails(name, pill)}
              ${renderCompletedWeights(startWeight, w, weightChange)}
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
      if (cut.batch_id) return renderBatchCard(cut, batches.get(cut.batch_id));
      const isSelected = cut.id === state.selectedCutId;
      const w = getLatestCutWeight(cut, cut.logs);
      const name = escapeCardName(cut.name);
      const date = formatShortDate(originalCutStart(cut)) || '—';

      if (state.activeTab === 'fridge') {
        const sched = computeFridgeScheduleInfo(cut);
        const statusLabel = normalizeFridgeStatus(cut.sheet_status);
        const formattedReady = cut.ready_date
          ? (formatShortSlashedDate(parseIsoDateOnly(cut.ready_date)) || formatShortDate(cut.ready_date))
          : '';
        const percent = fridgeProgress(cut);
        const tone = timerProgressColor(percent, sched.daysRemaining < 0);
        const status = progressPill(statusLabel, tone);
        return `
          <div class="cut-card cut-card--fridge ${isSelected ? 'is-selected' : ''}" data-cut-id="${cut.id}">
            ${isList ? `<div class="cut-card-top"><span title="Start date">${date}</span>${status}</div>` : cardHeading(name, date)}
            ${renderCardArtwork([cut], 'fridge', view, percent, tone)}
            ${!isList ? renderEqVisualDetails(status, w > 0 ? `${w}g` : '', sched.countdownLabel, formattedReady)
              : `<div class="cut-card-info">
              ${singleDetails(name, status)}
              <div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>
              <div class="cut-meta cut-meta--countdown">${view === 'list' && formattedReady ? `${sched.countdownLabel} · Target ${formattedReady}` : sched.countdownLabel}</div>
              ${renderListProgress(percent, tone, 'fridge')}
            </div>`}
          </div>
        `;
      }

      const m = computeCutMetrics(cut, cut.logs);
      const ferment = state.activeTab === 'fermentation' ? computeFermentationInfo(cut) : null;
      const tone = ferment ? timerProgressColor(ferment.remainingHours == null ? null : ferment.progressPct, ferment.overdueHours > 0)
        : weightProgressColor(m.lossPct, m.lossMin, m.lossMax);
      const completionPct = ferment?.remainingHours === null ? null : computeCompletionPct(cut, m, ferment);
      const startWeight = Number(cut.start_weight_g);
      const stageValue = ferment ? formatCompactFermentationTiming(ferment.remainingHours == null ? null : ferment.remainingHours - ferment.overdueHours) : `${m.lossPct.toFixed(1)}%`;
      const status = progressPill(stageValue, tone);

      return `
        <div class="cut-card cut-card--${state.activeTab} ${isSelected ? 'is-selected' : ''}" data-cut-id="${cut.id}">
          ${isList ? `<div class="cut-card-top"><span title="Start date">${date}</span>${status}</div>` : cardHeading(name, date)}
          ${renderCardArtwork([cut], state.activeTab, view, completionPct, tone)}
          <div class="cut-card-info">
            ${singleDetails(name, status)}
            ${ferment ? `${isList ? `<div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>` : ''}<div class="cut-meta">${ferment.remainingHours == null ? 'Set a start time' : `Elapsed: ${ferment.elapsedHours.toFixed(1)}h`}</div>` : `
              <div class="cut-weight">
                <span title="Current weight">${w > 0 ? `${w}g` : '—'}</span>
                <span class="cut-weight-reference" aria-hidden="true">/</span>
                <span class="cut-weight-reference" title="Starting weight">${startWeight > 0 ? `${startWeight}g` : '—'}</span>
              </div>
              <div class="cut-meta">${view === 'list' && w > 0 && m.targetWeight > 0
                ? (w > m.targetWeight ? `${Math.ceil(w - m.targetWeight)}g to target` : 'At target weight')
                : `Target: ${m.targetWeight}g`}</div>`}
            ${isList ? renderListProgress(completionPct, tone, state.activeTab) : ''}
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
  const batchId = card.dataset.batchId;
  const sourceZone = state.activeTab;
  card.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    clearHoldTimer();

    const holdEntry = {
      pointerId: e.pointerId,
      cutId,
      batchId,
      sourceZone,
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
    if (batchId) {
      viewStack.length = 0;
      batchView.open(batchId, sourceZone);
      return;
    }
    state.selectedCutId = cutId;
    gridHighlightSelected(cutId);
    viewStack.length = 0;
    openInspectorSheet();
  });
  if (batchId) card.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    card.click();
  });
}

function gridHighlightSelected(cutId) {
  document.querySelectorAll('#cuts-grid .cut-card[data-cut-id]').forEach((el) => {
    el.classList.toggle('is-selected', el.getAttribute('data-cut-id') === cutId);
  });
}

function renderInspectorSheet() {
  removeCompletedAccordionFromSheet();
  const byId = id => document.getElementById(id);
  const selectedCut = state.cuts.find(item => item.id === state.selectedCutId);
  const completed = state.activeTab === 'completed' || (state.activeTab === 'workshop' && selectedCut?.status === 'completed');
  const cut = state.cuts.find(item => item.id === state.selectedCutId && item.status === (completed ? 'completed' : 'active'));
  const chart = byId('sheet-progress-chart');
  const metricsBox = byId('sheet-metrics-box');
  const history = byId('sheet-history-list');
  const next = byId('sheet-next-weigh-in');
  const adjustWeighIn = byId('sheet-adjust-weigh-in');
  const adjustFermentation = byId('sheet-adjust-fermentation');
  adjustWeighIn.hidden = true;
  adjustFermentation.hidden = true;
  const prep = byId('btn-sheet-prep-hang');
  const move = byId('btn-sheet-move-chamber');
  const pull = byId('btn-sheet-pull-complete');
  const note = byId('inspector-cut-note');
  const ferment = !completed && cut?.zone === 'fermentation';
  byId('btn-sheet-log-ph').classList.toggle('hidden', !ferment);
  const phReadings = ferment && Array.isArray(cut.fermentation_ph) ? cut.fermentation_ph : [];
  byId('sheet-ph-history').classList.toggle('hidden', !phReadings.length);
  const phText = reading => `pH ${Number(reading.value).toFixed(2)} · ${new Date(reading.at).toLocaleString()}`;
  if (phReadings.length) byId('sheet-ph-summary').textContent = phText(phReadings.at(-1));
  byId('sheet-ph-readings').replaceChildren(...phReadings.slice().reverse().map(reading => {
    const item = document.createElement('li');
    item.textContent = phText(reading);
    return item;
  }));
  byId('sheet-recipe-snapshot').hidden = !cut?.recipe_snapshot;
  byId('sheet-cut-name').textContent = cut ? batchPieceLabel(cut) : 'No cut selected';
  byId('sheet-cut-meta').hidden = !cut;
  byId('sheet-cut-badge').hidden = !cut;
  byId('inspector-secondary-actions')?.classList.toggle('hidden', !cut);
  byId('btn-sheet-open-batch')?.classList.toggle('hidden', !cut?.batch_id);
  pull.hidden = !cut;
  chart.hidden = next.hidden = true;
  prep.classList.add('hidden');
  move.classList.add('hidden');
  note.hidden = !cut?.notes;
  note.textContent = cut?.notes || '';
  if (!cut) {
    metricsBox.replaceChildren();
    history.replaceChildren();
    return;
  }

  const fridge = !completed && cut.zone === 'fridge';
  const status = normalizeFridgeStatus(cut.sheet_status);
  const mid = fridge && status === 'Mid-Cure EQ';
  const post = fridge && status === 'Post-Cure EQ';
  const metrics = computeCutMetrics(cut, cut.logs);
  const fermentationStart = ferment ? getFermentationStart(cut) : null;
  const fermentationTiming = ferment ? computeFermentationInfo(cut) : null;
  const fermentationEnd = fermentationStart && new Date(fermentationStart.getTime() + fermentationTiming.targetHours * 3600000);
  const latest = getLatestCutWeight(cut, cut.logs);
  const stats = (left, leftLabel, right, rightLabel, rightTarget = '', leftTarget = '') => `<div class="inspector-stats inspector-progress-stats">
    <div><strong>${left}</strong><small>${leftLabel}</small>${leftTarget ? `<small>${leftTarget}</small>` : ''}</div>
    <div><strong>${right}</strong><small>${rightLabel}</small>${rightTarget ? `<small>${rightTarget}</small>` : ''}</div></div>`;
  const detail = (label, value, caption = '') => `<div class="inspector-estimate"><span>${label}</span><div><strong>${value}</strong>${caption ? `<small>${caption}</small>` : ''}</div></div>`;
  const calendar = date => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const loss = latest > 0 && cut.start_weight_g > 0 ? metrics.lossPct.toFixed(1) + '%' : '—';
  const stageBadge = byId('sheet-cut-badge');
  stageBadge.textContent = completed ? 'Completed' : fridge ? status : ferment ? 'Fermentation' : 'Curing';
  stageBadge.dataset.stage = completed ? 'completed' : mid ? 'mid-eq' : post ? 'post-eq'
    : fridge ? 'eq' : ferment ? 'fermentation' : 'curing';
  pull.classList.toggle('hidden', completed || mid || ferment);
  pull.querySelector('span').textContent = 'Complete cut';
  const overTarget = !cut.eq_only && metrics.lossPct > metrics.lossMax;
  const weightLossAlert = overTarget && metrics.lossPct > metrics.lossMax + WEIGHT_LOSS_ALERT_BUFFER;
  const targetRange = metrics.lossMin === metrics.lossMax ? `${metrics.lossMax}%` : `${metrics.lossMin}–${metrics.lossMax}%`;
  metricsBox.classList.toggle('is-inspector-alert', completed ? weightLossAlert
    : fridge ? computeFridgeScheduleInfo(cut).daysRemaining < 0
    : ferment ? fermentationTiming.overdueHours > 0 : weightLossAlert);

  const initialEq = fridge && status === 'Fridge Curing';
  const eqStart = initialEq ? parseIsoDateOnly(cut.start_date) : null;
  const eqEnd = initialEq ? parseIsoDateOnly(cut.ready_date) : null;
  const chartStage = fermentationEnd ? { start: fermentationStart, end: fermentationEnd }
    : eqStart && eqEnd ? { start: eqStart, end: eqEnd, eq: true } : null;
  const stageForecast = chartStage && getInitialCuringForecast(cut, chartStage.end);
  if (chartStage) chartStage.forecastDate = stageForecast;
  const roughStageFinish = stageForecast ? detail('Projected drying target', calendar(stageForecast), 'Rough estimate') : '';
  const chartMetrics = initialEq && Number(cut.green_weight_g) > 0
    ? computeCutMetrics({ ...cut, start_weight_g: Number(cut.green_weight_g) }, cut.logs) : metrics;
  renderCutProgress(chart, history, cut, chartMetrics, true, chartStage);
  if (ferment && roughStageFinish && !chart.hidden) chart.insertAdjacentHTML('beforeend', roughStageFinish);
  if (completed) {
    move.classList.remove('hidden');
    const completedOn = parseDateFlexible(cut.completed_at);
    metricsBox.innerHTML = stats(latest > 0 ? latest + ' g' : '—', 'Final weight', loss, 'Total loss', cut.eq_only ? '' : `Target ${targetRange}`)
      + detail('Starting weight', cut.start_weight_g > 0 ? cut.start_weight_g + ' g' : '—')
      + (completedOn ? detail('Completed', calendar(completedOn)) : '');
  } else if (fridge) {
    const start = parseIsoDateOnly(cut.start_date);
    const end = parseIsoDateOnly(cut.ready_date);
    const schedule = computeFridgeScheduleInfo(cut);
    if (chart.hidden) renderStageTimer(chart, {
      title: 'EQ schedule', start, end, startLabel: 'Entered EQ', endLabel: mid ? 'Scheduled return' : 'Target date', dateOnly: true,
    });
    const date = end ? calendar(end) : '—';
    metricsBox.innerHTML = stats(schedule.daysRemaining == null ? '—' : Math.abs(schedule.daysRemaining) + ' d',
      schedule.daysRemaining < 0 ? 'Past target' : 'Time remaining', date, mid ? 'Scheduled return' : post ? 'Due date' : 'Target date')
      + (mid && metrics.estFinishDate && metrics.remainingGrams > 0 ? detail('Estimated finish', calendar(metrics.estFinishDate)) : roughStageFinish);
    bindInspectorTiming(metricsBox, '.inspector-progress-stats > div', 'Adjust EQ due date', () =>
      openStageTiming(cut, { dateOnly: true, start, end }));
    if (!cut.eq_only && !post) {
      prep.classList.remove('hidden');
      if (mid) prep.innerHTML = ROTATE_CCW_SVG + 'Return cut';
      else prep.innerHTML = HANG_SVG + 'Hang cut';
    } else {
      prep.classList.add('hidden');
    }
  } else if (ferment) {
    const timing = fermentationTiming;
    const start = fermentationStart;
    const end = fermentationEnd;
    if (!start || chart.hidden) renderStageTimer(chart, { title: 'Fermentation timer', start, end, startLabel: 'Started', endLabel: 'Check due' });
    metricsBox.innerHTML = stats(start ? timing.elapsedHours.toFixed(1) + ' h' : '—', 'Elapsed',
      start ? (timing.overdueHours || timing.remainingHours).toFixed(1) + ' h' : '—', timing.overdueHours ? 'Overdue' : 'Until check')
      + (end ? detail('Check due', end.toLocaleString(undefined, {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      })) : '');
    prep.classList.remove('hidden');
    prep.textContent = 'Hang cut';
    adjustFermentation.hidden = false;
    bindInspectorTiming(metricsBox, '.inspector-progress-stats > div, .inspector-estimate', 'Adjust fermentation duration', () =>
      openStageTiming(cut, { start, hours: timing.targetHours }));
  } else {
    const over = overTarget;
    const reached = metrics.lossPct >= metrics.lossMin;
    const finish = over ? 'Over target' : reached ? 'Target reached'
      : metrics.estFinishDate ? calendar(metrics.estFinishDate) : 'Awaiting trend';
    const estimateDays = metrics.estFinishDate
      ? Math.round((metrics.estFinishDate - parseIsoDateOnly(todayIsoDate())) / 86400000) : null;
    const daysLeft = reached || estimateDays == null ? ''
      : metrics.estimateIsRough ? 'Rough estimate'
      : estimateDays > 0 ? 'About ' + estimateDays + ' days at recent pace'
      : estimateDays < 0 ? 'Estimate passed · log a new weight' : 'Estimated for today';
    const remainingToRange = Math.max(0, Number((latest - metrics.weightAtMinLoss).toFixed(1)));
    metricsBox.innerHTML = stats(reached ? (over ? 'Over target' : 'In range') : remainingToRange + ' g',
      reached ? 'Weight status' : 'Weight to target range', loss, 'Loss from start', `Target ${targetRange}`, `Target ${metrics.targetWeight} g`)
      + detail('Estimated finish', finish, daysLeft);
    move.classList.remove('hidden');
    move.querySelector('span').textContent = 'Move chamber';
    const suggestion = suggestedWeighInDate(cut, metrics);
    next.hidden = false;
    next.classList.remove('is-overdue');
    if (suggestion) {
      next.querySelector('span').textContent = (suggestion < todayIsoDate() ? 'Weigh-in overdue' : 'Next weigh-in') + ' · ' + calendar(parseIsoDateOnly(suggestion));
      next.classList.toggle('is-overdue', suggestion < todayIsoDate());
      adjustWeighIn.hidden = false;
    } else {
      next.querySelector('span').textContent = 'Log weigh-in';
    }
  }
}

function bindInspectorTiming(container, selector, label, open) {
  for (const cell of container.querySelectorAll(selector)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'inspector-timing-button';
    button.setAttribute('aria-label', label + ' · ' + cell.innerText);
    button.append(...cell.childNodes);
    button.addEventListener('click', open);
    cell.append(button);
  }
}

function localDateTimeInput(date) {
  return date ? `${formatOffsetIsoDate(0, date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}` : '';
}

function openStageTiming(cut, { dateOnly, start, end, hours }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'app-dialog';
  dialog.innerHTML = `
    <div class="modal-head"><h2 class="modal-title" id="stage-timing-title">${dateOnly ? 'Adjust EQ due date' : 'Adjust fermentation duration'}</h2><form method="dialog"><button type="submit" class="icon-btn-muted" aria-label="Close stage timing">✕</button></form></div>
    <form class="stack-gap">
      <div class="field-label"><span>Started</span><strong id="stage-timing-start"></strong></div>
      <label class="field-label" for="stage-timing-value">${dateOnly ? 'Due date' : 'Total fermentation time (hours)'}</label>
      ${dateOnly ? '<input id="stage-timing-value" type="date" class="input-field" required>'
        : '<div class="inspector-timing-stepper"><button type="button" class="btn-secondary" data-step="-1" aria-label="Subtract one hour">−</button><input id="stage-timing-value" type="number" min="1" max="1000" step="1" class="input-field" required><button type="button" class="btn-secondary" data-step="1" aria-label="Add one hour">+</button></div><div class="field-label"><span>Check due</span><output id="stage-timing-due"></output></div>'}
      <p class="error-banner hidden" role="status"></p>
      <div class="modal-footer"><button type="button" class="btn-secondary" data-cancel>Cancel</button><button type="submit" class="btn-primary">${dateOnly ? 'Save due date' : 'Save fermentation time'}</button></div>
    </form>`;
  dialog.setAttribute('aria-labelledby', 'stage-timing-title');
  const input = dialog.querySelector('#stage-timing-value');
  const output = dialog.querySelector('#stage-timing-due');
  const error = dialog.querySelector('[role=status]');
  const save = dialog.querySelector('[type=submit]');
  const form = dialog.querySelector('form');
  dialog.querySelector('#stage-timing-start').textContent = start
    ? dateOnly ? start.toLocaleDateString() : start.toLocaleString()
    : 'Set the start in Edit Cut';
  if (dateOnly) {
    input.min = cut.start_date || '';
    input.value = end ? formatOffsetIsoDate(0, end) : '';
  } else {
    input.value = hours;
    save.disabled = !start;
    const updateDue = () => {
      output.value = start && input.validity.valid && input.value
        ? new Date(start.getTime() + input.valueAsNumber * 3600000).toLocaleString()
        : '—';
    };
    for (const step of dialog.querySelectorAll('[data-step]')) {
      step.onclick = () => {
        input.stepUp(Number(step.dataset.step));
        updateDue();
      };
    }
    input.addEventListener('input', updateDue);
    updateDue();
  }
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const patch = dateOnly ? { ready_date: input.value } : { fermentation_target_hours: input.valueAsNumber };
      if (dateOnly && normalizeFridgeStatus(cut.sheet_status) === 'Mid-Cure EQ') {
        patch.eq_rests = getCutEqRests({ ...cut, ...patch });
      }
      const updated = await updateCut(cut.id, patch, { expectedUpdatedAt: cut.updated_at });
      state.cuts = state.cuts.map(item => item.id === cut.id ? { ...item, ...updated } : item);
      dialog.close();
      renderAll();
    } catch (err) {
      error.textContent = err.message || 'Could not save the schedule.';
      error.classList.remove('hidden');
      save.disabled = false;
    }
  });
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  bindDialogBackdrop(dialog);
  dialog.showModal();
}
function updateLossPreview(cut) {
  const el = document.getElementById('sheet-loss-preview');
  const val = parseFloat(document.getElementById('sheet-weight-input')?.value);
  const start = Number(cut?.start_weight_g) || 0;
  if (!el || start <= 0 || isNaN(val) || val <= 0) {
    if (el) el.textContent = '—';
    document.getElementById('sheet-target-preview').textContent = '—';
    document.getElementById('sheet-last-weigh-in').textContent = '';
    return;
  }
  const metrics = computeCutMetrics(cut, cut.logs);
  const editingId = document.getElementById('sheet-weigh-dialog').dataset.logId;
  const editingIndex = editingId ? cut.logs?.findIndex(log => log.id === editingId) ?? -1 : -1;
  const last = editingId ? (editingIndex > 0 ? cut.logs[editingIndex - 1] : null) : cut.logs?.at(-1);
  const previousWeight = last && last === currentBaselineLog(cut, cut.logs) ? start : Number(last?.weight_g);
  document.getElementById('sheet-last-weigh-in').textContent = last
    ? 'Since ' + formatShortDate(last.logged_date) + ' weigh-in · ' +
      (val - previousWeight > 0 ? '+' : '') + (val - previousWeight).toFixed(1) + ' g'
    : '';
  const lost = +(start - val).toFixed(1);
  const pct = +((lost / start) * 100).toFixed(1);
  document.getElementById('sheet-target-preview').textContent = Math.max(0, val - metrics.targetWeight).toFixed(1) + ' g';
  el.textContent = pct.toFixed(1) + '%';
}

function renderAll() {
  renderTopAndNav();
  renderCutsGrid();
  refreshWorkshopArchiveIfOpen();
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
  chamberSettings?.openEwelinkReturn();
  if (state.activeTab === 'fridge') scheduleReadyEqCompletionPrompt(450);
}

function switchToTabWithDirection(nextTab, explicitDir = null) {
  if (nextTab === 'workshop') {
    if (nextTab === state.activeTab) return;
    if (explicitDir !== null) state.chamberSlideDir = explicitDir;
    state.activeTab = nextTab;
    ensureSelectedCut();
    renderAll();
    return;
  }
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
  if (nextTab === 'fridge') scheduleReadyEqCompletionPrompt();
}

function setActiveTab(tab) {
  if (tab === 'inspector') {
    viewStack.length = 0;
    openInspectorSheet();
    return;
  }
  switchToTabWithDirection(tab, null);
  if (tab === 'fridge') scheduleReadyEqCompletionPrompt();
}

function openInspectorSheet() {
  clearTimeout(state.sheetCloseTimer);
  state.sheetCloseTimer = null;
  const sheet = document.getElementById('inspector-sheet');
  const panel = sheet?.querySelector('.sheet-panel');
  if (!sheet || !panel) return;
  const archive = document.getElementById('workshop-archive-overlay');
  const archiveOpen = archive && !archive.classList.contains('hidden') && archive.classList.contains('is-open');
  if (archiveOpen) { sheet.style.zIndex = '90'; state.archiveOpenBehindInspector = true; }
  else { sheet.style.zIndex = ''; state.archiveOpenBehindInspector = false; }
  const grid = document.getElementById('cuts-grid');
  if (grid) state.workshopScrollTop = grid.scrollTop;
  panel.style.transform = '';
  panel.scrollTop = 0;
  state.sheetSwipe = null;
  renderInspectorSheet();
  sheet.classList.remove('is-closing', 'is-rising', 'hidden');
  void sheet.offsetWidth;
  sheet.classList.add('is-rising');
  setTimeout(() => {
    if (sheet.classList.contains('hidden')) return;
    const primary = sheet.querySelector('.inspector-primary');
    const target = primary && primary.getBoundingClientRect().height > 0 ? primary : sheet;
    window.showTourTip?.('inspector', target, 'Inspector', 'Use these buttons to weigh, move, or complete the cut.');
  }, 300);
  scheduleReadyEqCompletionPrompt();
}

window.openCutFromNotification = function (cutId) {
  const cut = state.cuts.find(item => item.id === cutId && item.status === 'active');
  if (!cut) return;
  setActiveTab(cut.zone);
  state.selectedCutId = cutId;
  gridHighlightSelected(cutId);
  viewStack.length = 0;
  openInspectorSheet();
};
window.addEventListener('open-cut', (event) => {
  const cutId = event?.detail?.cutId;
  if (cutId) window.openCutFromNotification(cutId);
});

function closeInspectorSheet(animated = true) {
      document.getElementById('inspector-secondary-actions')?.classList.remove('hidden');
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
    sheet.style.zIndex = '';
    const grid = document.getElementById('cuts-grid');
    if (grid && state.workshopScrollTop != null) grid.scrollTop = state.workshopScrollTop;
    return;
  }

  sheet.classList.remove('is-rising');
  sheet.classList.add('is-closing');
  state.sheetCloseTimer = setTimeout(() => {
    sheet.classList.remove('is-closing');
    sheet.classList.add('hidden');
    if (panel) panel.style.transform = '';
    sheet.style.zIndex = '';
    const grid = document.getElementById('cuts-grid');
    if (grid && state.workshopScrollTop != null) grid.scrollTop = state.workshopScrollTop;
  }, 210);
}

function dismissInspectorSheet(animated = true) {
  const reopen = hasView() ? viewStack[viewStack.length - 1] : null;
  // Only pop if this inspector instance owns a restore entry.
  const ownsRestore = reopen !== null;
  const animate = ownsRestore ? false : animated;
  if (ownsRestore && history.state?.batchInspector) history.back();
  if (ownsRestore) viewStack.pop();
  closeInspectorSheet(animate);
  if (ownsRestore && reopen) reopen();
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
  window.onboarding?.lessonEvent?.('addCutOpened');
}

function closeAddCutModal(animated = true) {
  if (document.getElementById('add-cut-form')?.dataset.saving && animated) return;
  clearTimeout(state.addModalCloseTimer);
  state.addModalCloseTimer = null;
  const modal = document.getElementById('add-cut-modal');
  const card = modal?.querySelector('.modal-card');
  if (!modal || modal.classList.contains('hidden')) return;
  window.onboarding?.lessonEvent?.('addCutClosed');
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
      state.addModalSwipe = null;
      if (modal.classList.contains('hidden') || e.touches.length !== 1) return;
      const fromButton = e.target === collapseButton;
      if (!fromButton && (form.scrollTop > 2 || e.target.closest('input, textarea, select'))) return;
      const t = e.touches[0];
      state.addModalSwipe = {
        startX: t.clientX,
        startY: t.clientY,
        fromButton,
        draggingDown: false,
        locked: false,
        deltaY: 0,
      };
    },
    { passive: true }
  );

  card.addEventListener(
    'touchmove',
    (e) => {
      const swipe = state.addModalSwipe;
      if (!swipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - swipe.startY;
      const dx = Math.abs(t.clientX - swipe.startX);
      if (!swipe.locked && (dy < -8 || dx > Math.abs(dy))) {
        swipe.locked = true;
        swipe.draggingDown = false;
        card.style.transform = '';
        return;
      }
      if (swipe.locked) return;
      if (dy > 10 && dy > dx) {
        if (!swipe.fromButton && form.scrollTop > 2) {
          swipe.locked = true;
          swipe.draggingDown = false;
          card.style.transform = '';
          return;
        }
        swipe.draggingDown = true;
        swipe.deltaY = dy;
        card.style.transform = `translateY(${Math.min(260, dy)}px)`;
      }
    },
    { passive: true }
  );

  const finishAddSwipe = (e) => {
    if (!state.addModalSwipe) return;
    const { draggingDown, deltaY, fromButton } = state.addModalSwipe;
    state.addModalSwipe = null;
    if (e.type === 'touchend' && draggingDown && deltaY > (fromButton ? 42 : 105)) {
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
      const curIdx = Math.max(0, SWIPE_ORDER.indexOf(state.activeTab));
      const dir = dx < 0 ? 1 : -1;
      const nextIdx = (curIdx + dir + SWIPE_ORDER.length) % SWIPE_ORDER.length;
      state.suppressClickUntil = Date.now() + 450;
      if (cab) cab.style.transform = '';
      switchToTabWithDirection(SWIPE_ORDER[nextIdx], dir);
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
  const scroller = panel.querySelector('.sheet-body');
  const atTop = () => !scroller || scroller.scrollTop <= 2;

  panel.addEventListener(
    'touchstart',
    (e) => {
      state.sheetSwipe = null;
      if (sheet.classList.contains('hidden') || e.touches.length !== 1) return;
      if (e.target.closest('#sheet-history-list, input, textarea, select')) return;
      const touchedSurface = scroller?.contains(e.target);
      if (touchedSurface && !atTop()) return;
      const t = e.touches[0];
      state.sheetSwipe = {
        startX: t.clientX,
        startY: t.clientY,
        draggingDown: false,
        locked: false,
        deltaY: 0,
      };
    },
    { passive: true }
  );

  panel.addEventListener(
    'touchmove',
    (e) => {
      const swipe = state.sheetSwipe;
      if (!swipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - swipe.startY;
      const dx = Math.abs(t.clientX - swipe.startX);
      if (!swipe.locked && (dy < -8 || dx > Math.abs(dy))) {
        swipe.locked = true;
        swipe.draggingDown = false;
        panel.style.transform = '';
        return;
      }
      if (swipe.locked) return;
      if (!atTop()) {
        swipe.locked = true;
        swipe.draggingDown = false;
        panel.style.transform = '';
        return;
      }
      if (dy > 10 && dy > dx) {
        swipe.draggingDown = true;
        swipe.deltaY = dy;
        panel.style.transform = `translateY(${Math.min(260, dy)}px)`;
      }
    },
    { passive: true }
  );

  const finishSheetSwipe = () => {
    if (!state.sheetSwipe) return;
    const { draggingDown, deltaY } = state.sheetSwipe;
    state.sheetSwipe = null;
    if (draggingDown && deltaY > 110) {
      dismissInspectorSheet(true);
    } else {
      panel.style.transform = '';
    }
  };

  panel.addEventListener('touchend', finishSheetSwipe, { passive: true });
  panel.addEventListener('touchcancel', finishSheetSwipe, { passive: true });
}

/* Swipe Down on Batch Dialog to Close */
function bindBatchSwipeToClose() {
  const dialog = document.getElementById('batch-dialog');
  const body = document.getElementById('batch-body');
  if (!dialog) return;
  const atTop = () => (body ? body.scrollTop : dialog.scrollTop) <= 2;
  dialog.addEventListener(
    'touchstart',
    (e) => {
      state.batchSwipe = null;
      if (!dialog.open || e.touches.length !== 1) return;
      if (e.target.closest('input, textarea, select')) return;
      if (body?.contains(e.target) && !atTop()) return;
      const t = e.touches[0];
      state.batchSwipe = {
        startX: t.clientX,
        startY: t.clientY,
        draggingDown: false,
        locked: false,
        deltaY: 0,
      };
    },
    { passive: true }
  );

  dialog.addEventListener(
    'touchmove',
    (e) => {
      const swipe = state.batchSwipe;
      if (!swipe || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dy = t.clientY - swipe.startY;
      const dx = Math.abs(t.clientX - swipe.startX);
      if (!swipe.locked && (dy < -8 || dx > Math.abs(dy))) {
        swipe.locked = true;
        swipe.draggingDown = false;
        dialog.style.transform = '';
        return;
      }
      if (swipe.locked) return;
      if (!atTop()) {
        swipe.locked = true;
        swipe.draggingDown = false;
        dialog.style.transform = '';
        return;
      }
      if (dy > 10 && dy > dx) {
        swipe.draggingDown = true;
        swipe.deltaY = dy;
        dialog.style.transform = `translateY(${Math.min(260, dy)}px)`;
      }
    },
    { passive: true }
  );

  const finishBatchSwipe = () => {
    if (!state.batchSwipe) return;
    const { draggingDown, deltaY } = state.batchSwipe;
    state.batchSwipe = null;
    dialog.style.transform = '';
    if (draggingDown && deltaY > 110) {
      const closeBtn = document.getElementById('batch-close');
      if (closeBtn) closeBtn.click();
    }
  };

  dialog.addEventListener('touchend', finishBatchSwipe, { passive: true });
  dialog.addEventListener('touchcancel', finishBatchSwipe, { passive: true });
}

/* Left/Right Edge Drag to Switch Chamber Tabs, Reorder in Chamber, Scroll, and Trash Delete */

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
  const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
  const nextIdx = (curIdx + state.edgeDir + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length;
  return CHAMBERS_ORDER[nextIdx] || null;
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
  const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
  const nextIdx = (curIdx + dir + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length;
  const targetTab = CHAMBERS_ORDER[nextIdx];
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
  const curIdx = Math.max(0, CHAMBERS_ORDER.indexOf(state.activeTab));
  const prevTab = CHAMBERS_ORDER[(curIdx - 1 + CHAMBERS_ORDER.length) % CHAMBERS_ORDER.length];
  const nextTab = CHAMBERS_ORDER[(curIdx + 1) % CHAMBERS_ORDER.length];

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
  const completeEl = document.getElementById('drag-complete-zone');
  if (completeEl) {
    const rect = completeEl.getBoundingClientRect();
    const isHit = rect.width > 0 && rect.height > 0 &&
      clientX >= rect.left - 4 && clientX <= rect.right + 4 &&
      clientY >= rect.top - 8 && clientY <= rect.bottom + 8;
    completeEl.classList.toggle('is-hot', Boolean(isHit));
    if (isHit) matchedTab = 'complete';
  }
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
  const targetCutId = hoverTargetId || state.drag?.hoverTargetId;
  const sourceCutId = draggedCutId || state.drag?.cutId;
  const side = hoverSide || state.drag?.hoverSide || 'after';
  if (!targetCutId || !sourceCutId || targetCutId === sourceCutId) return false;

  const tabCuts = chamberView.sort(cutsForTab(state.activeTab));
  const groups = new Map();
  for (const cut of tabCuts) {
    const key = cut.batch_id ? `batch:${cut.batch_id}` : cut.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(cut);
  }
  const reorderedGroups = [...groups.values()];
  const fromIdx = reorderedGroups.findIndex(group => group[0].id === sourceCutId);
  const targetIdx = reorderedGroups.findIndex(group => group[0].id === targetCutId);
  if (fromIdx === -1 || targetIdx === -1) return false;

  if (side === 'swap') {
    [reorderedGroups[fromIdx], reorderedGroups[targetIdx]] = [reorderedGroups[targetIdx], reorderedGroups[fromIdx]];
  } else {
    const [moved] = reorderedGroups.splice(fromIdx, 1);
    let insertIdx = side === 'before' ? targetIdx : targetIdx + 1;
    if (fromIdx < targetIdx) insertIdx -= 1;
    insertIdx = Math.max(0, Math.min(reorderedGroups.length, insertIdx));
    if (insertIdx === fromIdx) return false;
    reorderedGroups.splice(insertIdx, 0, moved);
  }
  const reordered = reorderedGroups.flat();
  const tab = state.activeTab;
  const { error } = await supabase.rpc('reorder_chamber_cuts', {
    chamber_tab: tab, ordered_ids: reordered.map(item => item.id),
  });
  if (error) throw error;
  reordered.forEach((item, index) => { item.sort_order = index + 1; });
  if (chamberView.get(tab).sort !== 'manual') chamberView.useManual(tab);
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
    if (Date.now() < state.suppressClickUntil && !e.target.closest?.('#batch-dialog')) {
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
  const w = Math.max(1, sourceCard.offsetWidth);
  const h = Math.max(1, sourceCard.offsetHeight);

  const ghost = sourceCard.cloneNode(true);
  ghost.id = 'drag-floating-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('tabindex');
  ghost.removeAttribute('role');
  const layoutProperties = [
    'display', 'grid-template-rows', 'grid-template-columns', 'grid-auto-rows', 'grid-auto-columns',
    'grid-row', 'grid-column', 'align-items', 'align-content', 'justify-content',
    'flex-direction', 'row-gap', 'column-gap', 'padding', 'text-align',
  ];
  const preserveLayout = (source, clone) => {
    const layout = getComputedStyle(source);
    for (const property of layoutProperties) clone.style.setProperty(property, layout.getPropertyValue(property));
  };
  preserveLayout(sourceCard, ghost);
  [...sourceCard.children].forEach((child, index) => preserveLayout(child, ghost.children[index]));
  const progress = sourceCard.querySelector('.batch-card-progress');
  if (progress) preserveLayout(progress, ghost.querySelector('.batch-card-progress'));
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
          batchId: state.holdState.batchId,
          sourceZone: state.holdState.sourceZone,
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
        const hitCard = hitEl?.closest('#cuts-grid .cut-card[data-cut-id]');
        if (hitCard?.dataset.batchId && !state.drag.batchId && state.drag.sourceZone === state.activeTab) {
          clearCardHoverFeedback();
          hitCard.classList.add('is-drop-target');
        } else {
          const targetCard = hitCard || findNearestCutCard(e.clientX, e.clientY, state.drag.cutId);
          updateCardHoverOnly(targetCard, e.clientX, e.clientY);
        }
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
      const dropBatchId = commit && !droppedOnTrash && !targetChamberTab
        ? document.elementFromPoint(e.clientX, e.clientY)?.closest('#cuts-grid .cut-card[data-batch-id]')?.dataset.batchId
        : null;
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
      if (d.batchId) {
        if (droppedOnTrash) {
          await batchView.deletePieces(d.batchId, d.sourceZone);
        } else if (landedTab === 'complete') {
          return;
        } else if (landedTab !== d.sourceZone) {
          batchView.move(d.batchId, d.sourceZone, landedTab);
        } else if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
          renderAll();
        }
        return;
      }
      const cut = state.cuts.find((c) => c.id === d.cutId);
      if (!cut) return;
      if (dropBatchId && !cut.batch_id && landedTab === d.sourceZone) {
        batchView.confirmAdd(cut, dropBatchId, landedTab);
        return;
      }

      if (droppedOnTrash) {
        const confirmed = await openConfirmModal({
          title: 'Delete Cut',
          message: `Delete "${cut.name}"? This cannot be undone.`,
          confirmLabel: 'Delete cut',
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
          showToast(err.message || 'Failed to delete cut.');
        }
        return;
      }

      if (landedTab === 'complete') {
        if (cut.status !== 'completed') {
          state.selectedCutId = cut.id;
          gridHighlightSelected(cut.id);
          await completeCutWithConfirm(cut);
        }
        return;
      }
      if (landedTab === 'completed') {
        if (cut.status !== 'completed') {
          state.selectedCutId = cut.id;
          gridHighlightSelected(cut.id);
          await completeCutWithConfirm(cut);
        } else if (await commitHoverReorderIfAny(savedHoverTargetId, savedHoverSide, savedDraggedCutId)) {
          renderAll();
        }
        return;
      }

      if (cut.status === 'completed') {
        state.selectedCutId = cut.id;
        if (landedTab === 'fridge') {
          openPullModalForCut(cut, canEnterPostCureEq(cut) ? 'eq_post_cure' : 'eq_mid_cure', { equalizationOnly: true });
        } else {
          openPrepHangModalForCut(cut, landedTab);
        }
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
      showToast(err.message || 'Failed to save the drop.');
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

const COMPLETE_TICK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.5 2.5L16 9"/></svg>';
const SCALE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="1" width="20" height="4" rx="2"/><line x1="12" y1="5" x2="12" y2="8"/><rect x="9" y="8" width="6" height="2" rx="1"/><path d="M4 10 Q3 10 2 12 L2 20 Q2 22 4 22 L20 22 Q22 22 22 20 L22 12 Q21 10 20 10 Z"/><circle cx="12" cy="16" r="5.5"/><line x1="12" y1="10.5" x2="12" y2="12"/><line x1="12" y1="20" x2="12" y2="21.5"/><line x1="6.5" y1="16" x2="8" y2="16"/><line x1="16" y1="16" x2="17.5" y2="16"/><line x1="8.1" y1="12.1" x2="9.2" y2="13.2"/><line x1="15.9" y1="12.1" x2="14.8" y2="13.2"/><line x1="8.1" y1="19.9" x2="9.2" y2="18.8"/><line x1="15.9" y1="19.9" x2="14.8" y2="18.8"/><circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none"/><line x1="12" y1="16" x2="15.5" y2="12.5"/></svg>';
const HANG_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v9"/><path d="M12 12a5 5 0 1 0 5 5"/><path d="M9 3h6"/></svg>';
const MOVE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3L4 7l4 4"/><path d="M4 7h16"/><path d="M16 21l4-4-4-4"/><path d="M20 17H4"/></svg>';
const ROTATE_CCW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.5 15a9 9 0 1 0 2.1-9.4L1 10"/></svg>';
const CLOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';

function openConfirmModal({ title = 'Confirm Action', message = '', confirmLabel = 'Continue', cancelLabel = 'Cancel', danger = true, complete = false } = {}) {
  const modal = document.getElementById('confirm-modal');
  if (!modal) return Promise.resolve(window.confirm(message || title));
  document.getElementById('confirm-modal-title').textContent = title;
  document.getElementById('confirm-modal-message').textContent = message;
  const cancel = document.getElementById('btn-cancel-confirm-modal');
  if (cancel) cancel.textContent = cancelLabel;
  const accept = document.getElementById('btn-accept-confirm-modal');
  if (complete) {
    accept.className = 'btn-emerald btn-tick';
    accept.innerHTML = COMPLETE_TICK_SVG;
    const label = document.createElement('span');
    label.textContent = confirmLabel;
    accept.append(label);
  } else {
    accept.textContent = confirmLabel;
    accept.className = danger ? 'btn-danger' : 'btn-primary';
  }
  modal.classList.remove('hidden');
  return new Promise((resolve) => {
    _confirmResolver = resolve;
  });
}
window.openConfirmModal = openConfirmModal;

function openPrepHangModalForCut(cut, presetZone = 'curing') {
  if (cut.eq_only) {
    showToast('Edit this cut and turn off EQ only before moving it to drying or fermentation.');
    return;
  }
  const entryWeight = cut.zone === 'fermentation' && presetZone === 'curing' ? Number(cut.start_weight_g) : 0;
  const latestW = entryWeight || getLatestCutWeight(cut, cut.logs);
  document.getElementById('prep-hang-subtitle').textContent = `${cut.name} • ${formatCureMethodName(cut.cure_method)}`;
  const returning = presetZone === 'curing' && isCuringReturn(cut);
  const destination = document.getElementById('prep-hang-zone');
  const weight = document.getElementById('prep-hang-weight');
  const modal = document.getElementById('prep-hang-modal');
  destination.closest('label').classList.toggle('hidden', returning || cut.status === 'completed');
  weight.closest('label').classList.toggle('hidden', returning);
  weight.required = !returning;
  document.getElementById('prep-hang-min').closest('label').classList.toggle('hidden', returning || presetZone === 'fermentation');
  modal.querySelector('.modal-title').textContent = returning ? 'Return to Curing'
    : presetZone === 'fermentation' ? 'Move to Fermentation' : 'Prep & Hang';
  modal.querySelector('button[type="submit"]').innerHTML = (returning ? ROTATE_CCW_SVG : (presetZone === 'fermentation' ? '' : HANG_SVG)) + (returning ? 'Return cut'
    : presetZone === 'fermentation' ? 'Start fermentation' : 'Hang cut');
  destination.value = presetZone;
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

function syncPullSubmitLabel() {
  const mode = document.getElementById('pull-mode').value;
  document.getElementById('pull-submit').textContent = mode === 'finish_complete' ? 'Complete cut' : 'Move to EQ fridge';
}

function openPullModalForCut(cut, defaultMode = 'finish_complete', options = {}) {
  const eqOnly = Boolean(options.equalizationOnly);
  const completeOnly = Boolean(options.completeOnly);
  const titleEl = document.getElementById('pull-modal-title');
  const modeSelect = document.getElementById('pull-mode');
  const canPost = canEnterPostCureEq(cut);
  const resolvedMode = eqOnly && (defaultMode === 'finish_complete' || (defaultMode === 'eq_post_cure' && !canPost))
    ? 'eq_mid_cure'
    : (completeOnly ? 'finish_complete' : defaultMode);

  if (titleEl) {
    titleEl.textContent = eqOnly
      ? (options.lockMode ? (resolvedMode === 'eq_post_cure' ? 'Post-cure EQ' : 'Mid-cure EQ') : 'Fridge Equalization')
      : (completeOnly ? 'Confirm Completed Cut' : 'Pull or Complete Cut');
  }
  if (modeSelect) {
    Array.from(modeSelect.options).forEach((opt) => {
      if (opt.value === 'finish_complete') {
        opt.hidden = eqOnly;
        opt.disabled = eqOnly;
      } else {
        opt.hidden = completeOnly || (opt.value === 'eq_post_cure' && !canPost);
        opt.disabled = opt.hidden;
      }
    });
    modeSelect.value = resolvedMode;
    modeSelect.closest('label')?.classList.toggle('hidden', Boolean(options.lockMode));
    syncChoicePicker('pull-mode');
  }

  document.getElementById('pull-modal-subtitle').textContent = `${cut.name} • Current: ${getLatestCutWeight(cut, cut.logs)}g`;
  document.getElementById('pull-eq-days').value = '7';
  document.getElementById('pull-eq-ready-date').value = formatOffsetIsoDate(7);
  document.getElementById('pull-notes').value = cut.notes || '';
  document.getElementById('pull-eq-options').classList.toggle('hidden', resolvedMode === 'finish_complete');
  syncPullSubmitLabel();
  const pm = document.getElementById('pull-modal');
  pm.dataset.targetCutId = cut.id;
  pm.classList.remove('hidden');
}

let completionPromptBusy = false;
let completionPromptTimer = null;
let completionPromptMemory = {};

function completionPromptKey() {
  return 'curing-chamber.completion-prompt.' + (state.session?.user?.id || 'local');
}

function completionSignature(cut) {
  const logs = (cut.logs || []).map(log => [log.id || '', Number(log.weight_g), log.logged_date || ''].join(':'))
    .sort().join('|');
  return [
    cut.zone, cut.status, cut.sheet_status || '', cut.eq_only ? '1' : '0',
    cut.start_weight_g || '', cut.current_weight_g || '', cut.green_weight_g || '',
    cut.target_min_pct ?? '', cut.target_max_pct ?? '',
    cut.chamber_start_date || '', cut.start_date || '', cut.ready_date || '',
    JSON.stringify(cut.eq_rests || []), logs,
  ].join('~');
}

function readCompletionPromptAsked() {
  try {
    const value = JSON.parse(localStorage.getItem(completionPromptKey()) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return completionPromptMemory;
  }
}

function markCompletionPromptAsked(cuts) {
  const asked = readCompletionPromptAsked();
  for (const cut of cuts) asked[cut.id] = completionSignature(cut);
  completionPromptMemory = asked;
  try { localStorage.setItem(completionPromptKey(), JSON.stringify(asked)); } catch { /* Keep it in memory. */ }
}

function isCompletionPromptAsked(cut) {
  return readCompletionPromptAsked()[cut.id] === completionSignature(cut);
}

function isCutReadyToComplete(cut, source = 'curing') {
  if (!cut || cut.status !== 'active' || !(Number(cut.start_weight_g) > 0)) return false;
  if (source === 'fridge') {
    if (cut.zone !== 'fridge' || cut.eq_only || !hasCuringBaseline(cut)) return false;
    const schedule = computeFridgeScheduleInfo(cut);
    if (schedule.daysRemaining == null || schedule.daysRemaining > 0) return false;
  } else if (cut.zone !== 'curing') return false;
  const metrics = computeCutMetrics(cut, cut.logs);
  return metrics.lossPct >= metrics.lossMin;
}

function completionPromptDetail(cut, source) {
  const latest = getLatestCutWeight(cut, cut.logs);
  const metrics = computeCutMetrics(cut, cut.logs);
  const range = metrics.lossMin === metrics.lossMax ? `${metrics.lossMin}%` : `${metrics.lossMin}–${metrics.lossMax}%`;
  return `${latest > 0 ? latest + ' g' : 'No weight'} · Loss ${metrics.lossPct.toFixed(1)}% · Target ${range}${source === 'fridge' ? ' · EQ done' : ''}`;
}

function openCompletionPrompt(readyCuts, { total = null, source = 'curing', groupBatches = false } = {}) {
  if (!readyCuts.length || completionPromptBusy) return Promise.resolve(false);
  completionPromptBusy = true;
  markCompletionPromptAsked(readyCuts);
  const multi = readyCuts.length > 1 || (Number.isFinite(total) && total > 1);
  const chamber = source === 'fridge' ? 'EQ Fridge' : 'curing';
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.id = 'completion-prompt-dialog';
    dialog.className = 'app-dialog';
    dialog.setAttribute('aria-labelledby', 'completion-prompt-title');

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.id = 'completion-prompt-title';
    title.textContent = multi ? 'Ready to complete' : 'Complete cut?';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn-muted';
    close.setAttribute('aria-label', 'Close move to completed');
    close.textContent = '✕';
    head.append(title, close);

    const message = document.createElement('p');
    message.className = 'sheet-meta';
    if (multi) {
      const count = readyCuts.length;
      const one = count === 1;
      if (source === 'fridge') {
        message.textContent = `${count} piece${one ? '' : 's'} finished EQ and ${one ? 'is' : 'are'} ready to complete. Uncheck ${one ? 'the piece' : 'pieces'} to keep in ${chamber}.`;
      } else {
        message.textContent = `${count} piece${one ? '' : 's'} ${one ? 'is' : 'are'} ready to complete. Uncheck ${one ? 'the piece' : 'pieces'} to keep in curing.`;
      }
    } else {
      message.textContent = source === 'fridge'
        ? 'Your cut finished EQ and is within target range. Move it to Completed?'
        : 'Your cut is within curing range. Move it to Completed?';
    }
    dialog.append(head, message);

    let rows = [];
    if (multi) {
      const list = document.createElement('div');
      list.className = 'completion-list';
      const groups = new Map();
      const sorted = [...readyCuts].sort((a, b) =>
        String(a.batch_name || '').localeCompare(String(b.batch_name || ''), undefined, { numeric: true })
        || batchPieceLabel(a).localeCompare(batchPieceLabel(b), undefined, { numeric: true }));
      if (groupBatches) {
        for (const cut of sorted) {
          const key = cut.batch_id || '__single';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(cut);
        }
      } else {
        groups.set('__all', sorted);
      }
      for (const [key, cuts] of groups) {
        if (groupBatches) {
          const heading = document.createElement('h3');
          heading.className = 'batch-delete-group';
          heading.textContent = key === '__single' ? 'Single cuts' : (cuts[0].batch_name || 'Batch');
          list.append(heading);
        }
        for (const cut of cuts) {
          const row = document.createElement('label');
          row.className = 'batch-check-row';
          const check = document.createElement('input');
          check.type = 'checkbox';
          check.checked = true;
          const copy = document.createElement('span');
          copy.className = 'batch-check-text';
          const name = document.createElement('span');
          name.textContent = batchPieceLabel(cut);
          const detail = document.createElement('small');
          detail.className = 'batch-check-detail';
          detail.textContent = completionPromptDetail(cut, source);
          copy.append(name, detail);
          row.append(check, copy);
          list.append(row);
          rows.push({ cut, check });
        }
      }
      dialog.append(list);
    } else {
      const detail = document.createElement('p');
      detail.className = 'sheet-meta completion-single';
      detail.textContent = `${batchPieceLabel(readyCuts[0])} · ${completionPromptDetail(readyCuts[0], source)}`;
      dialog.append(detail);
    }

    const status = document.createElement('p');
    status.className = 'error-banner hidden';
    status.setAttribute('role', 'status');
    const footer = document.createElement('div');
    footer.className = 'completion-footer';
    const keep = document.createElement('button');
    keep.type = 'button';
    keep.className = 'btn-secondary';
    keep.innerHTML = CLOCK_SVG + (source === 'fridge' ? 'Keep in EQ Fridge' : 'Keep in curing');
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'btn-emerald btn-tick';
    confirm.innerHTML = COMPLETE_TICK_SVG;
    const confirmLabel = document.createElement('span');
    confirmLabel.textContent = 'Complete cut';
    confirm.append(confirmLabel);
    footer.append(keep, confirm);
    dialog.append(status, footer);
    document.body.append(dialog);
    bindDialogBackdrop(dialog);

    let saving = false;
    let settled = false;
    let result = false;
    const updateConfirm = () => {
      if (!rows.length) {
        confirm.disabled = saving;
        return;
      }
      const count = rows.filter(row => row.check.checked).length;
      confirm.disabled = saving || count === 0;
      confirmLabel.textContent = count === 0 ? 'Complete cut' : count === 1 ? 'Complete cut' : `Complete ${count} cuts`;
      keep.disabled = saving;
      close.disabled = saving;
    };
    for (const row of rows) row.check.addEventListener('change', updateConfirm);
    updateConfirm();

    close.onclick = () => { if (!saving) dialog.close(); };
    keep.onclick = () => { if (!saving) dialog.close(); };
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (dialog.isConnected) dialog.remove();
      if (settled) return;
      settled = true;
      completionPromptBusy = false;
      resolve(result);
    }, { once: true });

    confirm.onclick = async () => {
      if (saving) return;
      const selected = rows.length
        ? rows.filter(row => row.check.checked).map(row => row.cut)
        : [readyCuts[0]];
      if (!selected.length) return;
      saving = true;
      updateConfirm();
      status.classList.add('hidden');
      try {
        for (const cut of selected) await completeCut(cut, cut.notes || '');
        result = true;
        if (dialog.open) dialog.close();
        if (selected.some(cut => cut.id === state.selectedCutId)) closeInspectorSheet(false);
        await refreshWorkspace();
        showToast(selected.length === 1 ? 'Moved cut to Completed.' : `Moved ${selected.length} cuts to Completed.`);
      } catch (error) {
        saving = false;
        updateConfirm();
        status.textContent = error.message || 'Could not move the cut to Completed.';
        status.classList.remove('hidden');
        refreshWorkspace().catch(() => {});
      }
    };
    dialog.showModal();
  });
}

function maybePromptReadyCuts(cuts, { total = null, source = 'curing', groupBatches = false } = {}) {
  const ready = cuts.filter(cut => cut && isCutReadyToComplete(cut, source) && !isCompletionPromptAsked(cut));
  if (!ready.length) return Promise.resolve(false);
  return openCompletionPrompt(ready, { total, source, groupBatches });
}

function scheduleReadyEqCompletionPrompt(delay = 350) {
  clearTimeout(completionPromptTimer);
  completionPromptTimer = setTimeout(() => {
    completionPromptTimer = null;
    if (document.hidden || state.drag || completionPromptBusy) return;
    if (document.querySelector('dialog[open], .modal-backdrop:not(.hidden)')) return;
    const sheet = document.getElementById('inspector-sheet');
    const sheetOpen = sheet && !sheet.classList.contains('hidden');
    if (sheetOpen) {
      const cut = state.cuts.find(item => item.id === state.selectedCutId && item.status === 'active');
      if (cut && cut.zone === 'fridge' && isCutReadyToComplete(cut, 'fridge') && !isCompletionPromptAsked(cut)) {
        openCompletionPrompt([cut], { source: 'fridge', total: 1 });
      }
      return;
    }
    if (state.activeTab !== 'fridge') return;
    const ready = state.cuts.filter(cut => isCutReadyToComplete(cut, 'fridge') && !isCompletionPromptAsked(cut));
    if (ready.length) openCompletionPrompt(ready, { source: 'fridge', groupBatches: true });
  }, delay);
}

async function completeCutWithConfirm(cut) {
  if (!cut || cut.status === 'completed') return;
  const confirmed = await openConfirmModal({
    title: 'Complete cut?',
    message: `Mark "${cut.name}" as completed?`,
    confirmLabel: 'Complete cut',
    danger: false,
    complete: true,
  });
  if (!confirmed) return;
  try {
    await completeCut(cut, cut.notes || '');
    closeInspectorSheet(false);
    await refreshWorkspace();
  } catch (error) {
    showToast(error.message || 'Could not complete the cut.');
  }
}

function openEditModalForCut(cut) {
  const isFridge = cut.zone === 'fridge';
  const status = normalizeFridgeStatus(cut.sheet_status);
  const eqRest = isFridge && status !== 'Fridge Curing';
  const correction = eqRest && cut.status === 'active';
  const mode = document.getElementById('edit-post-cure-mode');
  const currentMode = status === 'Mid-Cure EQ' ? 'mid' : 'post';
  const eqWeight = document.getElementById('edit-cut-green-weight');
  const ferment = cut.zone === 'fermentation' && cut.status === 'active';
  document.getElementById('edit-fermentation-start-field').classList.toggle('hidden', !ferment);
  document.getElementById('edit-fermentation-start').value = ferment ? localDateTimeInput(getFermentationStart(cut)) : '';
  document.getElementById('edit-cut-start-date').closest('label').classList.toggle('hidden', ferment);
  document.getElementById('edit-post-cure-mode-field').classList.toggle('hidden', !correction);
  mode.value = currentMode;
  for (const option of mode.options) {
    const label = option.value === 'mid' ? 'Mid-cure EQ' : 'Post-cure EQ';
    option.textContent = option.value === currentMode ? label : `Change to ${label}`;
  }
  eqWeight.disabled = !isFridge || eqRest;
  eqWeight.closest('label').classList.toggle('hidden', eqRest);
  document.getElementById('edit-eq-only').checked = Boolean(cut.eq_only);
  document.getElementById('edit-eq-only-field').classList.toggle('hidden',
    !isFridge || normalizeFridgeStatus(cut.sheet_status) !== 'Fridge Curing');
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

function bindSwipeDownToClose(dialog) {
  if (!dialog || dialog.dataset.swipeDismissBound) return;
  dialog.dataset.swipeDismissBound = '1';
  if (['app-calendar', 'app-number-picker', 'quick-tour'].includes(dialog.id)) return;
  let swipe = null;
  const scrollables = () => [dialog, ...dialog.querySelectorAll('*')].filter(el => {
    const style = getComputedStyle(el);
    return (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
  });
  const reset = () => { dialog.style.transform = ''; };
  dialog.addEventListener('touchstart', (event) => {
    swipe = null;
    if (!dialog.open || event.touches.length !== 1) return;
    if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (scrollables().some(el => el.scrollTop > 2)) return;
    const touch = event.touches[0];
    swipe = { startX: touch.clientX, startY: touch.clientY, dragging: false, locked: false, deltaY: 0 };
  }, { passive: true });
  dialog.addEventListener('touchmove', (event) => {
    if (!swipe || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dy = touch.clientY - swipe.startY;
    const dx = Math.abs(touch.clientX - swipe.startX);
    if (!swipe.locked && (dy < -8 || dx > Math.abs(dy))) {
      swipe.locked = true;
      swipe.dragging = false;
      swipe.deltaY = 0;
      reset();
      return;
    }
    if (swipe.locked) return;
    if (scrollables().some(el => el.scrollTop > 2)) {
      swipe.locked = true;
      swipe.dragging = false;
      reset();
      return;
    }
    if (dy > 10 && dy > dx) {
      swipe.dragging = true;
      swipe.deltaY = dy;
      dialog.style.transform = `translateY(${Math.min(240, dy)}px)`;
    }
  }, { passive: true });
  const finish = (event) => {
    if (!swipe) return;
    const { dragging, deltaY } = swipe;
    swipe = null;
    reset();
    if (event.type === 'touchend' && dragging && deltaY > 100) {
      state.suppressClickUntil = Date.now() + 450;
      if (typeof dialog._swipeClose === 'function') {
        dialog._swipeClose();
      } else {
        const closeBtn = dialog.querySelector('.modal-head .icon-btn-muted, form[method="dialog"] button, .icon-btn-muted');
        if (closeBtn) closeBtn.click();
        if (dialog.open) dialog.close();
      }
    }
  };
  dialog.addEventListener('touchend', finish, { passive: true });
  dialog.addEventListener('touchcancel', finish, { passive: true });
  dialog.addEventListener('close', () => { swipe = null; reset(); });
}

function bindDialogBackdrop(dialog) {
  bindSwipeDownToClose(dialog);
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
  const list = document.getElementById('cut-picker-options');

  bindDialogBackdrop(picker);

  function bindPicker(triggerId, groups, onSelect) {
    document.getElementById(triggerId).addEventListener('click', () => {
      list.replaceChildren();
      for (const [, options] of groups()) {
        const group = document.createElement('section');
        const card = document.createElement('div');
        card.className = 'cut-picker-card';
        for (const option of options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'cut-picker-row' + (option.selected ? ' is-selected' : '');
          const left = document.createElement('span');
          left.className = 'cut-picker-row-label';
          if (option.artwork) {
            const image = document.createElement('img');
            image.src = cutArtworkUrl(option.artwork);
            image.alt = '';
            image.className = 'cut-picker-row-art';
            left.append(image);
          }
          const text = document.createElement('span');
          text.className = 'cut-picker-row-text';
          text.textContent = option.label;
          left.append(text);
          button.append(left);
          const ring = document.createElement('span');
          ring.className = 'cut-picker-row-ring';
          const dot = document.createElement('span');
          dot.className = 'cut-picker-row-dot';
          ring.append(dot);
          button.append(ring);
          button.addEventListener('click', () => {
            onSelect(option);
            picker.close();
          });
          card.append(button);
        }
        group.append(card);
        list.append(group);
      }
      list.scrollTop = 0;
      picker.showModal();
    });
  }

  bindPicker('btn-sheet-move-chamber', () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    const options = [{ label: 'Mid-cure EQ', value: 'eq_mid_cure' }];
    if (canEnterPostCureEq(cut)) options.push({ label: 'Post-cure EQ', value: 'eq_post_cure' });
    if (cut?.status === 'completed' || cut?.zone === 'fermentation') options.push({ label: 'Curing Chamber', value: 'curing' });
    if (cut?.status === 'completed' || cut?.zone !== 'fermentation') options.push({ label: 'Fermentation Chamber', value: 'fermentation' });
    return [['', options]];
  }, ({ value }) => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut) return;
    if (value.startsWith('eq_')) openPullModalForCut(cut, value, { equalizationOnly: true, lockMode: true });
    else openPrepHangModalForCut(cut, value);
  });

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

    bindPicker(trigger.id, () => {
      const options = Array.from(select.options)
        .filter(option => !option.disabled && !option.hidden && option.value !== '')
        .map(option => ({ label: option.textContent.trim(), value: option.value, selected: option.value === select.value }));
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
  bindPicker('new-cut-preset', () => presetGroups, (option) => {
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
  bindPicker('new-cut-shape-trigger', () => shapeGroups, (option) => {
    setCutShape('new', option.value);
    setCutPickerLabel('new-cut-preset', 'Custom cut');
  });
  bindPicker('edit-cut-shape-trigger', () => shapeGroups, (option) => {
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
  bindChoicePicker('edit-post-cure-mode', 'Post-cure mode');
  bindChoicePicker('chamber-settings-zone', 'Chamber');
  bindChoicePicker('chamber-settings-source', 'Sensor source');
  bindChoicePicker('chamber-settings-temperature-sensor', 'Temperature sensor');
  bindChoicePicker('chamber-settings-humidity-sensor', 'Humidity sensor');
  window.syncChoicePicker = syncChoicePicker;
  window.bindChoicePicker = bindChoicePicker;
}

function bindUIEvents() {
  bindCalendar();
  bindNumberPicker();
  chamberView = bindChamberView({ getZone: () => state.activeTab, onChange: () => {
    renderCutsGrid();
    document.getElementById('cuts-grid').scrollTop = 0;
  } });
  bindDialogBackdrop(chamberView.dialog);
  batchView = bindBatchView({
    getActiveZone: () => state.activeTab,
    getCuts: () => state.cuts,
    getChambers: () => state.chambers,
    refresh: refreshWorkspace,
    openCut: (cut, reopenBatch) => {
      const sourceTab = state.activeTab;
      switchToTabWithDirection(cut.status === 'completed' ? 'completed' : cut.zone);
      state.selectedCutId = cut.id;
      gridHighlightSelected(cut.id);
      pushView(() => {
        switchToTabWithDirection(sourceTab);
        reopenBatch();
      });
      history.pushState({ ...history.state, batchInspector: true }, '');
      openInspectorSheet();
    },
    notify: showToast,
    renderPieceCard: (cut, options) => renderBatchPieceCard(cut, options),
    afterBatchWeighIn: async ({ cutIds, total }) => {
      const cuts = cutIds.map(id => state.cuts.find(cut => cut.id === id)).filter(Boolean);
      await maybePromptReadyCuts(cuts, { source: 'curing', total });
    },
    onDismiss: () => {
      if (!hasView()) return;
      popView();
    },
  });
  window.addEventListener('popstate', () => {
    if (hasView() && !history.state?.batchInspector) dismissInspectorSheet(true);
  });
  ensureBottomNavFourthTab();
  removeCompletedAccordionFromSheet();
  const voice = bindVoiceAssistant({
    getCuts: () => state.cuts,
    createCut: async ({ id, logId, name, zone, cutType, weightG }) => {
      const input = { name, zone, cutType, greenWeightG: weightG, startWeightG: weightG };
      await createCutBatch([{ id, logId, input }], state.chambers, state.session?.user?.id);
      await refreshWorkspace().catch(() => {});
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
  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitAuth();
  });

  document.getElementById('btn-sign-up').addEventListener('click', () => submitAuth(true));
  document.getElementById('btn-guest').addEventListener('click', continueAsGuest);
  document.getElementById('btn-google')?.addEventListener('click', async () => {
    if (state.authInProgress) return;
    state.authInProgress = true;
    setAuthError('');
    try {
      await signInWithGoogle();
      setTimeout(() => { state.authInProgress = false; }, 2000);
    } catch (error) {
      setAuthError(error.message || 'Could not start Google sign-in.');
      state.authInProgress = false;
    }
  });

  const accountMenu = document.getElementById('account-menu');
  const themeButtons = [...document.querySelectorAll('#account-theme [data-theme-mode]')];
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  let themeMode = 'dark';
  try {
    const saved = localStorage.getItem('curing-chamber.theme');
    if (saved && themeButtons.some(button => button.dataset.themeMode === saved)) themeMode = saved;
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
        // Theme preference could not be saved for this session.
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
        viewStack.length = 0;
        openInspectorSheet();
      }
    },
  });
  bindDialogBackdrop(notifications.dialog);
  document.getElementById('btn-notifications').addEventListener('click', () => {
    pushView(() => accountMenu.showModal());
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
    pushView(() => accountMenu.showModal());
    accountMenu.close();
    chamberSettings.open();
  });
  const tourBtn = document.getElementById('btn-show-tour');
  if (tourBtn) {
    tourBtn.addEventListener('click', () => {
      try {
        Object.keys(localStorage).forEach((k) => {
          if (k.startsWith('charcuterie:onboarding:') && !k.startsWith('charcuterie:onboarding:lesson1:')) localStorage.removeItem(k);
        });
      } catch (e) {}
      accountMenu.close();
      onboarding?.startTour();
    });
  }
  const lessonBtn = document.getElementById('btn-show-cut-lesson');
  if (lessonBtn) {
    lessonBtn.addEventListener('click', () => {
      accountMenu.close();
      onboarding?.startLesson();
    });
  }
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
  document.getElementById('btn-privacy-policy')?.addEventListener('click', () => {
    try { localStorage.setItem('curing-chamber.returnContext', JSON.stringify({ tab: state.activeTab, openAccount: true })); } catch {}
  });
  try {
    const raw = localStorage.getItem('curing-chamber.returnContext');
    if (raw) {
      localStorage.removeItem('curing-chamber.returnContext');
      const ctx = JSON.parse(raw);
      if (ctx?.tab && CHAMBERS_ORDER.includes(ctx.tab)) state.activeTab = ctx.tab;
      if (ctx?.openAccount) accountMenu.showModal();
    }
  } catch {}
  const addEmailDialog = document.getElementById('add-email-dialog');
  const deleteAccountDialog = document.getElementById('delete-account-dialog');
  bindDialogBackdrop(addEmailDialog);
  bindDialogBackdrop(deleteAccountDialog);
  for (const child of [document.getElementById('chamber-settings'), document.getElementById('notifications'), addEmailDialog, deleteAccountDialog]) {
    child.addEventListener('close', () => {
      if (!hasView()) return;
      popView();
    });
  }
  for (const dialog of [addEmailDialog, deleteAccountDialog]) {
    dialog.addEventListener('cancel', event => { if (state.authInProgress) event.preventDefault(); });
  }
  const accountEmail = document.getElementById('account-email');
  const accountKind = document.getElementById('account-kind');
  const addEmailButton = document.getElementById('btn-add-email');
  document.getElementById('btn-account').addEventListener('click', () => {
    viewStack.length = 0;
    const guest = isGuestUser();
    accountEmail.textContent = guest ? 'Guest workspace' : (state.session?.user?.email || '');
    accountKind.textContent = guest
      ? 'Guest account on this device · add email to sign in on other devices'
      : 'Signed in with email';
    addEmailButton.classList.toggle('hidden', !guest);
    accountMenu.showModal();
  });

  const addEmailForm = document.getElementById('add-email-form');
  const addEmailStatus = document.getElementById('add-email-status');
  const addEmailSubmit = document.getElementById('add-email-submit');
  addEmailButton.addEventListener('click', () => {
    pushView(() => accountMenu.showModal());
    accountMenu.close();
    addEmailForm.reset();
    addEmailStatus.textContent = '';
    addEmailDialog.showModal();
    document.getElementById('guest-email').focus();
  });
  document.getElementById('add-email-cancel').addEventListener('click', () => addEmailDialog.close());
  addEmailForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (state.authInProgress || !addEmailForm.reportValidity()) return;
    state.authInProgress = true;
    addEmailSubmit.disabled = true;
    addEmailStatus.textContent = 'Saving email…';
    try {
      const { user } = await addEmailToAccount(document.getElementById('guest-email').value.trim(), document.getElementById('guest-password').value);
      const emailConfirmed = Boolean(user?.email_confirmed_at || user?.confirmed_at);
      const session = await getSession();
      await syncAuthScreen(session);
      document.getElementById('guest-password').value = '';
      addEmailDialog.close();
      showToast(emailConfirmed
        ? 'Email saved. You can use it to sign in.'
        : 'Email saved. Check your email to confirm, then sign in on other devices.');
    } catch (error) {
      addEmailStatus.textContent = error.message || 'Could not save your email. Please try again.';
    } finally {
      state.authInProgress = false;
      addEmailSubmit.disabled = false;
    }
  });

  const deleteInput = document.getElementById('delete-account-confirmation');
  const deleteStatus = document.getElementById('delete-account-status');
  const deleteConfirm = document.getElementById('delete-account-confirm');
  const updateDeleteConfirm = () => {
    deleteConfirm.disabled = state.authInProgress || deleteInput.value.trim().toUpperCase() !== 'DELETE';
  };
  deleteInput.addEventListener('input', updateDeleteConfirm);
  document.getElementById('btn-delete-account').addEventListener('click', () => {
    pushView(() => accountMenu.showModal());
    accountMenu.close();
    deleteInput.value = '';
    deleteStatus.textContent = '';
    updateDeleteConfirm();
    deleteAccountDialog.showModal();
    deleteInput.focus();
  });
  document.getElementById('delete-account-cancel').addEventListener('click', () => {
    if (!state.authInProgress) deleteAccountDialog.close();
  });
  deleteConfirm.addEventListener('click', async () => {
    if (deleteInput.value.trim().toUpperCase() !== 'DELETE' || state.authInProgress) return;
    state.authInProgress = true;
    updateDeleteConfirm();
    deleteStatus.textContent = 'Deleting your account…';
    try {
      await deleteAccount();
      await clearLocalSession().catch(() => {});
      viewStack.length = 0;
      deleteAccountDialog.close();
      await syncAuthScreen(null);
      setAuthStage();
      setAuthError('Your account and workspace data were deleted.');
    } catch (error) {
      deleteStatus.textContent = error.message || 'Could not delete your account. Please try again.';
    } finally {
      state.authInProgress = false;
      updateDeleteConfirm();
    }
  });

  const signOutButton = document.getElementById('btn-sign-out');
  signOutButton.addEventListener('click', async () => {
    accountMenu.close();
    const confirmed = await openConfirmModal({
      title: 'Sign out',
      message: 'Sign out of this account on this device?',
      confirmLabel: 'Sign out',
      danger: false,
    });
    if (!confirmed) {
      accountMenu.showModal();
      return;
    }
    signOutButton.disabled = true;
    try {
      viewStack.length = 0;
      closeWorkshopArchive(true);
      closeInspectorSheet(false);
      const batchDialog = document.getElementById('batch-dialog');
      if (batchDialog?.open) batchDialog.close();
      await signOut();
    } catch (error) {
      showToast(error.message || 'Could not sign out.');
      accountMenu.showModal();
    } finally {
      signOutButton.disabled = false;
    }
  });

  document.querySelectorAll('.bottom-nav .nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.getAttribute('data-nav-tab')));
  });

  document.getElementById('btn-close-inspector-sheet').addEventListener('click', () => dismissInspectorSheet(true));
  document.getElementById('inspector-sheet').addEventListener('click', (e) => {
    if (e.target.id === 'inspector-sheet') dismissInspectorSheet(true);
  });
  document.getElementById('sheet-weight-input').addEventListener('input', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    updateLossPreview(cut);
  });

  const weighDialog = document.getElementById('sheet-weigh-dialog');
  const logSave = document.getElementById('sheet-save-weigh-in');
  const logDelete = document.getElementById('sheet-delete-weigh-in');
  let editingLog;
  bindDialogBackdrop(weighDialog);

  function openWeighIn(cut, log, readOnly = false) {
    if (!cut) return;
    editingLog = log;
    weighDialog.dataset.logId = log?.id || '';
    const initial = isInitialWeightLog(log);
    const input = document.getElementById('sheet-weight-input');
    const date = document.getElementById('sheet-log-date');
    const note = document.getElementById('sheet-log-note');
    document.getElementById('sheet-weigh-title').textContent = initial ? 'Starting weigh-in' : readOnly ? 'Weigh-in details' : log ? 'Edit weigh-in' : 'Log weigh-in';
    input.value = log ? String(log === currentBaselineLog(cut, cut.logs) ? cut.start_weight_g : log.weight_g) : '';
    input.placeholder = String(getLatestCutWeight(cut, cut.logs) || '0.0');
    date.value = log?.logged_date || todayIsoDate();
    note.value = initial ? 'Change the starting weight in Edit cut.' : log?.note || '';
    const viewing = initial || readOnly;
    const details = document.getElementById('sheet-weigh-details');
    details.hidden = !viewing;
    details.replaceChildren();
    if (viewing) {
      for (const value of [input.value + ' g', parseIsoDateOnly(date.value)?.toLocaleDateString(), log?.note,
        initial ? 'Change the starting weight in Edit cut.' : '']) {
        if (!value) continue;
        const line = document.createElement('div');
        line.textContent = value;
        details.append(line);
      }
    }
    document.getElementById('sheet-weigh-fields').hidden = viewing;
    for (const field of [input, date, note]) field.disabled = viewing;
    logSave.hidden = viewing;
    logDelete.hidden = !log || viewing;
    document.getElementById('sheet-edit-weigh-in').hidden = !(viewing && log && !initial);
    document.getElementById('sheet-cancel-weigh-in').setAttribute('aria-label', 'Close ' + document.getElementById('sheet-weigh-title').textContent.toLowerCase());
    updateLossPreview(cut);
    if (!weighDialog.open) weighDialog.showModal();
    if (!initial && !readOnly) input.focus();
  }
  document.getElementById('sheet-edit-weigh-in').addEventListener('click', () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (cut && editingLog) openWeighIn(cut, editingLog, false);
  });

  document.getElementById('sheet-next-weigh-in').addEventListener('click', () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (cut) openWeighIn(cut);
  });
  const historyList = document.getElementById('sheet-history-list');
  const reminderDialog = document.getElementById('weigh-reminder-dialog');
  const reminderDate = document.getElementById('weigh-reminder-date');
  const reminderError = document.getElementById('weigh-reminder-error');
  bindDialogBackdrop(reminderDialog);
  document.getElementById('sheet-adjust-weigh-in').onclick = () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut) return;
    reminderDate.value = suggestedWeighInDate(cut, computeCutMetrics(cut, cut.logs)) || todayIsoDate();
    reminderError.textContent = '';
    reminderDialog.showModal();
  };
  document.getElementById('sheet-adjust-fermentation').onclick = () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut || cut.zone !== 'fermentation') return;
    openStageTiming(cut, {
      start: getFermentationStart(cut),
      hours: computeFermentationInfo(cut).targetHours,
    });
  };
  document.getElementById('weigh-reminder-close').onclick = () => reminderDialog.close();
  async function saveWeighReminder(date) {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut) return;
    const buttons = [...reminderDialog.querySelectorAll('button')];
    buttons.forEach(button => { button.disabled = true; });
    try {
      await updateCut(cut.id, { next_weigh_in_date: date });
      reminderDialog.close();
      await refreshWorkspace();
    } catch (error) {
      reminderError.textContent = error.message || 'Could not save the weigh-in date.';
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }
  document.getElementById('weigh-reminder-form').onsubmit = event => {
    event.preventDefault();
    saveWeighReminder(reminderDate.value);
  };
  document.getElementById('weigh-reminder-reset').onclick = () => saveWeighReminder(null);
  const restDialog = document.getElementById('eq-rest-dialog');
  const restFields = document.getElementById('eq-rest-fields');
  const restStart = document.getElementById('eq-rest-start');
  const restReturn = document.getElementById('eq-rest-return');
  let restSelection;
  bindDialogBackdrop(restDialog);
  document.getElementById('eq-rest-close').onclick = () => restDialog.close();
  async function saveRest(remove) {
    const { cut, index } = restSelection;
    const rests = cut.eq_rests;
    const { value: started } = restStart;
    const { value: returned } = restReturn;
    if (!remove && (!started || !returned || started > returned || returned > todayIsoDate() ||
      rests.some((rest, other) => other !== index && started < (rest.returned || todayIsoDate()) && returned > rest.started))) {
      showToast('Choose ordered dates that do not overlap another EQ rest.');
      return;
    }
    if (remove) {
      restDialog.close();
      if (!await openConfirmModal({title: 'Delete EQ rest?', message: 'Remove both EQ markers from the chart and history?', confirmLabel: 'Delete EQ rest'})) return;
    }
    restFields.disabled = true;
    try {
      const updated = remove ? rests.filter((_, position) => position !== index)
        : rests.map((rest, position) => position === index ? { ...rest, started, returned, remaining_days: null } : rest)
          .sort((a, b) => a.started.localeCompare(b.started));
      await updateCut(cut.id, { eq_rests: updated }, { expectedUpdatedAt: cut.updated_at ?? null });
      if (restDialog.open) restDialog.close();
      await refreshWorkspace();
    } catch (error) {
      showToast(error.message || 'Could not save the EQ rest.');
    } finally {
      restFields.disabled = false;
    }
  }
  document.getElementById('eq-rest-form').onsubmit = event => {
    event.preventDefault();
    saveRest(false);
  };
  document.getElementById('eq-rest-delete').onclick = () => saveRest(true);
  const historyDateDialog = document.getElementById('history-date-dialog');
  const historyDateInput = document.getElementById('history-date-value');
  const historyDateFields = document.getElementById('history-date-fields');
  const historyDateDetails = document.getElementById('history-date-details');
  const historyDateEdit = document.getElementById('history-date-edit');
  const historyDateError = document.getElementById('history-date-error');
  const historyDateRevert = document.getElementById('history-date-revert');
  let dateSelection;
  bindDialogBackdrop(historyDateDialog);
  document.getElementById('history-date-close').onclick = () => historyDateDialog.close();
  function setHistoryDateEditing(editing) {
    historyDateFields.hidden = !editing;
    historyDateFields.classList.toggle('hidden', !editing);
    historyDateFields.disabled = !editing;
    historyDateDetails.hidden = editing;
    historyDateEdit.hidden = editing;
    const canRevert = Boolean(editing && dateSelection && dateSelection.stageIndex == null
      && canRevertCuringToFridgeEq(dateSelection.cut));
    if (historyDateRevert) historyDateRevert.hidden = !canRevert;
  }
  if (historyDateRevert) historyDateRevert.onclick = async () => {
    if (!dateSelection) return;
    const { cut } = dateSelection;
    historyDateRevert.disabled = true;
    historyDateError.textContent = '';
    const wasOpen = historyDateDialog.open;
    if (wasOpen) historyDateDialog.close();
    try {
      const confirmed = await openConfirmModal({
        title: 'Revert to EQ fridge?',
        message: 'This moves the cut back to the EQ fridge and removes its first hang entry. Only do this if the move was a mistake.',
        confirmLabel: 'Revert to EQ',
      });
      if (!confirmed) {
        if (wasOpen && !historyDateDialog.open) historyDateDialog.showModal();
        return;
      }
      await revertCuringCutToFridgeEq(cut, state.chambers);
      if (historyDateDialog.open) historyDateDialog.close();
      await refreshWorkspace();
      dismissInspectorSheet(false);
      showToast('Cut reverted to EQ fridge.');
    } catch (error) {
      if (wasOpen && !historyDateDialog.open) historyDateDialog.showModal();
      historyDateError.textContent = error.message || 'Could not revert this cut.';
    } finally {
      historyDateRevert.disabled = false;
    }
  };
  historyDateEdit.onclick = () => setHistoryDateEditing(true);
  document.getElementById('history-date-form').onsubmit = async event => {
    event.preventDefault();
    if (!dateSelection || historyDateFields.disabled) return;
    const { cut, stageIndex } = dateSelection;
    const date = historyDateInput.value;
    historyDateFields.disabled = true;
    historyDateError.textContent = '';
    try {
      await correctCutHistoryDate(cut, { date, stageIndex });
      if (historyDateDialog.open) historyDateDialog.close();
      await refreshWorkspace();
    } catch (error) {
      historyDateError.textContent = error.message || 'Could not save this date.';
    } finally {
      historyDateFields.disabled = false;
    }
  };
  function openHistoryDate(cut, item, readOnly) {
    if (historyDateDialog.open) return;
    const stageIndex = item.dataset.initialStageIndex;
    const stage = stageIndex === 'legacy-fermentation' ? {
      zone: 'fermentation', started_at: cut.last_fermentation_started_at,
    } : cut.initial_stages?.[stageIndex];
    const date = parseDateFlexible(stageIndex != null ? stage?.started_at : cut.chamber_start_date || cut.start_date);
    if (!date) return;
    dateSelection = { cut, stageIndex };
    const kind = stageIndex == null ? 'First hang' : stage?.zone === 'fermentation' ? 'Entered fermentation' : 'Entered EQ';
    document.getElementById('history-date-title').textContent = kind;
    historyDateInput.value = formatOffsetIsoDate(0, date);
    historyDateDetails.textContent = stageIndex == null
      ? `${date.toLocaleDateString()} · ${cut.start_weight_g} g` : date.toLocaleDateString();
    historyDateError.textContent = '';
    setHistoryDateEditing(!readOnly);
    historyDateDialog.showModal();
  }
  const historyAction = '[data-log-id], [data-rest-index], [data-initial-stage-index], [data-first-hang]';
  let press;
  let suppressTimelineClickUntil = 0;
  function showHistoryLog(target, readOnly) {
    const item = target.closest(historyAction);
    const id = item?.dataset.logId;
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (cut && item?.matches('[data-first-hang], [data-initial-stage-index]')) {
      openHistoryDate(cut, item, readOnly);
      return;
    }
    const index = Number(item?.dataset.restIndex);
    const rest = cut?.eq_rests?.[index];
    if (rest && !restDialog.open) {
      restSelection = { cut, index };
      restStart.value = rest.started;
      restReturn.value = rest.returned || rest.scheduled;
      document.getElementById('eq-rest-title').textContent = readOnly ? 'Mid-cure EQ' : 'Edit mid-cure EQ';
      const details = document.getElementById('eq-rest-details');
      details.textContent = 'Entered ' + parseIsoDateOnly(rest.started)?.toLocaleDateString()
        + ' · ' + (rest.returned ? 'Returned ' : 'Scheduled ') + parseIsoDateOnly(rest.returned || rest.scheduled)?.toLocaleDateString();
      details.hidden = !readOnly;
      restFields.hidden = readOnly;
      restFields.disabled = readOnly;
      const editBtn = document.getElementById('eq-rest-edit');
      editBtn.hidden = !readOnly;
      editBtn.onclick = () => {
        document.getElementById('eq-rest-title').textContent = 'Edit mid-cure EQ';
        details.hidden = true;
        restFields.hidden = false;
        restFields.disabled = false;
        editBtn.hidden = true;
      };
      restDialog.showModal();
      return;
    }
    const log = id && cut?.logs.find(item => item.id === id);
    if (log && !weighDialog.open) openWeighIn(cut, log, readOnly);
  }
  function cancelHistoryPress() {
    clearTimeout(press?.timer);
    press = null;
  }
  historyList.addEventListener('pointerdown', event => {
    const item = event.target.closest(historyAction);
    if (!item || event.button !== 0 || !event.isPrimary) return;
    cancelHistoryPress();
    const timer = setTimeout(() => {
      if (!item.isConnected) return;
      suppressTimelineClickUntil = Date.now() + 700;
      showHistoryLog(item, false);
    }, 500);
    press = { timer, id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  document.addEventListener('pointermove', event => {
    if (press?.id !== event.pointerId || Math.hypot(event.clientX - press.x, event.clientY - press.y) < 10) return;
    cancelHistoryPress();
  });
  for (const name of ['pointerup', 'pointercancel']) document.addEventListener(name, event => {
    if (press?.id === event.pointerId) cancelHistoryPress();
  });
  historyList.addEventListener('contextmenu', event => {
    if (!event.target.closest(historyAction)) return;
    event.preventDefault();
    if (event.button === 2) showHistoryLog(event.target, false);
  });
  historyList.addEventListener('keydown', event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      showHistoryLog(event.target, false);
    }
  });
  historyList.addEventListener('click', event => {
    if (Date.now() >= suppressTimelineClickUntil) showHistoryLog(event.target, true);
  });
  document.getElementById('sheet-cancel-weigh-in').addEventListener('click', () => weighDialog.close());
  logDelete.addEventListener('click', async () => {
    const log = editingLog;
    if (!log || isInitialWeightLog(log) || logSave.disabled) return;
    weighDialog.close();
    if (!await openConfirmModal({ title: 'Delete weigh-in?', message: 'Remove this entry from the cut history?', confirmLabel: 'Delete weigh-in' })) return;
    try {
      await deleteWeightLog(log.id, log.cut_id);
      await refreshWorkspace();
    } catch (error) {
      showToast(error.message || 'Could not delete the weigh-in.');
    }
  });
  document.getElementById('sheet-weight-form').addEventListener('submit', async event => {
    event.preventDefault();
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut || logSave.hidden || logSave.disabled) return;
    const entry = {
      weightG: document.getElementById('sheet-weight-input').valueAsNumber,
      loggedDate: document.getElementById('sheet-log-date').value || todayIsoDate(),
      note: document.getElementById('sheet-log-note').value.trim(),
    };
    const editingInitial = isInitialWeightLog(editingLog);
    logSave.disabled = true;
    try {
      if (editingLog) await updateWeightLog(editingLog.id, entry);
      else await addWeightLog(cut.id, entry);
      weighDialog.close();
      await refreshWorkspace();
      if (!editingInitial) {
        const updated = state.cuts.find(item => item.id === cut.id);
        if (updated) await maybePromptReadyCuts([updated], { source: 'curing', total: 1 });
      }
    } catch (error) {
      showToast(error.message || 'Could not save the weigh-in.');
    } finally {
      logSave.disabled = false;
    }
  });

  document.getElementById('btn-sheet-prep-hang').addEventListener('click', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (cut) openPrepHangModalForCut(cut, 'curing');
  });


  document.getElementById('btn-sheet-pull-complete').addEventListener('click', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut || cut.status === 'completed') return;
    completeCutWithConfirm(cut);
  });

  document.getElementById('btn-sheet-open-batch')?.addEventListener('click', () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut?.batch_id) return;
    const cutId = cut.id;
    viewStack.pop();
    pushView(() => {
      state.selectedCutId = cutId;
      gridHighlightSelected(cutId);
      openInspectorSheet();
    });
    if (history.state?.batchInspector) history.back();
    closeInspectorSheet(false);
    batchView.open(cut.batch_id, state.activeTab);
  });
  const phDialog = document.getElementById('fermentation-ph-dialog');
  const phForm = document.getElementById('fermentation-ph-form');
  const phInput = document.getElementById('fermentation-ph-value');
  const phError = document.getElementById('fermentation-ph-error');
  bindDialogBackdrop(phDialog);
  document.getElementById('btn-sheet-log-ph').onclick = () => {
    phForm.reset();
    phError.textContent = '';
    phDialog.showModal();
  };
  document.getElementById('fermentation-ph-close').onclick = () => phDialog.close();
  phForm.onsubmit = async event => {
    event.preventDefault();
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    const value = phInput.valueAsNumber;
    if (cut?.zone !== 'fermentation' || cut.status !== 'active' || !Number.isFinite(value) || value < 0 || value > 14) return;
    const save = phForm.querySelector('.btn-primary');
    save.disabled = true;
    try {
      await updateCut(cut.id, { fermentation_ph: [...(cut.fermentation_ph || []), { value, at: new Date().toISOString() }] },
        { expectedUpdatedAt: cut.updated_at ?? null });
      phDialog.close();
      await refreshWorkspace();
    } catch (error) {
      phError.textContent = error.message || 'Could not save pH.';
    } finally {
      save.disabled = false;
    }
  };
  document.getElementById('btn-sheet-edit-cut').addEventListener('click', () => {
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (cut) openEditModalForCut(cut);
  });

  document.getElementById('btn-sheet-delete-cut').addEventListener('click', async () => {
    const btn = document.getElementById('btn-sheet-delete-cut');
    const cut = state.cuts.find((c) => c.id === state.selectedCutId);
    if (!cut || btn?.disabled) return;
    const confirmed = await openConfirmModal({
      title: 'Delete Cut',
      message: `Delete "${cut.name}"? This cannot be undone.`,
      confirmLabel: 'Delete cut',
    });
    if (!confirmed) return;
    if (btn) btn.disabled = true;
    try {
      await deleteCut(cut.id);
      if (state.selectedCutId === cut.id) state.selectedCutId = '';
      closeInspectorSheet(false);
      await refreshWorkspace();
    } finally {
      if (btn) btn.disabled = false;
    }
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
    const zone = addField('new-cut-zone').value;
    const activeWeightId = zone === 'fridge' ? 'new-green-weight' : 'new-start-weight';
    for (const id of ['new-green-weight', 'new-start-weight']) {
      const input = addField(id);
      const label = addField(`${id}-label`);
      const span = label.querySelector('span');
      input.disabled = false;
      if (enabled) {
        span.textContent = 'Number of pieces';
        input.type = 'number';
        input.inputMode = 'numeric';
        input.min = '1';
        input.max = '30';
        input.step = '1';
        input.placeholder = 'e.g., 2';
      } else {
        span.textContent = id === 'new-green-weight' ? 'Meat Weight (g)' : 'Initial Hang Weight (g)';
        input.type = 'number';
        input.inputMode = 'decimal';
        input.min = id === 'new-green-weight' ? '0' : '0.1';
        input.step = '0.1';
        input.placeholder = id === 'new-green-weight' ? 'e.g., 1020' : 'e.g., 880';
      }
      label.classList.remove('hidden');
    }
    const countLabel = batchFields.querySelector('label.field-label');
    if (countLabel) countLabel.classList.toggle('hidden', enabled);
    if (enabled) {
      const activeInput = addField(activeWeightId);
      if (activeInput.value) batchCount.value = activeInput.value;
      if (!batchCount.validity.valid) return;
    }
    const count = enabled ? (Number(addField(activeWeightId).value) || batchCount.valueAsNumber) : 0;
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
    const createCutSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>';
    saveCut.innerHTML = count > 1 ? `${createCutSvg}Create ${count} cuts` : `${createCutSvg}Create cut`;
    recipeTools.refreshDraft();
  }

  batchMode.addEventListener('change', syncBatchFields);
  batchCount.addEventListener('input', syncBatchFields);
  for (const id of ['new-green-weight', 'new-start-weight']) {
    addField(id).addEventListener('input', () => { if (batchMode.checked) syncBatchFields(); });
  }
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
      eqOnly: zone === 'fridge' && addField('new-eq-only').checked,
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
      if (recipe.fermentation_hours > 0) addField('new-ferment-hours').value = recipe.fermentation_hours;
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
          eqOnly: zone === 'fridge' && addField('new-eq-only').checked,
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
          name: weights.length > 1 ? input.name : undefined,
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
        ? await createCutBatch(pendingBatch.pieces, pendingBatch.chambers, pendingBatch.userId, pendingBatch.name)
        : await createCut({ ...input, recipeSnapshot: recipeTools.makeSnapshot() }, state.chambers);
      pendingBatch = null;
      closeAddCutModal(false);
      state.activeTab = zone;
      state.selectedCutId = created.id;
      await refreshWorkspace();
      window.onboarding?.lessonEvent?.('cutCreated');
    } catch (err) {
      const msg = err?.message || err?.error_description || String(err) || 'Could not create cut.';
      console.error("[add-cut-form submit error]", err);
      if (pendingBatch) {
        saveStatus.hidden = false;
        saveStatus.textContent = `${msg} Tap Retry batch to finish saving these same pieces.`;
        saveCut.textContent = 'Retry batch';
      } else {
        showToast(msg);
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
  const prepHangModal = document.getElementById('prep-hang-modal');
  prepHangModal.addEventListener('click', (event) => {
    if (event.target === prepHangModal) prepHangModal.classList.add('hidden');
  });
  let prepHangTouchStartY = null;
  prepHangModal.addEventListener('touchstart', (event) => {
    prepHangTouchStartY = event.changedTouches?.[0]?.clientY ?? null;
  }, { passive: true });
  prepHangModal.addEventListener('touchend', (event) => {
    const endY = event.changedTouches?.[0]?.clientY;
    if (prepHangTouchStartY != null && endY != null && endY - prepHangTouchStartY > 80) {
      prepHangModal.classList.add('hidden');
    }
    prepHangTouchStartY = null;
  }, { passive: true });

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
    syncPullSubmitLabel();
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
    if (mode === 'eq_post_cure' && !canEnterPostCureEq(cut)) {
      showToast('Post-cure EQ is available after reaching the minimum target weight loss.');
      return;
    }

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

      const previousCut = { ...cut };
      cut.stage = 'fridge';
      cut.zone = 'fridge';
      cut.status = 'active';
      cut.cure_method = 'eq_vacuum';
      cut.sheet_status = normalizeFridgeStatus(mode === 'eq_post_cure' ? 'Post-Cure EQ' : 'Mid-Cure EQ');
      cut.ready_date = readyDate;
      state.activeTab = 'fridge';
      state.selectedCutId = cut.id;
      renderAll();

      await pullCutToFridge(previousCut, { mode, days, readyDate, notes }, state.chambers);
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
  const editCutModal = document.getElementById('edit-cut-modal');
  const editCutCard = editCutModal.querySelector('.modal-card');
  editCutModal.addEventListener('click', (event) => {
    if (event.target === editCutModal) editCutModal.classList.add('hidden');
  });
  let editCutTouchStartY = null;
  let editCutDragging = false;
  editCutModal.addEventListener('touchstart', (event) => {
    editCutTouchStartY = null;
    editCutDragging = false;
    if (event.touches.length !== 1) return;
    if (editCutCard && editCutCard.scrollTop > 2) return;
    if (event.target.closest('input, textarea, select')) return;
    editCutTouchStartY = event.touches[0].clientY;
  }, { passive: true });
  editCutModal.addEventListener('touchmove', (event) => {
    if (editCutTouchStartY == null) return;
    if (editCutCard && editCutCard.scrollTop > 2) {
      editCutTouchStartY = null;
      editCutDragging = false;
      return;
    }
    const t = event.touches?.[0];
    if (t && t.clientY - editCutTouchStartY > 10) editCutDragging = true;
  }, { passive: true });
  const finishEditCutSwipe = (event) => {
    const endY = event.changedTouches?.[0]?.clientY;
    if (event.type === 'touchend' && editCutDragging && editCutTouchStartY != null && endY != null && endY - editCutTouchStartY > 100 && !(editCutCard && editCutCard.scrollTop > 2)) {
      editCutModal.classList.add('hidden');
    }
    editCutTouchStartY = null;
    editCutDragging = false;
  };
  editCutModal.addEventListener('touchend', finishEditCutSwipe, { passive: true });
  editCutModal.addEventListener('touchcancel', finishEditCutSwipe, { passive: true });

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
        const status = normalizeFridgeStatus(cut.sheet_status);
        if (status === 'Fridge Curing') {
          patch.eq_only = document.getElementById('edit-eq-only').checked;
          const rawGw = document.getElementById('edit-cut-green-weight').value;
          const gw = rawGw === '' ? 0 : Number(rawGw);
          if (!Number.isFinite(gw) || gw < 0) throw new Error('Weight must be 0g or greater.');
          patch.green_weight_g = gw;
          patch.current_weight_g = gw;
        }
        patch.ready_date = document.getElementById('edit-cut-ready-date').value || cut.ready_date;
        if (patch.start_date && patch.ready_date && patch.ready_date < patch.start_date) {
          throw new Error('The due date must be on or after the EQ entry date.');
        }
        const eqMode = document.getElementById('edit-post-cure-mode').value;
        if (status === 'Post-Cure EQ' && cut.status === 'active' && eqMode === 'mid') {
          patch.sheet_status = 'Mid-Cure EQ';
          patch.eq_rests = [...(cut.eq_rests ?? []).filter(rest => rest.returned), {
            started: patch.start_date,
            scheduled: patch.ready_date,
            weight: Number(cut.post_cure_eq?.weight_g) || getLatestCutWeight(cut, cut.logs),
            from_zone: 'curing',
            remaining_days: null,
          }];
        }
        if (status === 'Mid-Cure EQ' && cut.status === 'active' && eqMode === 'post') {
          patch.sheet_status = 'Post-Cure EQ';
          patch.eq_rests = (cut.eq_rests ?? []).filter(rest => rest.returned);
        }
        if (status === 'Mid-Cure EQ' || patch.sheet_status === 'Mid-Cure EQ') {
          const previousReturn = cut.eq_rests?.filter(rest => rest.returned).at(-1)?.returned;
          const earliest = [cut.chamber_start_date, previousReturn].filter(Boolean).sort().at(-1);
          if (earliest && patch.start_date < earliest) {
            throw new Error('EQ entry cannot be before the first hang or previous EQ return.');
          }
          if (status === 'Mid-Cure EQ' && !patch.sheet_status && cut.eq_rests?.some(rest => !rest.returned)) {
            patch.eq_rests = getCutEqRests({ ...cut, ...patch });
          }
        }
      } else {
        if (cut.zone === 'fermentation' && cut.status === 'active') {
          const input = document.getElementById('edit-fermentation-start').value;
          if (input !== localDateTimeInput(getFermentationStart(cut))) {
            const start = parseDateFlexible(input);
            if (!start) throw new Error('Enter a valid fermentation start date and time.');
            patch.fermentation_started_at = start.toISOString();
            patch.last_fermentation_started_at = patch.fermentation_started_at;
            patch.start_date = formatOffsetIsoDate(0, start);
            patch.chamber_start_date = patch.start_date;
          }
        }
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
    let confirmTouchStartY = null;
    let confirmDragging = false;
    const confirmCard = confirmBackdrop.querySelector('.modal-card');
    confirmBackdrop.addEventListener('touchstart', (event) => {
      confirmTouchStartY = null;
      confirmDragging = false;
      if (event.touches.length !== 1) return;
      if (confirmCard && confirmCard.scrollTop > 2) return;
      confirmTouchStartY = event.touches[0].clientY;
    }, { passive: true });
    confirmBackdrop.addEventListener('touchmove', (event) => {
      if (confirmTouchStartY == null) return;
      if (confirmCard && confirmCard.scrollTop > 2) {
        confirmTouchStartY = null;
        confirmDragging = false;
        return;
      }
      const t = event.touches?.[0];
      if (t && t.clientY - confirmTouchStartY > 10) confirmDragging = true;
    }, { passive: true });
    const finishConfirmSwipe = (event) => {
      const endY = event.changedTouches?.[0]?.clientY;
      if (event.type === 'touchend' && confirmDragging && confirmTouchStartY != null && endY != null && endY - confirmTouchStartY > 100 && !(confirmCard && confirmCard.scrollTop > 2)) {
        closeConfirmModal(false);
      }
      confirmTouchStartY = null;
      confirmDragging = false;
    };
    confirmBackdrop.addEventListener('touchend', finishConfirmSwipe, { passive: true });
    confirmBackdrop.addEventListener('touchcancel', finishConfirmSwipe, { passive: true });
  }

  window.workshopWeighIn = (cutId) => {
    const cut = state.cuts.find((c) => c.id === cutId);
    if (cut) { state.selectedCutId = cutId; openWeighIn(cut); }
  };
  window.workshopPrepHang = (cutId, zone) => {
    const cut = state.cuts.find((c) => c.id === cutId);
    if (cut) { state.selectedCutId = cutId; openPrepHangModalForCut(cut, zone || 'curing'); }
  };
  window.workshopComplete = (cutId) => {
    const cut = state.cuts.find((c) => c.id === cutId);
    if (cut) completeCutWithConfirm(cut);
  };

  const openArchiveBtn = document.getElementById('btn-open-workshop-archive');
  if (openArchiveBtn && !openArchiveBtn.dataset.archiveBound) {
    openArchiveBtn.dataset.archiveBound = '1';
    openArchiveBtn.addEventListener('click', () => openWorkshopArchive());
    let archiveBtnStartY = null;
    openArchiveBtn.addEventListener('touchstart', (event) => {
      archiveBtnStartY = event.changedTouches?.[0]?.clientY ?? null;
    }, { passive: true });
    openArchiveBtn.addEventListener('touchend', (event) => {
      const endY = event.changedTouches?.[0]?.clientY;
      if (archiveBtnStartY != null && endY != null && archiveBtnStartY - endY > 24) openWorkshopArchive();
      archiveBtnStartY = null;
    }, { passive: true });
  }

  const archiveOverlay = document.getElementById('workshop-archive-overlay');
  const archiveClose = document.getElementById('btn-close-workshop-archive');
  if (archiveClose) archiveClose.addEventListener('click', closeWorkshopArchive);
  if (archiveOverlay && !archiveOverlay.dataset.swipeBound) {
    archiveOverlay.dataset.swipeBound = '1';
    const archivePanel = archiveOverlay.querySelector('.archive-panel');
    const archiveAtTop = () => !archivePanel || archivePanel.scrollTop <= 2;
    archiveOverlay.addEventListener('click', (event) => {
      if (event.target === archiveOverlay) closeWorkshopArchive();
    });
    let archiveStartY = null;
    let archiveDragging = false;
    archiveOverlay.addEventListener('touchstart', (event) => {
      archiveStartY = null;
      archiveDragging = false;
      if (!archiveOverlay.classList.contains('is-open') || event.touches.length !== 1) return;
      if (!archiveAtTop()) return;
      if (event.target.closest('input, textarea, select')) return;
      archiveStartY = event.touches[0].clientY;
    }, { passive: true });
    archiveOverlay.addEventListener('touchmove', (event) => {
      if (archiveStartY == null) return;
      if (!archiveAtTop()) {
        archiveStartY = null;
        archiveDragging = false;
        return;
      }
      const t = event.touches?.[0];
      if (t && t.clientY - archiveStartY > 10) archiveDragging = true;
    }, { passive: true });
    const finishArchiveSwipe = (event) => {
      const endY = event.changedTouches?.[0]?.clientY;
      if (event.type === 'touchend' && archiveDragging && archiveStartY != null && endY != null && endY - archiveStartY > 100 && archiveAtTop()) {
        closeWorkshopArchive();
      }
      archiveStartY = null;
      archiveDragging = false;
    };
    archiveOverlay.addEventListener('touchend', finishArchiveSwipe, { passive: true });
    archiveOverlay.addEventListener('touchcancel', finishArchiveSwipe, { passive: true });
  }

  bindGlobalDrag();
  bindChamberHorizontalSwipe();
  bindSheetSwipeToClose();
  bindBatchSwipeToClose();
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
  import('./core/pushNotifications.js?v=push-fix-4').then(m => m.registerPushToken(session?.user?.id || null)).catch(() => {});
  const authScreen = document.getElementById('auth-screen');
  const appShell = document.getElementById('app-shell');

  if (!session) {
    try {
      const capacitor = window.Capacitor;
      if (capacitor?.getPlatform?.() === 'android' && capacitor.isPluginAvailable?.('LocalNotifications')) {
        const plugin = capacitor.Plugins.LocalNotifications;
        const { notifications } = await plugin.getPending();
        if (notifications?.length) await plugin.cancel({ notifications: notifications.map(n => ({ id: n.id })) });
      }
    } catch (_) { /* best effort */ }
    recipeTools?.signOut();
    document.getElementById('workspace-export-status').textContent = '';
    document.getElementById('account-menu').close();
    document.getElementById('voice-assistant').close();
    closeWorkshopArchive(true);
    closeInspectorSheet(false);
    const batchDialog = document.getElementById('batch-dialog');
    if (batchDialog?.open) batchDialog.close();
    authScreen.classList.remove('hidden');
    appShell.classList.add('hidden');
    return;
  }

  if (sameUser && !appShell.classList.contains('hidden')) return;
  authScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  try {
    await refreshWorkspace();
  } catch (err) {
    showToast(`Load error: ${err.message}`);
  }
  chamberSettings?.openPairingLink();
  if (session) {
    setTimeout(() => { onboarding?.startTour(); }, 400);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  bindUIEvents();
  onboarding = createOnboarding({ state, createCut, deleteCut, showToast, renderCutsGrid });
  window.onboarding = onboarding;
  const [, session] = await Promise.all([
    playWelcome(),
    getSession().catch(error => {
      setAuthError(error.message || 'Could not check your session. Please sign in.');
      return null;
    }),
  ]);
  await syncAuthScreen(session);
  window.setInterval(() => {
    const grid = document.getElementById('cuts-grid');
    if (document.hidden || document.getElementById('app-shell').classList.contains('hidden') ||
      !['workshop', 'fridge', 'fermentation'].includes(state.activeTab) ||
      state.drag || state.holdState || grid.contains(document.activeElement)) return;
    renderCutsGrid();
  }, 60000);
  onAuthStateChange((nextSession) => {
    if (!state.authInProgress) syncAuthScreen(nextSession);
  });
});
