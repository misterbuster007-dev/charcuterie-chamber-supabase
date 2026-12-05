const steps = [
  {
    target: '#btn-open-add-cut',
    title: 'Add a cut',
    detail: 'Start with a name, a preset, or a recipe. Turn on Batch mode to enter several piece weights at once.',
  },
  {
    target: '.bottom-nav',
    title: 'Switch chambers',
    detail: 'Tap a chamber below or swipe sideways across the workspace. Finished cuts live in Completed Cuts.',
  },
  {
    target: '#chamber-summary-strip',
    title: 'Check what’s due',
    detail: 'The summary shows timing and progress for the current chamber. Tap a column heading to sort it.',
  },
  {
    target: '#btn-voice',
    title: 'Talk to the app',
    detail: 'Try “Create Milano Salami at 850 grams” or ask what’s due. The assistant confirms before saving.',
  },
  {
    target: '#btn-account',
    title: 'Find your settings',
    detail: 'Open Account for appearance, chamber settings, reminders, and this tour.',
  },
];

export function bindQuickTour() {
  const dialog = document.getElementById('quick-tour');
  const spotlight = document.getElementById('quick-tour-spotlight');
  const panel = document.getElementById('quick-tour-panel');
  const title = document.getElementById('quick-tour-title');
  const detail = document.getElementById('quick-tour-detail');
  const count = document.getElementById('quick-tour-count');
  const previous = document.getElementById('quick-tour-back');
  const next = document.getElementById('quick-tour-next');
  const seen = new Set();
  let visibleSteps = [];
  let index = 0;
  let accountId;

  function position() {
    if (!dialog.open) return;
    const rect = visibleSteps[index].element.getBoundingClientRect();
    const gap = 8;
    const clamp = (value, max) => Math.min(Math.max(0, max), Math.max(0, value));
    const left = clamp(rect.left - 4, innerWidth);
    const top = clamp(rect.top - 4, innerHeight);
    const right = clamp(rect.right + 4, innerWidth);
    const bottom = clamp(rect.bottom + 4, innerHeight);
    Object.assign(spotlight.style, {
      left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`,
    });
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const idealX = (left + right - width) / 2;
    const above = top - height - gap;
    const below = bottom + gap;
    const idealY = below + height <= innerHeight - gap || above < gap ? below : above;
    panel.style.left = `${gap + clamp(idealX - gap, innerWidth - width - gap * 2)}px`;
    panel.style.top = `${gap + clamp(idealY - gap, innerHeight - height - gap * 2)}px`;
  }

  function render() {
    const step = visibleSteps[index];
    title.textContent = step.title;
    detail.textContent = step.detail;
    count.textContent = `${index + 1} of ${visibleSteps.length}`;
    previous.disabled = index === 0;
    next.textContent = index === visibleSteps.length - 1 ? 'Done' : 'Next';
    position();
  }

  function finish() {
    if (accountId) {
      seen.add(accountId);
      try { localStorage.setItem(`curing-chamber.tour.${accountId}`, 'seen'); } catch { /* Remember for this session. */ }
    }
    dialog.close();
  }

  previous.addEventListener('click', () => { index -= 1; render(); });
  next.addEventListener('click', () => {
    if (index === visibleSteps.length - 1) finish();
    else { index += 1; render(); }
  });
  document.getElementById('quick-tour-skip').addEventListener('click', finish);
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
  window.addEventListener('resize', position);

  return {
    open(userId, replay = false) {
      if (!userId || dialog.open || (!replay && seen.has(userId))) return;
      try {
        if (!replay && localStorage.getItem(`curing-chamber.tour.${userId}`) === 'seen') return;
      } catch { /* The tour can still run without storage. */ }
      visibleSteps = steps.map(step => ({ ...step, element: document.querySelector(step.target) }))
        .filter(step => step.element?.getClientRects().length);
      if (!visibleSteps.length) return;
      accountId = userId;
      index = 0;
      dialog.showModal();
      render();
      next.focus();
    },
    close() { dialog.close(); },
  };
}
