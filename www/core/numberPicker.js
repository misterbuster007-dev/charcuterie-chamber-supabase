// Reusable number picker (0-100) for chamber range inputs.
// Scroll to change, tap the selected number to type, tick to save.

const MIN = 0;
const MAX = 100;

let dialog = null;
let wheel = null;
let wheelPanel = null;
let typingPanel = null;
let typingInput = null;
let modeBtn = null;
let clearBtn = null;
let tickBtn = null;
let errorEl = null;
let items = [];
let target = null;
let original = null;

function itemHeight() { return items[0]?.offsetHeight || 32; }
function currentValue() { return Math.min(MAX, Math.max(MIN, Math.round(wheel.scrollTop / (itemHeight() || 1)))); }

function clearError() { if (errorEl) errorEl.hidden = true; }
function showError(msg) { if (errorEl) { errorEl.textContent = msg; errorEl.hidden = false; } }

function highlight() {
  const next = currentValue();
  items.forEach((it, idx) => {
    if (idx === next) it.setAttribute('data-selected', '');
    else it.removeAttribute('data-selected');
  });
  wheel.setAttribute('aria-valuenow', next);
  updateTick();
}

function select(index, behavior = 'instant') {
  const clamped = Math.max(MIN, Math.min(MAX, index));
  wheel.scrollTo({ top: clamped * itemHeight(), behavior });
  highlight();
}

function showTyping(enabled) {
  wheelPanel.hidden = enabled;
  typingPanel.hidden = !enabled;
  if (modeBtn) modeBtn.textContent = enabled ? 'Scroll' : 'Type';
  if (typingInput) typingInput.disabled = !enabled;
  if (enabled) {
    typingInput.focus();
    typingInput.select();
  }
  updateTick();
}

function updateTick() {
  let changed = false;
  if (!typingPanel || typingPanel.hidden) {
    changed = currentValue() !== original;
  } else {
    const n = Number(typingInput.value);
    changed = Number.isFinite(n) && n !== original;
  }
  if (tickBtn) tickBtn.hidden = !changed;
}

export function bindNumberPicker() {
  dialog = document.getElementById('app-number-picker');
  if (!dialog) return;
  wheel = document.getElementById('number-picker-wheel');
  wheelPanel = document.getElementById('number-picker-wheel-panel');
  typingPanel = document.getElementById('number-picker-typing');
  typingInput = document.getElementById('number-picker-input');
  modeBtn = document.getElementById('number-picker-mode');
  clearBtn = document.getElementById('number-picker-clear');
  tickBtn = document.getElementById('number-picker-tick');
  errorEl = document.getElementById('number-picker-error');

  items = [];
  for (let i = MIN; i <= MAX; i++) {
    const span = document.createElement('span');
    span.textContent = String(i);
    span.setAttribute('aria-hidden', 'true');
    wheel.append(span);
    items.push(span);
  }

  wheel.addEventListener('scroll', highlight, { passive: true });
  wheel.addEventListener('click', (event) => {
    const index = items.indexOf(event.target);
    if (index < 0) return;
    if (index === currentValue()) {
      typingInput.value = String(currentValue());
      showTyping(true);
    } else {
      select(index, 'smooth');
    }
  });
  wheel.addEventListener('keydown', (event) => {
    const next = { ArrowUp: currentValue() - 1, ArrowDown: currentValue() + 1, Home: MIN, End: MAX }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(Math.max(MIN, Math.min(MAX, next)));
  });

  if (modeBtn) modeBtn.addEventListener('click', () => {
    if (typingPanel.hidden) {
      typingInput.value = String(currentValue());
      showTyping(true);
    } else {
      const n = Number(typingInput.value);
      if (!Number.isFinite(n) || n < MIN || n > MAX) {
        showError('Enter a number from 0 to 100.');
        return;
      }
      showTyping(false);
      select(Math.round(n), 'instant');
    }
    clearError();
  });

  if (typingInput) {
    typingInput.addEventListener('input', () => {
      typingInput.value = typingInput.value.replace(/[^0-9]/g, '').slice(0, 3);
      clearError();
      updateTick();
    });
    typingInput.addEventListener('blur', () => {
      if (typingPanel.hidden) return;
      setTimeout(() => {
        if (document.activeElement === typingInput) return;
        if (typingPanel.hidden) return;
        const n = Number(typingInput.value);
        if (!Number.isFinite(n) || n < MIN || n > MAX) return;
        showTyping(false);
        select(Math.round(n), 'instant');
      }, 100);
    });
  }

  if (clearBtn) clearBtn.addEventListener('click', () => {
    if (!target) return;
    target.value = '';
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    dialog.close();
  });

  if (tickBtn) tickBtn.addEventListener('click', () => {
    let v;
    if (typingPanel.hidden) {
      v = currentValue();
    } else {
      const n = Number(typingInput.value);
      if (!Number.isFinite(n) || n < MIN || n > MAX) {
        showError('Enter a number from 0 to 100.');
        return;
      }
      v = Math.round(n);
    }
    if (!target) return;
    target.value = String(v);
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    dialog.close();
  });

  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
}

export function openNumberPicker(input) {
  if (!dialog) return;
  target = input;
  const current = Number(input.value);
  original = Number.isFinite(current) ? Math.max(MIN, Math.min(MAX, Math.round(current))) : 0;
  typingPanel.hidden = true;
  wheelPanel.hidden = false;
  if (modeBtn) modeBtn.textContent = 'Type';
  if (typingInput) typingInput.disabled = true;
  clearError();
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => {
    select(original, 'instant');
    if (tickBtn) tickBtn.hidden = true;
  });
}

export function mountNumberPicker(input) {
  if (!input || input.dataset.numberPickerMounted) return;
  input.dataset.numberPickerMounted = '1';
  if (input.parentElement?.classList.contains('calendar-field')) return;
  const wrapper = document.createElement('span');
  wrapper.className = 'calendar-field';
  input.before(wrapper);
  wrapper.append(input);
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'calendar-field-trigger';
  trigger.setAttribute('aria-haspopup', 'dialog');
  const label = input.labels?.[0]?.textContent?.trim() || input.getAttribute('aria-label') || 'number';
  trigger.setAttribute('aria-label', `Choose ${label}`);
  trigger.addEventListener('click', () => openNumberPicker(input));
  input.addEventListener('click', (event) => {
    event.preventDefault();
    if (!dialog?.open) openNumberPicker(input);
  });
  wrapper.append(trigger);
}