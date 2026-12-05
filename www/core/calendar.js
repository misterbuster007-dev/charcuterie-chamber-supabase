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
  const timeRow = document.getElementById('calendar-time-row');
  const calendarControls = [...dialog.querySelectorAll('.calendar-grid'), title.parentElement];
  const clear = document.getElementById('calendar-clear');
  let target;
  let selected;
  let month;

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
        hour.setCustomValidity('');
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
    hour.setCustomValidity('');
    for (const control of calendarControls) control.hidden = timeOnly;
    document.getElementById('calendar-set-time').textContent = timeOnly ? 'Set time' : 'Set date and time';
    dialog.setAttribute('aria-label', timeOnly ? 'Choose time' : 'Choose date');
    if (timeOnly) dialog.removeAttribute('aria-labelledby');
    else dialog.setAttribute('aria-labelledby', title.id);
    clear.hidden = input.required;
    if (!timeOnly) render();
    dialog.showModal();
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
  clear.addEventListener('click', () => commit(''));
  timeRow.addEventListener('submit', event => {
    event.preventDefault();
    const time = `${hour.value.padStart(2, '0')}:${minute.value.padStart(2, '0')}`;
    const value = target.type === 'time' ? time : `${selected}T${time}`;
    if ((target.min && value < target.min) || (target.max && value > target.max)) {
      hour.setCustomValidity('Choose a time within the allowed range.');
      hour.reportValidity();
      return;
    }
    commit(value);
  });
  for (const [field, limit] of [[hour, 24], [minute, 60]]) {
    const part = field.parentElement;
    const step = amount => {
      const current = Number(field.value) || 0;
      field.value = String(((current + amount) % limit + limit) % limit).padStart(2, '0');
      hour.setCustomValidity('');
    };
    for (const button of part.querySelectorAll('[data-time-step]')) {
      button.addEventListener('click', () => step(Number(button.dataset.timeStep)));
    }
    let touchStart;
    let swallowClick = false;
    part.addEventListener('pointerdown', event => {
      swallowClick = false;
      if (event.pointerType === 'touch') touchStart = event.clientY;
    });
    part.addEventListener('pointercancel', () => { touchStart = undefined; });
    part.addEventListener('pointerup', event => {
      if (touchStart === undefined) return;
      const delta = touchStart - event.clientY;
      touchStart = undefined;
      if (Math.abs(delta) < 20) return;
      step(Math.trunc(delta / 20));
      swallowClick = true;
      event.preventDefault();
    });
    part.addEventListener('click', event => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    field.addEventListener('input', () => {
      field.value = field.value.replace(/\D/g, '').slice(0, 2);
      hour.setCustomValidity('');
    });
    field.addEventListener('focus', () => field.select());
    field.addEventListener('paste', event => {
      const value = event.clipboardData?.getData('text').trim();
      const clock = value?.match(/^(\d{1,2}):(\d{2})$/) || value?.match(/^(\d{2})(\d{2})$/);
      if (!clock) return;
      event.preventDefault();
      hour.value = clock[1];
      minute.value = clock[2];
      hour.setCustomValidity('');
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
