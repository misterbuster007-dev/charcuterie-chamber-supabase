import { formatOffsetIsoDate, parseIsoDateOnly } from './curingMath.js';

const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const dateSelector = 'input[type="date"], input[type="datetime-local"]';

export function bindCalendar() {
  const dialog = document.getElementById('app-calendar');
  const title = document.getElementById('calendar-month');
  const grid = document.getElementById('calendar-days');
  const time = document.getElementById('calendar-time');
  const timeRow = document.getElementById('calendar-time-row');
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
    selected = input.value.slice(0, 10) || formatOffsetIsoDate();
    const date = parseIsoDateOnly(selected);
    month = new Date(date.getFullYear(), date.getMonth(), 1);
    timeRow.hidden = input.type === 'date';
    time.value = input.value.slice(11, 16) || '12:00';
    time.setCustomValidity('');
    clear.hidden = input.required;
    render();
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
    const value = `${selected}T${time.value.trim()}`;
    if ((target.min && value < target.min) || (target.max && value > target.max)) {
      time.setCustomValidity('Choose a date and time within the allowed range.');
      time.reportValidity();
      return;
    }
    commit(value);
  });
  time.addEventListener('input', () => time.setCustomValidity(''));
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
