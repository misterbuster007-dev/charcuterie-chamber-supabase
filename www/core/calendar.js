import { formatOffsetIsoDate, parseIsoDateOnly } from './curingMath.js';

const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const dateSelector = 'input[type="date"], input[type="datetime-local"], input[type="time"]';

export function bindCalendar() {
  const dialog = document.getElementById('app-calendar');
  const title = document.getElementById('calendar-month');
  const grid = document.getElementById('calendar-days');
  const hour = document.getElementById('calendar-hour');
  const minute = document.getElementById('calendar-minute');
  const wheelPanel = document.getElementById('calendar-time-wheels');
  const typingPanel = document.getElementById('calendar-time-typing');
  const timeMode = document.getElementById('calendar-time-mode');
  const timeError = document.getElementById('calendar-time-error');
  const timeRow = document.getElementById('calendar-time-row');
  const calendarControls = [...dialog.querySelectorAll('.calendar-grid'), title.parentElement];
  const clear = document.getElementById('calendar-clear');
  let target;
  let selected;
  let month;
  const clearTimeError = () => { timeError.hidden = true; };
  function returnToScroll() {
    if (typingPanel.hidden) return;
    if (!hour.reportValidity() || !minute.reportValidity()) return;
    showTyping(false);
    wheels[0].select(Number(hour.value));
    wheels[1].select(Number(minute.value));
  }
  const twoDigits = value => String(value).padStart(2, '0');
  const wheels = [bindWheel('hour', 24), bindWheel('minute', 60)];

  function bindWheel(part, size) {
    const wheel = document.getElementById(`calendar-${part}-wheel`);
    const items = Array.from({ length: size }, (_, index) => {
      const item = document.createElement('span');
      item.textContent = twoDigits(index);
      item.setAttribute('aria-hidden', 'true');
      wheel.append(item);
      return item;
    });
    const height = () => items[0].offsetHeight;
    const value = () => Math.min(size - 1, Math.max(0, Math.round(wheel.scrollTop / (height() || 1))));
    let active;
    const highlight = () => {
      const next = value();
      if (active === next) return;
      if (active !== undefined) items[active].removeAttribute('data-selected');
      items[next].setAttribute('data-selected', '');
      wheel.setAttribute('aria-valuenow', next);
      wheel.setAttribute('aria-valuetext', twoDigits(next));
      active = next;
      clearTimeError();
    };
    const select = (index, behavior = 'instant') => {
      wheel.scrollTo({ top: index * height(), behavior });
      highlight();
    };
    wheel.setAttribute('aria-valuemin', 0);
    wheel.setAttribute('aria-valuemax', size - 1);
    wheel.addEventListener('scroll', highlight, { passive: true });
    wheel.addEventListener('click', event => {
      const index = items.indexOf(event.target);
      if (index < 0) return;
      if (index === value()) {
        [hour.value, minute.value] = wheels.map(wheel => twoDigits(wheel.value()));
        showTyping(true);
        hour.focus();
      } else {
        select(index, 'smooth');
      }
    });
    wheel.addEventListener('keydown', event => {
      const next = { ArrowUp: value() - 1, ArrowDown: value() + 1, Home: 0, End: size - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(Math.max(0, Math.min(size - 1, next)));
    });
    return { select, value };
  }

  function showTyping(enabled) {
    wheelPanel.hidden = enabled;
    typingPanel.hidden = !enabled;
    hour.disabled = minute.disabled = !enabled;
    if (timeMode) timeMode.textContent = enabled ? 'Scroll time' : 'Type time';
  }

  if (timeMode) timeMode.addEventListener('click', () => {
    if (typingPanel.hidden) {
      [hour.value, minute.value] = wheels.map(wheel => twoDigits(wheel.value()));
      showTyping(true);
      hour.focus();
    } else {
      if (!hour.reportValidity() || !minute.reportValidity()) return;
      showTyping(false);
      wheels[0].select(Number(hour.value));
      wheels[1].select(Number(minute.value));
      if (timeMode) timeMode.focus();
    }
    clearTimeError();
  });

  function render() {
    title.textContent = monthFormat.format(month);
    grid.replaceChildren();
    const first = month.getDay();
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let position = 0; position < first + last; position += 1) {
      const day = position - first + 1;
      if (day < 1) {
        grid.append(document.createElement('span'));
        continue;
      }
      const date = new Date(month.getFullYear(), month.getMonth(), day);
      const value = formatOffsetIsoDate(0, date);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-secondary calendar-day';
      button.textContent = String(day);
      button.setAttribute('aria-label', dateFormat.format(date));
      button.setAttribute('aria-pressed', String(value === selected));
      button.disabled = Boolean((target.min && value < target.min.slice(0, 10)) ||
        (target.max && value > target.max.slice(0, 10)));
      button.addEventListener('click', () => {
        selected = value;
        clearTimeError();
        if (timeRow.hidden) commit(value);
        else render();
      });
      grid.append(button);
    }
  }

  function commit(value) {
    target.value = value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    dialog.close();
  }

  function open(input) {
    target = input;
    const timeOnly = input.type === 'time';
    selected = (!timeOnly && input.value.slice(0, 10)) || formatOffsetIsoDate();
    const date = parseIsoDateOnly(selected);
    month = new Date(date.getFullYear(), date.getMonth(), 1);
    timeRow.hidden = input.type === 'date';
    const [hours, minutes] = ((timeOnly ? input.value.slice(0, 5) : input.value.slice(11, 16)) || '12:00').split(':');
    hour.value = hours;
    minute.value = minutes;
    clearTimeError();
    showTyping(false);
    for (const control of calendarControls) control.hidden = timeOnly;
    document.getElementById('calendar-set-time').innerHTML = (timeOnly ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Save time' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Save date and time');
    dialog.setAttribute('aria-label', timeOnly ? 'Choose time' : 'Choose date');
    if (timeOnly) dialog.removeAttribute('aria-labelledby');
    else dialog.setAttribute('aria-labelledby', title.id);
    if (clear) clear.hidden = input.required;
    if (!timeOnly) render();
    dialog.showModal();
    if (!timeRow.hidden) {
      wheels[0].select(Number(hours));
      wheels[1].select(Number(minutes));
    }
  }

  function mount(input) {
    if (input.parentElement.classList.contains('calendar-field')) return;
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
    const label = input.labels?.[0]?.textContent.trim();
    trigger.setAttribute('aria-label', label ? `Choose ${label.toLowerCase()}` : 'Choose date');
    trigger.addEventListener('click', () => open(input));
    input.addEventListener('click', event => {
      event.preventDefault();
      if (!dialog.open) open(input);
    });
    wrapper.append(trigger);
  }

  for (const [direction, offset] of [['previous', -1], ['next', 1]]) {
    document.getElementById(`calendar-${direction}`).addEventListener('click', () => {
      month = new Date(month.getFullYear(), month.getMonth() + offset, 1);
      render();
    });
  }
  if (clear) clear.addEventListener('click', () => commit(''));
  timeRow.addEventListener('submit', event => {
    event.preventDefault();
    const time = (typingPanel.hidden ? wheels.map(wheel => wheel.value()) : [hour.value, minute.value])
      .map(twoDigits).join(':');
    const value = target.type === 'time' ? time : `${selected}T${time}`;
    if ((target.min && value < target.min) || (target.max && value > target.max)) {
      timeError.textContent = 'Choose a time within the allowed range.';
      timeError.hidden = false;
      return;
    }
    commit(value);
  });
  for (const field of [hour, minute]) {
    field.addEventListener('input', () => {
      field.value = field.value.replace(/\D/g, '').slice(0, 2);
      clearTimeError();
    });
    field.addEventListener('focus', () => field.select());
    field.addEventListener('blur', () => {
      setTimeout(() => {
        if (document.activeElement === hour || document.activeElement === minute) return;
        if (typingPanel.hidden) return;
        if (!hour.reportValidity() || !minute.reportValidity()) return;
        showTyping(false);
        wheels[0].select(Number(hour.value));
        wheels[1].select(Number(minute.value));
      }, 100);
    });
    field.addEventListener('paste', event => {
      const value = event.clipboardData?.getData('text').trim();
      const clock = value?.match(/^(\d{1,2}):(\d{2})$/) || value?.match(/^(\d{2})(\d{2})$/);
      if (!clock) return;
      event.preventDefault();
      hour.value = clock[1];
      minute.value = clock[2];
      clearTimeError();
    });
  }
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  document.querySelectorAll(dateSelector).forEach(mount);
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(dateSelector)) mount(node);
        node.querySelectorAll(dateSelector).forEach(mount);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}
