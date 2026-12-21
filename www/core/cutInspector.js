import { updateCut } from './api.js?v=revert-eq-2';
import { batchPieceLabel } from './batchView.js?v=card-text-1';
import { renderCutProgress, renderStageTimer } from './cutProgress.js?v=workshop-inspector-1';
import {
  computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo, formatOffsetIsoDate,
  getCutEqRests, getFermentationStart, getInitialCuringForecast, getLatestCutWeight, normalizeFridgeStatus,
  parseDateFlexible, parseIsoDateOnly, suggestedWeighInDate, todayIsoDate, WEIGHT_LOSS_ALERT_BUFFER,
} from './curingMath.js?v=batch-summary-1';

export function createCutInspector({
  state, removeCompletedAccordionFromSheet, bindDialogBackdrop, renderAll, HANG_SVG, ROTATE_CCW_SVG,
}) {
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
    const weighSchedule = byId('sheet-weigh-schedule');
    const adjustWeighIn = byId('sheet-adjust-weigh-in');
    weighSchedule.hidden = true;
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
      prep.innerHTML = HANG_SVG + '<span>Hang cut</span>';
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
      if (suggestion) {
        const overdue = suggestion < todayIsoDate();
        weighSchedule.hidden = false;
        weighSchedule.classList.toggle('is-overdue', overdue);
        weighSchedule.querySelector('small').textContent = overdue ? 'Weigh-in overdue' : 'Next weigh-in';
        weighSchedule.querySelector('strong').textContent = calendar(parseIsoDateOnly(suggestion));
        adjustWeighIn.hidden = false;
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
    const form = dialog.querySelector('form.stack-gap');
    const save = form.querySelector('[type=submit]');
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

  return { renderInspectorSheet, openStageTiming };
}
