import { todayIsoDate, formatOffsetIsoDate } from './curingMath.js';

const NS = 'charcuterie:onboarding:';

function lsGet(key) {
  try { return localStorage.getItem(NS + key); } catch (e) { return null; }
}
function lsSet(key, value) {
  try { localStorage.setItem(NS + key, value); } catch (e) {}
}

function isMobile() {
  return window.innerWidth < 768;
}
function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createOnboarding(ctx) {
  const { state, createCut, deleteCut, showToast, renderCutsGrid } = ctx;

  let active = false;
  let steps = [];
  let index = 0;
  let seededCutId = null;
  let overlay = null;
  let popover = null;
  let highlighted = null;
  let keyHandler = null;

  function isSeen(key) {
    return lsGet(key) === '1';
  }
  function markSeen(key) {
    lsSet(key, '1');
  }

  async function seedDemoCut() {
    if (state.cuts && state.cuts.length) return null;
    if (isSeen('tour:seeded')) return null;
    try {
      const cut = await createCut({
        name: 'Sample \u00b7 Demo cut',
        zone: 'fridge',
        cutType: 'coppa',
        startDate: formatOffsetIsoDate(-7),
        greenWeightG: 800,
        cureMethod: 'eq_vacuum',
        readyDate: todayIsoDate(),
        targetMinPct: 30,
        targetMaxPct: 35,
        notes: 'Tour sample',
      }, state.chambers || []);
      if (!state.cuts) state.cuts = [];
      state.cuts.push(cut);
      seededCutId = cut.id;
      lsSet('tour:sampleCutId', cut.id);
      markSeen('tour:seeded');
      if (typeof renderCutsGrid === 'function') renderCutsGrid();
      return cut;
    } catch (e) {
      return null;
    }
  }

  function findWorkshop() {
    return document.querySelector('.workshop-view') || document.getElementById('cuts-grid');
  }
  function findCard() {
    return document.querySelector('.workshop-featured[data-cut-id]') || document.querySelector('[data-cut-id]') || document.querySelector('.cut-card') || document.querySelector('.workshop-featured');
  }
  function findNav() {
    return document.querySelector('.bottom-nav');
  }

  function buildSteps() {
    const list = [];
    if (findWorkshop()) {
      list.push({
        key: 'workshop',
        title: 'Your Workshop',
        text: 'This is your Workshop. It shows cuts that need attention today.',
        resolve: findWorkshop,
      });
    }
    if (findCard()) {
      list.push({
        key: 'opencut',
        title: 'Open a cut',
        text: 'Tap a card to open a cut and see its details.',
        resolve: findCard,
      });
    }
    if (findNav()) {
      list.push({
        key: 'tabs',
        title: 'Chambers',
        text: 'Use the bottom tabs to switch between chambers.',
        resolve: findNav,
      });
    }
    return list;
  }

  function clearHighlight() {
    if (highlighted) {
      highlighted.classList.remove('tour-highlight');
      highlighted.style.zIndex = '';
      highlighted = null;
    }
  }

  function highlight(el) {
    clearHighlight();
    if (!el) return;
    highlighted = el;
    el.classList.add('tour-highlight');
    el.style.zIndex = '10002';
  }

  function positionPopover(target) {
    if (!popover) return;
    if (isMobile()) {
      popover.style.left = '12px';
      popover.style.right = '12px';
      popover.style.top = 'auto';
      popover.style.width = 'auto';
      popover.style.maxWidth = 'none';
      const rect = target ? target.getBoundingClientRect() : null;
      if (rect && rect.top > window.innerHeight * 0.55) {
        popover.style.bottom = Math.round(window.innerHeight - rect.top + 12) + 'px';
      } else {
        popover.style.bottom = '12px';
      }
      return;
    }
    popover.style.maxWidth = '';
    const rect = target.getBoundingClientRect();
    const pw = Math.min(320, window.innerWidth - 24);
    popover.style.width = pw + 'px';
    let top = rect.bottom + 12;
    if (top + 220 > window.innerHeight) {
      top = Math.max(12, rect.top - 232);
    }
    let left = rect.left;
    if (left + pw > window.innerWidth - 12) left = window.innerWidth - pw - 12;
    if (left < 12) left = 12;
    popover.style.left = left + 'px';
    popover.style.top = top + 'px';
    popover.style.bottom = 'auto';
    popover.style.right = 'auto';
  }

  function renderDots() {
    const dots = popover.querySelector('.tour-dots');
    if (!dots) return;
    dots.innerHTML = steps.map((s, i) => {
      const cls = i === index ? 'tour-dot is-active' : 'tour-dot';
      return `<button type="button" class="${cls}" data-tour-dot="${i}" aria-label="Step ${i + 1} of ${steps.length}"></button>`;
    }).join('');
    dots.querySelectorAll('[data-tour-dot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-tour-dot'));
        if (!isNaN(i)) goTo(i);
      });
    });
  }

  function goTo(i) {
    if (i < 0) i = 0;
    if (i >= steps.length) i = steps.length - 1;
    index = i;
    const step = steps[index];
    const target = typeof step.resolve === 'function' ? step.resolve() : step.target;
    const titleEl = popover.querySelector('.tour-title');
    const textEl = popover.querySelector('.tour-text');
    const counter = popover.querySelector('.tour-counter');
    if (titleEl) titleEl.textContent = step.title;
    if (textEl) textEl.textContent = step.text;
    if (counter) counter.textContent = `Step ${index + 1} of ${steps.length}`;
    highlight(target);
    positionPopover(target);
    renderDots();
    const backBtn = popover.querySelector('[data-tour="back"]');
    const nextBtn = popover.querySelector('[data-tour="next"]');
    if (backBtn) backBtn.style.visibility = index === 0 ? 'hidden' : '';
    if (nextBtn) nextBtn.textContent = index === steps.length - 1 ? 'Done' : 'Next';
    // announce
    popover.setAttribute('aria-label', `${step.title}. Step ${index + 1} of ${steps.length}`);
  }

  function nextStep() {
    if (index < steps.length - 1) goTo(index + 1);
    else closeTour(true);
  }
  function prevStep() {
    if (index > 0) goTo(index - 1);
  }

  function closeTour(finished) {
    if (!active) return;
    active = false;
    clearHighlight();
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (popover && popover.parentNode) popover.parentNode.removeChild(popover);
    overlay = null;
    popover = null;
    if (keyHandler) {
      document.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
    markSeen('tour:seen');
    if (finished) {
      promptKeepSample().then(() => startLesson('createCut'));
    }
  }

  function promptKeepSample() {
    const id = seededCutId || lsGet('tour:sampleCutId');
    if (!id) return Promise.resolve();
    // only prompt if the cut still exists
    const exists = (state.cuts || []).some((c) => c.id === id);
    if (!exists) { lsSet('tour:sampleCutId', ''); return Promise.resolve(); }
    const finish = (remove) => {
      if (remove) {
        return deleteCut(id).then(() => {
          state.cuts = (state.cuts || []).filter((c) => c.id !== id);
          if (typeof renderCutsGrid === 'function') renderCutsGrid();
          showToast('Sample cut removed.');
        }).catch(() => {}).then(() => { lsSet('tour:sampleCutId', ''); seededCutId = null; });
      }
      lsSet('tour:sampleCutId', '');
      seededCutId = null;
      return Promise.resolve();
    };
    if (window.openConfirmModal) {
      return window.openConfirmModal({
        title: 'Sample cut',
        message: 'Keep the sample cut, or remove it?',
        confirmLabel: 'Remove cut',
        cancelLabel: 'Keep cut',
        danger: true,
      }).then((remove) => finish(Boolean(remove)));
    }
    return finish(!window.confirm('Keep the sample cut, or remove it?'));
  }

  function startTour() {
    if (isSeen('tour:seen')) return;
    if (active) return;
    seedDemoCut().then(() => {
      // rebuild steps after seeding
      steps = buildSteps();
      if (!steps.length) {
        markSeen('tour:seen');
        return;
      }
      // build UI
      overlay = document.createElement('div');
      overlay.className = 'tour-overlay';
      document.body.appendChild(overlay);

      popover = document.createElement('div');
      popover.className = 'tour-popover';
      popover.setAttribute('role', 'dialog');
      popover.setAttribute('aria-modal', 'true');
      popover.innerHTML = `
        <div class="tour-counter">Step 1 of ${steps.length}</div>
        <div class="tour-title"></div>
        <div class="tour-text"></div>
        <div class="tour-dots"></div>
        <div class="tour-actions">
          <button type="button" class="tour-btn tour-btn--ghost" data-tour="skip">Skip</button>
          <button type="button" class="tour-btn tour-btn--secondary" data-tour="back">Back</button>
          <button type="button" class="tour-btn tour-btn--primary" data-tour="next">Next</button>
        </div>
      `;
      document.body.appendChild(popover);

      // swipe
      let sx = 0, sy = 0, ss = 0;
      popover.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        sx = t.clientX; sy = t.clientY; ss = popover.scrollTop;
      }, { passive: true });
      popover.addEventListener('touchend', (e) => {
        const t = e.changedTouches[0];
        const dx = t.clientX - sx;
        const dy = t.clientY - sy;
        if (Math.abs(dx) > 50 && Math.abs(dy) < 40) {
          if (dx < 0) nextStep(); else prevStep();
        }
      }, { passive: true });

      popover.querySelector('[data-tour="skip"]').addEventListener('click', () => closeTour(false));
      popover.querySelector('[data-tour="back"]').addEventListener('click', prevStep);
      popover.querySelector('[data-tour="next"]').addEventListener('click', nextStep);

      keyHandler = (e) => {
        if (!active) return;
        if (e.key === 'Escape') { e.preventDefault(); closeTour(false); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); nextStep(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); prevStep(); }
      };
      document.addEventListener('keydown', keyHandler);

      active = true;
      index = 0;
      goTo(0);
    }).catch(() => {
      markSeen('tour:seen');
    });
  }

  function showTip(key, target, title, text) {
    if (isSeen('tip:' + key)) return;
    if (!target || !target.isConnected || target.closest('.hidden')) return;
    const tipId = 'tour-tip-' + key;
    if (document.getElementById(tipId)) return;
    const tip = document.createElement('div');
    tip.id = tipId;
    tip.className = 'tour-tip';
    tip.innerHTML = `
      <div class="tour-tip-title">${title}</div>
      <div class="tour-tip-text">${text}</div>
      <div class="tour-tip-actions">
        <button type="button" class="tour-btn tour-btn--ghost" data-tip="dismiss">Don't show again</button>
        <button type="button" class="tour-btn tour-btn--primary" data-tip="ok">Got it</button>
      </div>
    `;
    document.body.appendChild(tip);
    // position near target
    const rect = target.getBoundingClientRect();
    const th = tip.offsetHeight || 140;
    let top = rect.bottom + 8;
    if (rect.height === 0 || rect.height > window.innerHeight * 0.7) top = 140;
    else if (top + th > window.innerHeight) top = Math.max(8, rect.top - th - 8);
    let left = rect.left;
    const tw = Math.min(280, window.innerWidth - 24);
    tip.style.width = tw + 'px';
    if (left + tw > window.innerWidth - 12) left = window.innerWidth - tw - 12;
    if (left < 12) left = 12;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';

    function closeTip() {
      markSeen('tip:' + key);
      if (tip.parentNode) tip.parentNode.removeChild(tip);
    }
    tip.querySelector('[data-tip="ok"]').addEventListener('click', closeTip);
    tip.querySelector('[data-tip="dismiss"]').addEventListener('click', closeTip);
    // auto-close on outside click
    setTimeout(() => {
      const handler = (e) => {
        if (!tip.contains(e.target)) {
          closeTip();
          document.removeEventListener('click', handler);
        }
      };
      document.addEventListener('click', handler);
    }, 100);
  }

  // --- Lesson 1: Create your first cut (guided inside the real Add cut form) ---
  let lessonActive = false;
  let lessonKey = 'createCut';
  let lessonIndex = 0;
  let lessonPanel = null;
  let lessonSteps = [];
  let lessonHighlighted = null;
  let lessonHighlightZ = '';
  let lessonAdvanceTimer = null;
  let lessonKeyHandler = null;
  let lessonClickListener = null;
  let lessonDialogCloseListener = null;

  function clearLessonHighlight() {
    if (lessonHighlighted) {
      lessonHighlighted.classList.remove('lesson-highlight');
      lessonHighlighted.style.zIndex = lessonHighlightZ;
      lessonHighlighted = null;
    }
  }

  function highlightLesson(el) {
    clearLessonHighlight();
    if (!el) return;
    lessonHighlighted = el;
    lessonHighlightZ = el.style.zIndex;
    el.classList.add('lesson-highlight');
    el.style.zIndex = '10002';
  }

  function buildLessonSteps(key = 'createCut') {
    const byId = (id) => document.getElementById(id);
    const modalOpen = () => {
      const m = byId('add-cut-modal');
      return m && !m.classList.contains('hidden');
    };
    const fab = () => byId('btn-open-add-cut');
    const findCard = () => [...document.querySelectorAll('#cuts-grid [data-cut-id]:not([data-batch-id]), #cuts-grid [data-action="open"][data-cut-id]')]
      .find(card => card.getClientRects().length);

    if (key === 'createCut') {
      return [
        { key: 'fab', title: 'Create your first cut', text: 'Tap + to open the Add New Cut form.', resolve: () => fab(), advanceOn: 'addCutOpened', demo: () => fab()?.click() },
        { key: 'recipe', title: 'Start from a recipe', text: 'Tap Start from recipe. A recipe sets the salt, spices, and curing time. It fills the form for you.', resolve: () => (modalOpen() ? byId('new-cut-recipe') : null), advanceOn: 'recipeBrowse', demo: () => byId('new-cut-recipe')?.click() },
        { key: 'pick', title: 'Pick a recipe', text: 'Choose a cut, then a recipe. Open it to see the ingredients and the method.', resolve: () => (byId('recipes-dialog')?.open ? byId('recipe-list') : null), advanceOn: 'recipeDetail' },
        { key: 'use', title: 'Use the recipe', text: 'Check the ingredients and the method. The amounts scale to your meat weight. Tap Use in Add cut.', resolve: () => (byId('recipe-detail')?.open ? byId('recipe-detail-apply') : null), advanceOn: 'recipeApplied', demo: () => byId('recipe-detail-apply')?.click() },
        { key: 'preview', title: 'Your ingredients', text: 'The recipe fills the name, the settings, and the ingredients for your weight.', resolve: () => { const p = byId('new-recipe-preview'); return modalOpen() && p && !p.hidden ? p : null; } },
        { key: 'name', title: 'Cut name', text: 'Keep the recipe name, or type your own.', resolve: () => (modalOpen() ? byId('new-cut-name') : null) },
        { key: 'chamber', title: 'Starting chamber', text: 'Choose where the cut starts. Shape sets the drawing. Method sets the salt cure.', resolve: () => (modalOpen() ? byId('new-cut-zone-trigger') : null) },
        { key: 'details', title: 'Weight and dates', text: 'Add the weight and the dates. The app uses them for the weight loss and the forecast.', resolve: () => { if (!modalOpen()) return null; const zone = byId('new-cut-zone')?.value; return zone === 'fridge' ? byId('new-fridge-fields') : byId('new-chamber-fields'); } },
        { key: 'create', title: 'Create the cut', text: 'Tap Create cut to save it to your workspace.', resolve: () => (modalOpen() ? byId('btn-create-cut') : null), advanceOn: 'cutCreated', demo: () => byId('btn-create-cut')?.click() },
        { key: 'done', title: 'Lesson complete', completion: true, text: 'Replay this lesson anytime from Account → How To.' },
      ];
    }

    if (key === 'batchMode') {
      return [
        { key: 'fab', title: 'Batch mode', text: 'Tap + to open the Add New Cut form.', resolve: () => fab(), advanceOn: 'addCutOpened', demo: () => fab()?.click() },
        { key: 'batch', title: 'Turn on Batch mode', text: 'Turn on Batch mode to make several pieces at once.', resolve: () => (modalOpen() ? byId('new-cut-batch') : null), demo: () => { const c = byId('new-cut-batch'); if (c && !c.checked) c.click(); } },
        { key: 'weights', title: 'Piece weights', text: 'Set the number of pieces and their weights.', resolve: () => (modalOpen() ? (byId('new-batch-fields') || byId('new-batch-weights')) : null) },
        { key: 'create', title: 'Create the batch', text: 'Tap Create cut to save the batch.', resolve: () => (modalOpen() ? byId('btn-create-cut') : null), advanceOn: 'cutCreated', demo: () => byId('btn-create-cut')?.click() },
        { key: 'done', title: 'Lesson complete', completion: true, text: 'Batch mode done. Replay anytime from Account.' },
      ];
    }

    if (key === 'calculators') {
      return [
        { key: 'fab', title: 'Calculators', text: 'Tap + to open the Add New Cut form.', resolve: () => fab(), advanceOn: 'addCutOpened', demo: () => fab()?.click() },
        { key: 'tools', title: 'Open Calculators', text: 'Tap Calculators for salt %, casing, and more.', resolve: () => (modalOpen() ? byId('new-cut-tools') : null), demo: () => byId('new-cut-tools')?.click() },
        { key: 'choose', title: 'Choose a calculator', text: 'Choose the calculator you need. Enter your values and tap Calculate to see the result.', resolve: () => byId('tools-menu') },
        { key: 'done', title: 'Lesson complete', completion: true, text: 'Calculators done. Replay anytime from Account.' },
      ];
    }

    if (key === 'moveCut') {
      return [
        { key: 'card', title: 'Move a cut', text: 'Open a chamber with a cut. Press and hold the cut card until it wiggles.', resolve: () => document.querySelector('#cuts-grid .cut-card[data-cut-id]'), advanceOn: 'cutDragArmed' },
        { key: 'edge', title: 'Switch chambers', text: 'Keep holding. Drag to either highlighted edge until your chamber appears. Drag back inside the chamber and release.', resolve: () => byId('btn-sheet-move-chamber') },
        { key: 'done', title: 'Lesson complete', completion: true, text: 'Move a cut done. Replay anytime from Account.' },
      ];
    }

    if (key === 'completeCut') {
      return [
        { key: 'card', title: 'Complete a cut', text: 'Tap a cut card to open it.', resolve: () => findCard() },
        { key: 'complete', title: 'Complete the cut', text: 'Tap Complete cut when the cut is ready.', resolve: () => byId('btn-sheet-pull-complete') },
        { key: 'done', title: 'Lesson complete', completion: true, text: 'Complete a cut done. Replay anytime from Account.' },
      ];
    }

    if (key === 'weighIn') {
      return [
        { key: 'card', title: 'Log a weigh-in', text: 'Tap a cut card to open it.', resolve: () => findCard() },
        { key: 'weigh', title: 'Log weight', text: 'Open a curing cut and tap the weigh-in button.', resolve: () => byId('sheet-next-weigh-in') },
        { key: 'weight', title: 'Enter the weight', text: 'Enter the weight in grams, check the date, then save when ready.', resolve: () => byId('sheet-weight-input') },
        { key: 'done', title: 'Lesson complete', completion: true, text: 'Log a weigh-in done. Replay anytime from Account.' },
      ];
    }

    // fallback
    return buildLessonSteps('createCut');
  }

  function raiseLessonPanel() {
    if (!lessonPanel) return;
    try {
      if (lessonPanel.matches(':popover-open')) lessonPanel.hidePopover();
      if (typeof lessonPanel.showPopover === 'function') lessonPanel.showPopover();
    } catch (e) {}
  }

  function positionLessonPanel(target) {
    if (!lessonPanel) return;
    const margin = 12;
    const pw = Math.min(360, window.innerWidth - margin * 2);
    lessonPanel.style.width = pw + 'px';
    const ph = lessonPanel.offsetHeight || 150;
    let left = (window.innerWidth - pw) / 2;
    let top = window.innerHeight - ph - margin;
    const rect = target ? target.getBoundingClientRect() : null;
    if (rect && rect.height > 0) {
      left = rect.left + rect.width / 2 - pw / 2;
      if (rect.top + rect.height / 2 > window.innerHeight / 2) top = rect.top - ph - margin;
      else top = rect.bottom + margin;
    }
    left = Math.max(margin, Math.min(left, window.innerWidth - pw - margin));
    top = Math.max(margin, Math.min(top, window.innerHeight - ph - margin));
    lessonPanel.style.left = Math.round(left) + 'px';
    lessonPanel.style.top = Math.round(top) + 'px';
    lessonPanel.style.right = 'auto';
    lessonPanel.style.bottom = 'auto';
  }

  function showLessonStep(i) {
    if (!lessonActive || !lessonPanel) return false;
    clearTimeout(lessonAdvanceTimer);
    lessonAdvanceTimer = null;
    const last = lessonSteps.length - 1;
    lessonIndex = Math.max(0, Math.min(i, last));
    const step = lessonSteps[lessonIndex];
    document.body.classList.toggle('show-lesson-drag-guides', lessonKey === 'moveCut' && step.key === 'edge');
    const candidate = step.resolve?.();
    const target = candidate?.getClientRects().length ? candidate : null;
    lessonPanel.querySelector('.tour-counter').textContent = step.completion ? 'Lesson complete' : `Step ${lessonIndex + 1} of ${last}`;
    lessonPanel.querySelector('.tour-title').textContent = step.title;
    lessonPanel.querySelector('.tour-text').textContent = step.text;
    const nextBtn = lessonPanel.querySelector('[data-lesson="next"]');
    if (nextBtn) {
      nextBtn.style.display = target && step.advanceOn && !step.demo ? 'none' : '';
      nextBtn.textContent = step.completion ? 'Done' : target && step.advanceOn === 'cutCreated' ? 'Create' : 'Next';
    }
    highlightLesson(target);
    if (target && target.closest('dialog, #add-cut-modal')) {
      try { target.scrollIntoView({ block: 'center' }); } catch (e) {}
    }
    // A modal dialog makes everything outside it inert. Put the lesson panel inside the open dialog
    // so its buttons still receive taps.
    const hostDialog = target?.closest('dialog[open]') || document.activeElement?.closest('dialog[open]');
    const host = hostDialog || document.body;
    if (lessonPanel.parentNode !== host) host.appendChild(lessonPanel);
    raiseLessonPanel();
    positionLessonPanel(target);
    const panel = lessonPanel;
    requestAnimationFrame(() => {
      if (panel === lessonPanel && i === lessonIndex) positionLessonPanel(target?.isConnected ? target : null);
    });
    lessonPanel.setAttribute('aria-label', step.completion ? 'Lesson complete' : `${step.title}. Step ${lessonIndex + 1} of ${last}`);
    return true;
  }

  function scheduleLessonAdvance(delay) {
    if (lessonAdvanceTimer !== null) return;
    const index = lessonIndex;
    const panel = lessonPanel;
    lessonAdvanceTimer = setTimeout(() => {
      lessonAdvanceTimer = null;
      if (lessonPanel === panel && lessonIndex === index) showLessonStep(index + 1);
    }, delay);
  }

  function finishLesson(completed = false) {
    if (!lessonActive) return;
    lessonActive = false;
    document.body.classList.remove('show-lesson-drag-guides');
    clearTimeout(lessonAdvanceTimer);
    lessonAdvanceTimer = null;
    clearLessonHighlight();
    if (lessonKeyHandler) {
      document.removeEventListener('keydown', lessonKeyHandler);
      lessonKeyHandler = null;
    }
    if (lessonClickListener) {
      document.removeEventListener('click', lessonClickListener, true);
      lessonClickListener = null;
    }
    document.removeEventListener('close', lessonDialogCloseListener, true);
    lessonDialogCloseListener = null;
    if (lessonPanel) {
      try { if (lessonPanel.matches(':popover-open')) lessonPanel.hidePopover(); } catch (e) {}
      if (lessonPanel.parentNode) lessonPanel.parentNode.removeChild(lessonPanel);
    }
    lessonPanel = null;
    lessonSteps = [];
    if (completed) {
      const sk = lessonKey === 'createCut' ? 'lesson1:seen' : 'lesson:' + lessonKey + ':seen';
      markSeen(sk);
    }
  }

  function startLesson(key = 'createCut', replay = false) {
    if (lessonActive) return;
    const seenKey = key === 'createCut' ? 'lesson1:seen' : 'lesson:' + key + ':seen';
    if (!replay && isSeen(seenKey)) return;
    if (!document.getElementById('btn-open-add-cut')) return;
    if (active) closeTour(false);
    lessonKey = key;
    lessonSteps = buildLessonSteps(key);
    lessonPanel = document.createElement('div');
    lessonPanel.className = 'tour-popover lesson-panel';
    lessonPanel.setAttribute('popover', 'manual');
    lessonPanel.setAttribute('role', 'dialog');
    lessonPanel.setAttribute('aria-label', 'Create a cut lesson');
    lessonPanel.innerHTML = `
      <header class="lesson-heading">
        <div class="tour-counter"></div>
        <h2 class="tour-title"></h2>
        <button type="button" class="icon-btn-muted" data-lesson="skip" aria-label="Close lesson">✕</button>
      </header>
      <div class="tour-text"></div>
      <div class="tour-actions">
        <button type="button" class="tour-btn tour-btn--primary" data-lesson="next">Next</button>
      </div>
    `;
    document.body.appendChild(lessonPanel);
    lessonPanel.querySelector('[data-lesson="skip"]').addEventListener('click', () => finishLesson(false));
    lessonPanel.querySelector('[data-lesson="next"]').addEventListener('click', () => {
      if (!lessonActive) return;
      const nb = lessonPanel.querySelector('[data-lesson="next"]'); if (nb) { nb.disabled = true; setTimeout(() => { if (nb) nb.disabled = false; }, 450); }
      const step = lessonSteps[lessonIndex];
      if (!step) return;
      if (step.completion) { finishLesson(true); return; }
      if (step.demo && lessonHighlighted) {
        step.demo();
        if (!step.advanceOn) scheduleLessonAdvance(350);
      } else {
        showLessonStep(lessonIndex + 1);
      }
    });
    lessonKeyHandler = (e) => {
      if (!lessonActive || e.key !== 'Escape') return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      finishLesson(false);
    };
    document.addEventListener('keydown', lessonKeyHandler);
    lessonClickListener = (e) => {
      if (!lessonActive || !lessonHighlighted) return;
      const step = lessonSteps[lessonIndex];
      if (!['card', 'weigh', 'tools'].includes(step?.key) || step.advanceOn) return;
      if (lessonPanel && lessonPanel.contains(e.target)) return;
      if (lessonHighlighted === e.target || lessonHighlighted.contains(e.target)) {
        scheduleLessonAdvance(250);
      }
    };
    document.addEventListener('click', lessonClickListener, true);
    lessonDialogCloseListener = ({ target }) => {
      if (target !== lessonPanel?.parentNode) return;
      const step = lessonSteps[lessonIndex]?.key;
      if (step === 'weight') showLessonStep(lessonIndex - 1);
      else if (step === 'choose' && !document.getElementById('recipe-calculator')?.open) showLessonStep(lessonIndex - 1);
      else showLessonStep(lessonIndex);
    };
    document.addEventListener('close', lessonDialogCloseListener, true);
    lessonActive = true;
    lessonIndex = 0;
    if (!showLessonStep(0)) finishLesson(false);
  }

  function lessonEvent(name) {
    if (!lessonActive || !lessonPanel) return;
    const step = lessonSteps[lessonIndex];
    if (!step) return;
    if (lessonKey === 'moveCut' && step.key === 'card' && name === 'chamberChanged') {
      showLessonStep(lessonIndex);
      return;
    }
    if (step.advanceOn === name) {
      showLessonStep(lessonIndex + 1);
      return;
    }
    if (name === 'recipeClosed' || name === 'recipeDetailClosed') {
      const panel = lessonPanel;
      const index = lessonIndex;
      setTimeout(() => {
        if (lessonPanel !== panel || lessonIndex !== index || lessonAdvanceTimer !== null) return;
        const cur = lessonSteps[lessonIndex];
        if (!cur) return;
        if (cur.key === 'pick' || cur.key === 'use') {
          if (document.getElementById('recipe-detail')?.open) return;
          const previous = document.getElementById('recipes-dialog')?.open ? 'pick' : 'recipe';
          showLessonStep(lessonSteps.findIndex(s => s.key === previous));
        } else {
          raiseLessonPanel();
        }
      }, 160);
      return;
    }
    if (name === 'addCutClosed') {
      const panel = lessonPanel;
      setTimeout(() => {
        if (lessonPanel !== panel || lessonAdvanceTimer !== null) return;
        const cur = lessonSteps[lessonIndex];
        if (!cur || cur.completion) return;
        const m = document.getElementById('add-cut-modal');
        if (m && m.classList.contains('hidden')) finishLesson(false);
      }, 280);
    }
  }

  // expose for external callers
  window.startOnboardingTour = startTour;
  window.showTourTip = showTip;

  return { startTour, showTip, startLesson: (key = 'createCut', replay = true) => startLesson(key, replay), lessonEvent, isSeen, markSeen };
}
