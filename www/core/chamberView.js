import { computeCutMetrics, computeFermentationInfo, getLatestCutWeight, parseDateFlexible, parseIsoDateOnly } from './curingMath.js';

const storageKey = 'curing-chamber.cut-views';
const defaults = { view: 'visual', sort: 'manual', direction: 1 };
const labels = {
  manual: 'Manual', name: 'Name', due: 'Due date', finish: 'Estimated finish',
  loss: 'Weight loss', timer: 'Timer remaining', done: 'Completed date',
};
const zoneSorts = {
  fridge: ['due'], curing: ['finish', 'loss'], fermentation: ['timer'], completed: ['done', 'loss'],
};

function sortValue(cut, sort, now) {
  if (sort === 'name') return cut.name || '';
  if (sort === 'due') return parseIsoDateOnly(cut.ready_date)?.getTime();
  if (sort === 'done') return parseDateFlexible(cut.completed_at)?.getTime();
  if (sort === 'timer') {
    const timing = computeFermentationInfo(cut, now);
    return timing?.remainingHours == null ? null : timing.remainingHours - timing.overdueHours;
  }
  if (sort === 'finish') {
    const metrics = computeCutMetrics(cut, cut.logs);
    return metrics.estDaysLeft === 0 ? 0 : metrics.estFinishDate?.getTime();
  }
  const start = Number(cut.start_weight_g);
  const weight = getLatestCutWeight(cut, cut.logs);
  return start > 0 && weight > 0 ? 100 * (start - weight) / start : null;
}

export function bindChamberView({ getZone, onChange }) {
  const dialog = document.getElementById('chamber-sort');
  const choices = document.getElementById('chamber-sort-choices');
  const direction = document.getElementById('chamber-sort-direction');
  let settings = {};
  try { settings = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { /* Use defaults. */ }

  function get(zone = getZone()) {
    const saved = settings[zone];
    return {
      view: saved?.view === 'list' ? 'list' : defaults.view,
      sort: ['manual', 'name', ...zoneSorts[zone]].includes(saved?.sort) ? saved.sort : defaults.sort,
      direction: saved?.direction === -1 ? -1 : defaults.direction,
    };
  }

  function save(changes, zone = getZone()) {
    settings = { ...settings, [zone]: { ...get(zone), ...changes } };
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* Keep it for this session. */ }
    onChange();
  }

  function renderChoices() {
    const current = get();
    choices.replaceChildren(...['manual', 'name', ...zoneSorts[getZone()]].map(sort => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'btn-secondary';
      option.textContent = labels[sort];
      option.setAttribute('aria-pressed', String(sort === current.sort));
      option.addEventListener('click', () => {
        if (sort !== current.sort) save({ sort, direction: ['loss', 'done'].includes(sort) ? -1 : 1 });
        renderChoices();
      });
      return option;
    }));
    direction.hidden = current.sort === 'manual';
    direction.textContent = current.sort === 'name'
      ? (current.direction === 1 ? 'A to Z' : 'Z to A')
      : (current.direction === 1 ? 'Lowest or earliest first' : 'Highest or latest first');
  }

  direction.addEventListener('click', () => { save({ direction: -get().direction }); renderChoices(); });
  return {
    dialog,
    get,
    useManual: zone => save({ sort: 'manual', direction: 1 }, zone),
    sort(cuts) {
      const { sort, direction: order } = get();
      if (sort === 'manual') return cuts;
      const now = Date.now();
      return cuts.map(cut => ({ cut, value: sortValue(cut, sort, now) }))
        .sort((a, b) => {
          if (a.value == null) return Number(b.value != null);
          if (b.value == null) return -1;
          return (sort === 'name' ? a.value.localeCompare(b.value, undefined, { numeric: true }) : a.value - b.value) * order;
        }).map(item => item.cut);
    },
    bindTrim(trim) {
      for (const button of trim.querySelectorAll('[data-cut-view]')) {
        button.addEventListener('click', () => save({ view: button.dataset.cutView }));
      }
      trim.querySelector('[data-cut-sort]').addEventListener('click', () => { renderChoices(); dialog.showModal(); });
    },
    renderTrim(trim) {
      const { view, sort } = get();
      for (const button of trim.querySelectorAll('[data-cut-view]')) {
        button.setAttribute('aria-pressed', String(button.dataset.cutView === view));
      }
      const sortButton = trim.querySelector('[data-cut-sort]');
      sortButton.textContent = sort === 'manual' ? 'Sort' : 'Sort ✓';
      sortButton.setAttribute('aria-label', `Sort cuts, ${labels[sort]}`);
    },
  };
}
