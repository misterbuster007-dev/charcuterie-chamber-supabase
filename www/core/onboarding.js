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
      promptKeepSample();
    }
  }

  function promptKeepSample() {
    const id = seededCutId || lsGet('tour:sampleCutId');
    if (!id) return;
    // only prompt if the cut still exists
    const exists = (state.cuts || []).some((c) => c.id === id);
    if (!exists) { lsSet('tour:sampleCutId', ''); return; }
    const finish = (remove) => {
      if (remove) {
        deleteCut(id).then(() => {
          state.cuts = (state.cuts || []).filter((c) => c.id !== id);
          if (typeof renderCutsGrid === 'function') renderCutsGrid();
          showToast('Sample cut removed.');
        }).catch(() => {});
      }
      lsSet('tour:sampleCutId', '');
      seededCutId = null;
    };
    if (window.openConfirmModal) {
      window.openConfirmModal({
        title: 'Sample cut',
        message: 'Keep the sample cut, or remove it?',
        confirmLabel: 'Remove cut',
        cancelLabel: 'Keep cut',
        danger: true,
      }).then((remove) => finish(Boolean(remove)));
    } else {
      finish(!window.confirm('Keep the sample cut, or remove it?'));
    }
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

  // expose for external callers
  window.startOnboardingTour = startTour;
  window.showTourTip = showTip;

  return { startTour, showTip, isSeen, markSeen };
}
