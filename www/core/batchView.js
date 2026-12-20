import { addBatchWeightLogs, groupCutsIntoBatch, moveBatchCuts, renameCutBatch, setCutBatch, updateBatchCutSettings } from './api.js?v=revert-eq-2';
import { canEnterPostCureEq, computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo, formatOffsetIsoDate, getLatestCutWeight, isCuringReturn, todayIsoDate } from './curingMath.js?v=batch-mode';

import { readBatchDeletion, deleteConfirmedBatchCuts } from './batchDeletion.js?v=delete-pieces';

const chambers = { fridge: 'EQ Fridge', fermentation: 'Fermentation', curing: 'Curing', completed: 'Completed' };
const MOVE_PIECES_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3L4 7l4 4"/><path d="M4 7h16"/><path d="M16 21l4-4-4-4"/><path d="M20 17H4"/></svg>';
const SCALE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="1" width="20" height="4" rx="2"/><line x1="12" y1="5" x2="12" y2="8"/><rect x="9" y="8" width="6" height="2" rx="1"/><path d="M4 10 Q3 10 2 12 L2 20 Q2 22 4 22 L20 22 Q22 22 22 20 L22 12 Q21 10 20 10 Z"/><circle cx="12" cy="16" r="5.5"/><line x1="12" y1="10.5" x2="12" y2="12"/><line x1="12" y1="20" x2="12" y2="21.5"/><line x1="6.5" y1="16" x2="8" y2="16"/><line x1="16" y1="16" x2="17.5" y2="16"/><line x1="8.1" y1="12.1" x2="9.2" y2="13.2"/><line x1="15.9" y1="12.1" x2="14.8" y2="13.2"/><line x1="8.1" y1="19.9" x2="9.2" y2="18.8"/><line x1="15.9" y1="19.9" x2="14.8" y2="18.8"/><circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none"/><line x1="12" y1="16" x2="15.5" y2="12.5"/></svg>';
const SAVE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg>';
const BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>';
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
const deletionChambers = { ...chambers, fermentation: 'Fermentation Chamber', curing: 'Curing Chamber', completed: 'Completed Cuts' };
const zoneOf = cut => cut.status === 'completed' ? 'completed' : cut.zone;
const pieceNumber = cut => Number(cut.batch_piece_number) || Infinity;
const byPieceNumber = (a, b) => pieceNumber(a) - pieceNumber(b) || a.name.localeCompare(b.name, undefined, { numeric: true });

export function batchPieceLabel(cut) {
  const number = pieceNumber(cut);
  if (!Number.isFinite(number)) return cut.name;
  const suffix = new RegExp(` #?${number}$`);
  const stem = cut.name.replace(suffix, '');
  const name = stem === cut.batch_name ? stem : cut.name;
  return `#${number} · ${name}`;
}

function movePieceDetail(cut, zone) {
  const weight = getLatestCutWeight(cut, cut.logs);
  if (zone === 'curing') {
    const metrics = computeCutMetrics(cut, cut.logs);
    return `Loss ${metrics.lossPct.toFixed(1)}% · target ${metrics.lossMin}–${metrics.lossMax}%`;
  }
  if (zone === 'fermentation') {
    const timing = computeFermentationInfo(cut);
    if (!timing || timing.remainingHours == null) return 'No fermentation start time';
    return `Elapsed ${timing.elapsedHours.toFixed(1)}h of ${timing.targetHours}h`;
  }
  if (zone === 'fridge') {
    const schedule = computeFridgeScheduleInfo(cut);
    return `${weight > 0 ? weight + ' g' : 'No weight'} · ${schedule.countdownLabel}`;
  }
  return weight > 0 ? `Final weight ${weight} g` : 'No weight';
}

function completedTargetReached(cut, zone) {
  if (zone === 'curing') {
    const metrics = computeCutMetrics(cut, cut.logs);
    return Number(cut.start_weight_g) > 0 && metrics.lossPct >= metrics.lossMin;
  }
  if (zone === 'fermentation') {
    const timing = computeFermentationInfo(cut);
    return Boolean(timing && timing.remainingHours === 0);
  }
  if (zone === 'fridge') {
    const schedule = computeFridgeScheduleInfo(cut);
    return schedule.daysRemaining !== null && schedule.daysRemaining <= 0;
  }
  return false;
}

export function bindBatchView({ getCuts, getChambers, getActiveZone, refresh, openCut, notify, renderPieceCard, onDismiss, afterBatchWeighIn }) {
  const dialog = document.getElementById('batch-dialog');
  const title = document.getElementById('batch-title');
  const subtitle = document.getElementById('batch-subtitle');
  const body = document.getElementById('batch-body');
  const actions = document.getElementById('batch-actions');
  const status = document.getElementById('batch-status');
  const closeButton = document.getElementById('batch-close');
  const batchSecondaryActions = document.getElementById('batch-secondary-actions');
  const batchEditButton = document.getElementById('btn-batch-edit');
  const batchDeleteButton = document.getElementById('btn-batch-delete');
  batchEditButton?.addEventListener('click', () => {
    if (busy || !mainView) return;
    if (batchSecondaryActions) batchSecondaryActions.open = false;
    edit(mainView.id, mainView.zone);
  });
  batchDeleteButton?.addEventListener('click', () => {
    if (busy || !mainView) return;
    if (batchSecondaryActions) batchSecondaryActions.open = false;
    deletePieces(mainView.id, mainView.sourceZone, () => {
      if (!members(mainView.id).length) dialog.close();
      else open(mainView.id, members(mainView.id, mainView.zone).length ? mainView.zone : undefined, mainView.sourceZone);
    });
  });
  let busy = false;
  let inMain = true;
  let mainView = null;
  let currentView = null;
  let previousView = null;
  const backStack = [];
  const members = (id, zone) => getCuts().filter(cut => cut.batch_id === id && (!zone || zoneOf(cut) === zone)).sort(byPieceNumber);

  function button(label, click, primary = false, icon = '') {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = primary ? 'btn-primary' : 'btn-secondary';
    node.innerHTML = icon ? (icon + label) : label;
    node.addEventListener('click', click);
    return node;
  }

  function field(label, type, value = '') {
    const wrapper = document.createElement('label');
    wrapper.className = 'field-label';
    const input = document.createElement('input');
    input.type = type;
    input.className = 'input-field';
    input.value = value;
    wrapper.append(label, input);
    return { wrapper, input };
  }

  function show(heading) {
    title.textContent = heading;
    body.replaceChildren();
    actions.replaceChildren();
    status.textContent = '';
    if (batchSecondaryActions) batchSecondaryActions.style.display = 'none';
    if (!dialog.open) dialog.showModal();
  }

  async function save(work, progress = '') {
    if (busy) return;
    busy = true;
    closeButton.disabled = true;
    body.inert = actions.inert = true;
    if (batchSecondaryActions) batchSecondaryActions.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    status.textContent = progress;
    try { await work(); }
    catch (error) { status.textContent = error.message || 'Could not save changes.'; }
    finally {
      busy = false;
      closeButton.disabled = false;
      body.inert = actions.inert = false;
      if (batchSecondaryActions) batchSecondaryActions.inert = false;
      dialog.removeAttribute('aria-busy');
    }
  }
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !busy) closeButton.click();
  });
  dialog.addEventListener('close', () => {
    if (batchSecondaryActions) batchSecondaryActions.open = false;
  });
  document.addEventListener('click', (event) => {
    if (batchSecondaryActions && batchSecondaryActions.open && !batchSecondaryActions.contains(event.target)) {
      batchSecondaryActions.open = false;
    }
  });
  closeButton.addEventListener('click', () => {
    if (batchSecondaryActions) batchSecondaryActions.open = false;
    if (busy) return;
    if (backStack.length) { const fn = backStack.pop(); fn(); return; }
    if (!inMain && mainView) {
      open(mainView.id, mainView.zone, mainView.sourceZone);
      return;
    }
    if (previousView) {
      const pv = previousView;
      previousView = null;
      open(pv.id, pv.zone, pv.sourceZone);
      return;
    }
    previousView = null;
    dialog.close();
    onDismiss?.();
  });
  dialog.addEventListener('cancel', event => {
    if (busy) { event.preventDefault(); return; }
    if (backStack.length) {
      event.preventDefault();
      const fn = backStack.pop();
      fn();
      return;
    }
    if (!inMain && mainView) {
      event.preventDefault();
      open(mainView.id, mainView.zone, mainView.sourceZone);
      return;
    }
    if (previousView) {
      event.preventDefault();
      const pv = previousView;
      previousView = null;
      open(pv.id, pv.zone, pv.sourceZone);
      return;
    }
    previousView = null;
    onDismiss?.();
  });

  function open(id, zone, sourceZone = zone ?? getActiveZone()) {
    backStack.length = 0;
    if (currentView && currentView.id === id && currentView.zone != null && zone == null) {
      previousView = currentView;
    } else if (zone != null) {
      previousView = null;
    }
    inMain = true;
    currentView = { id, zone, sourceZone };
    mainView = currentView;
    if (batchSecondaryActions) batchSecondaryActions.open = false;
    const all = members(id);
    const cuts = members(id, zone);
    show(all[0]?.batch_name || 'Group');
    window.showTourTip?.('batch-edit', dialog, 'Edit batch', 'Use Add cuts and Remove cuts to change members. Changes apply on Save.');
    if (batchSecondaryActions) batchSecondaryActions.style.display = all.length ? '' : 'none';
    if (subtitle) {
      const chamberLabels = { fridge: 'EQ Fridge', fermentation: 'Fermentation Chamber', curing: 'Curing Chamber', completed: 'Completed Cuts' };
      const colorClass = { fridge: 'sky', fermentation: 'amber', curing: 'emerald', completed: 'muted' }[zone] || 'sky';
      subtitle.className = `pill-badge batch-chamber-pill ${colorClass}`;
      subtitle.textContent = zone ? (chamberLabels[zone] || chambers[zone] || zone) : '';
      subtitle.style.display = zone ? '' : 'none';
    }
    const list = document.createElement('div');
    list.className = 'batch-piece-list';
    for (const cut of cuts) {
      const item = button('', () => {
        if (busy) return;
        const scroll = body.scrollTop;
        dialog.close();
        openCut(cut, () => {
          open(id, zone, sourceZone);
          body.scrollTop = scroll;
        });
      });
      if (renderPieceCard) {
        item.className = `batch-piece-card cut-card cut-card--${zoneOf(cut)}`;
        item.innerHTML = renderPieceCard(cut, { showChamber: !zone });
      } else {
        const grams = getLatestCutWeight(cut, cut.logs);
        item.textContent = `${batchPieceLabel(cut)} · ${grams > 0 ? grams + ' g' : 'No weight'}${zone ? '' : ' · ' + chambers[zoneOf(cut)]}`;
      }
      list.append(item);
    }
    body.append(list);
    if (cuts.some(cut => zoneOf(cut) === 'curing')) actions.append(button('Log weigh-in', () => weigh(id, zone), true, SCALE_SVG));
    if (zone && cuts.length) {
      const moveBtn = button('Move pieces', () => move(id, zone));
      moveBtn.innerHTML = MOVE_PIECES_SVG + moveBtn.textContent;
      actions.append(moveBtn);
    }
    // Edit batch and Delete pieces moved to the header three-dots menu.
    if (zone && cuts.length !== all.length) actions.append(button(`All ${all.length} pieces`, () => open(id, undefined, sourceZone)));
  }

  function deletePieces(id, zone, back = () => dialog.close()) {
    inMain = false;
    const parentView = mainView ? { ...mainView } : (currentView ? { ...currentView } : null);
    backStack.push(() => { if (parentView) open(parentView.id, parentView.zone, parentView.sourceZone); else dialog.close(); });
    if (busy) return;
    const batchName = members(id)[0]?.batch_name || 'Batch';
    show('Delete pieces');
    return save(async () => {
      const snapshot = await readBatchDeletion(id);
      const all = snapshot.cuts.sort(byPieceNumber).map(cut => ({ ...cut, batch_name: batchName }));
      const local = all.filter(cut => zoneOf(cut) === zone);
      if (!all.length) {
        status.textContent = 'This batch has no pieces.';
        actions.append(button('Close', back));
        return;
      }

      let scope = local.length ? 'chamber' : 'selected';
      const choices = new Set();
      const labels = [
        ...(local.length ? [['chamber', `This chamber · ${deletionChambers[zone]} (${local.length})`]] : []),
        ['selected', 'Choose pieces'],
        ['batch', `All pieces (${all.length})`],
      ];

      function showSelection() {
        show('Delete pieces');
        const name = document.createElement('p');
        name.className = 'sheet-meta';
        name.textContent = batchName;
        const options = document.createElement('fieldset');
        options.className = 'batch-delete-options';
        const legend = document.createElement('legend');
        legend.textContent = 'Which pieces?';
        options.append(legend);

        const numbered = document.createElement('div');
        const review = button('Review deletion', showConfirmation, true);
        function updateChoice() {
          numbered.hidden = scope !== 'selected';
          review.disabled = scope === 'selected' && !choices.size;
        }
        for (const [value, label] of labels) {
          const row = document.createElement('label');
          row.className = 'batch-check-row';
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = 'batch-delete-scope';
          input.value = value;
          input.checked = value === scope;
          input.addEventListener('change', () => { scope = value; updateChoice(); });
          row.append(input, label);
          options.append(row);
        }
        for (const [key, chamber] of Object.entries(deletionChambers)) {
          const fromChamber = all.filter(cut => zoneOf(cut) === key);
          if (!fromChamber.length) continue;
          const heading = document.createElement('h3');
          heading.className = 'batch-delete-group';
          heading.textContent = chamber;
          numbered.append(heading);
          for (const cut of fromChamber) {
            const row = checkbox(cut, '', choices.has(cut.id));
            row.check.addEventListener('change', () => {
              if (row.check.checked) choices.add(cut.id);
              else choices.delete(cut.id);
              updateChoice();
            });
            numbered.append(row.label);
          }
        }
        body.append(name, options, numbered);
        actions.append(review);
        updateChoice();
      }

      function showConfirmation() {
        const cuts = scope === 'chamber' ? local : scope === 'batch' ? all : all.filter(cut => choices.has(cut.id));
        if (!cuts.length) return;
        const zoneFilter = scope === 'chamber' ? zone : undefined;
        const views = new Set(cuts.map(zoneOf));
        const noun = cuts.length === 1 ? 'piece' : 'pieces';
        const countLabel = `${cuts.length} ${noun}`;
        const across = views.size > 1 ? ` across ${views.size} chamber views` : '';
        const where = zoneFilter ? ` from ${deletionChambers[zoneFilter]} in ${batchName}` : ` from ${batchName}${across}`;
        const selection = scope === 'selected' ? 'selected ' : '';
        show(scope === 'batch' ? 'Delete all pieces?' : 'Delete pieces?');
        const message = document.createElement('p');
        message.textContent = `Delete ${cuts.length} ${selection}${noun}${where}, including their weight histories? This cannot be undone.`;
        body.append(message);
        if (scope === 'selected') {
          const list = document.createElement('ul');
          list.className = 'batch-delete-summary';
          for (const cut of cuts) {
            const item = document.createElement('li');
            item.textContent = `${batchPieceLabel(cut)} · ${deletionChambers[zoneOf(cut)]}`;
            list.append(item);
          }
          body.append(list);
        }
        const remove = button(`Delete ${countLabel}`, () => save(async () => {
          const { ids, error } = await deleteConfirmedBatchCuts(id, { userId: snapshot.userId, cuts, zone: zoneFilter });
          try {
            await refresh();
          } catch {
            dialog.close();
            notify(`Deleted ${ids.length} of ${cuts.length} pieces. Refresh to see the current batch.`);
            return;
          }
          back();
          if (error) notify(`Deleted ${ids.length} of ${cuts.length} pieces. ${error.message || 'Could not finish deleting the selection.'}`);
          else if (ids.length !== cuts.length) notify(`Deleted ${ids.length} of ${cuts.length} pieces. Pieces that changed were kept.`);
          else notify(`Deleted ${countLabel}.`);
        }, 'Deleting pieces…'));
        remove.className = 'btn-danger';
        remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg> ' + remove.textContent;
        const goBack = button('Back', showSelection);
        actions.append(goBack, remove);
        goBack.focus();
      }

      showSelection();
    }, 'Loading batch pieces…');
  }

  function weigh(id, zone, cutIds = null) {
    inMain = false;
    const parentView = mainView ? { ...mainView } : (currentView ? { ...currentView } : null);
    mainView = parentView;
    previousView = null;
    backStack.push(() => { if (parentView) open(parentView.id, parentView.zone, parentView.sourceZone); else dialog.close(); });
    show('Log weigh-in');
    const date = field('Weigh-in date', 'date', todayIsoDate());
    body.append(date.wrapper);
    const weights = members(id, zone).filter(cut => zoneOf(cut) === 'curing' && (!cutIds || cutIds.includes(cut.id))).map(cut => {
      const grams = Number(cut.start_weight_g);
      const last = getLatestCutWeight(cut, cut.logs);
      const { wrapper, input } = field(batchPieceLabel(cut), 'number');
      const reference = document.createElement('small');
      reference.className = 'sheet-meta';
      reference.textContent = [grams > 0 ? `Start ${grams} g` : '', last > 0 ? `Last ${last} g` : ''].filter(Boolean).join(' · ');
      if (reference.textContent) wrapper.insertBefore(reference, input);
      input.min = '0.1';
      input.step = '0.1';
      input.placeholder = 'Weight in g';
      body.append(wrapper);
      return { cutId: cut.id, input };
    });
    const requestId = crypto.randomUUID();
    const submit = button('Save weigh-ins', () => save(async () => {
      const values = weights.filter(row => row.input.value !== '');
      if (!date.input.value || !values.length || values.some(row => !row.input.checkValidity())) {
        throw new Error('Enter a date and a positive weight for each piece weighed.');
      }
      await addBatchWeightLogs(id, {
        loggedDate: date.input.value,
        weights: values.map(({ cutId, input }) => ({ cutId, weightG: Number(input.value) })),
        requestId,
      });
      await refresh();
      await afterBatchWeighIn?.({
        cutIds: values.map(({ cutId }) => cutId),
        total: weights.length,
        batchId: id,
        zone,
      });
      open(id, zone);
      notify(`Saved ${values.length} weigh-in${values.length === 1 ? '' : 's'}.`);
    }), true, SAVE_SVG);
    submit.innerHTML = SAVE_SVG + 'Save weigh-ins';
    function updateCount() {
      const count = weights.filter(row => row.input.value !== '').length;
      submit.disabled = count === 0;
      submit.innerHTML = (count ? `${SAVE_SVG}Save ${count} weigh-in${count === 1 ? '' : 's'}` : `${SAVE_SVG}Save weigh-ins`);
    }
    weights.forEach(row => row.input.addEventListener('input', updateCount));
    updateCount();
    actions.append(submit);
  }

  function edit(id, zone) {
    inMain = false;
    show('Edit');
    const all = members(id);
    const originalMembership = new Set(all.map(cut => cut.id));
    const selectedIds = new Set(originalMembership);
    const parentView = mainView ? { ...mainView } : (currentView ? { ...currentView } : null);
    backStack.push(() => { if (parentView) open(parentView.id, parentView.zone, parentView.sourceZone); else dialog.close(); });
    const candidateCuts = () => getCuts().filter(cut => cut.batch_id === id || !cut.batch_id);
    const fermentation = zone === 'fermentation';
    const stageEdit = fermentation || zone === 'curing';

    const name = field('Batch name', 'text', all[0]?.batch_name);
    const hours = field('Total fermentation time (hours)', 'number');
    hours.input.min = '1';
    hours.input.step = '1';
    const lo = field('Minimum loss (%)', 'number');
    const hi = field('Maximum loss (%)', 'number');
    for (const { input } of [lo, hi]) { input.min = '0'; input.max = '99'; input.step = '0.1'; }

    const formContainer = document.createElement('div');
    body.append(formContainer);

    function renderForm() {
      formContainer.replaceChildren();
      formContainer.append(name.wrapper);
      if (fermentation) {
        formContainer.append(hours.wrapper);
        const targets = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Drying target range';
        targets.append(summary, lo.wrapper, hi.wrapper);
        formContainer.append(targets);
      } else if (stageEdit) {
        formContainer.append(lo.wrapper, hi.wrapper);
      }
      const inBatch = [...selectedIds].map(sid => candidateCuts().find(c => c.id === sid)).filter(Boolean).sort(byPieceNumber);
      const availableAll = candidateCuts().filter(c => !selectedIds.has(c.id)).sort(byPieceNumber);
      const available = availableAll.filter(c => zoneOf(c) === zone);
      const summaryLine = document.createElement('p');
      summaryLine.className = 'sheet-meta';
      summaryLine.textContent = `In batch: ${inBatch.length} piece${inBatch.length === 1 ? '' : 's'}`;
      formContainer.append(summaryLine);
      const btnRow = document.createElement('div');
      btnRow.className = 'action-grid';
      const addBtn = button(`Add Cuts (${availableAll.length})`, () => openPicker('add'));
      const removeBtn = button(`Remove Cuts (${inBatch.length})`, () => openPicker('remove'));
      if (!availableAll.length) addBtn.disabled = true;
      if (!inBatch.length) removeBtn.disabled = true;
      btnRow.append(addBtn, removeBtn);
      formContainer.append(btnRow);
      if (inBatch.length) {
        const list = document.createElement('div');
        list.className = 'batch-piece-list';
        for (const cut of inBatch) {
          const item = document.createElement('div');
          item.className = 'batch-check-row';
          const span = document.createElement('span');
          span.className = 'batch-check-text';
          span.textContent = batchPieceLabel(cut);
          item.append(span);
          list.append(item);
        }
        formContainer.append(list);
      }
    }

    function openPicker(mode) {
      formContainer.style.display = 'none';
      const picker = document.createElement('div');
      body.append(picker);
      const isAdd = mode === 'add';
      let showAll = false;
      const allPool = isAdd
        ? candidateCuts().filter(c => !selectedIds.has(c.id)).sort(byPieceNumber)
        : candidateCuts().filter(c => selectedIds.has(c.id)).sort(byPieceNumber);
      const checked = new Set();
      const heading = document.createElement('h3');
      heading.className = 'batch-delete-group';
      picker.append(heading);
      const filterBtn = button('View all cuts', () => { showAll = !showAll; rebuild(); });
      const list = document.createElement('div');
      list.className = 'batch-piece-list';
      picker.append(list);
      const empty = document.createElement('p');
      empty.className = 'sheet-meta';
      picker.append(empty);

      function poolFor() {
        if (!isAdd) return allPool;
        if (showAll) return allPool;
        return allPool.filter(c => zoneOf(c) === zone);
      }

      function rebuild() {
        const pool = poolFor();
        heading.textContent = isAdd ? `Available cuts (${pool.length})` : `In batch (${pool.length})`;
        empty.textContent = isAdd ? 'No available cuts to add.' : 'No cuts in batch to remove.';
        empty.hidden = pool.length !== 0;
        list.replaceChildren();
        for (const cut of pool) {
          const row = document.createElement('label');
          row.className = 'batch-check-row';
          const check = document.createElement('input');
          check.type = 'checkbox';
          const span = document.createElement('span');
          span.className = 'batch-check-text';
          const label = isAdd
            ? batchPieceLabel(cut) + (showAll && zoneOf(cut) !== zone ? ' · ' + (chambers[zoneOf(cut)] || zoneOf(cut)) : '')
            : batchPieceLabel(cut);
          span.textContent = label;
          row.append(check, span);
          check.addEventListener('change', () => {
            if (check.checked) checked.add(cut.id); else checked.delete(cut.id);
            confirmBtn.disabled = checked.size === 0;
          });
          list.append(row);
        }
        filterBtn.textContent = showAll ? 'This chamber only' : 'View all cuts';
        filterBtn.style.display = isAdd ? '' : 'none';
      }
      rebuild();

      backStack.push(() => {
        picker.remove();
        formContainer.style.display = '';
        renderForm();
        actions.replaceChildren(saveBtn);
      });

      actions.replaceChildren();
      const backBtn = button('Back', () => {
        const fn = backStack.pop();
        if (fn) fn();
      });
      backBtn.innerHTML = BACK_SVG + backBtn.textContent;
      if (isAdd) {
        actions.append(filterBtn);
      }
      const confirmLabel = isAdd ? 'Add cuts' : 'Remove cuts';
      const confirmBtn = button(confirmLabel, () => {
        if (isAdd) checked.forEach(cid => selectedIds.add(cid));
        else checked.forEach(cid => selectedIds.delete(cid));
        const fn = backStack.pop();
        if (fn) fn();
      }, true);
      confirmBtn.innerHTML = CHECK_SVG + confirmBtn.textContent;
      confirmBtn.disabled = true;
      actions.append(backBtn, confirmBtn);
    }
    renderForm();
    const saveBtn = button('Save edits', () => save(async () => {
      if (!name.input.value.trim()) throw new Error('Enter a batch name.');
      const selected = [...selectedIds];
      const changeTarget = lo.input.value !== '' || hi.input.value !== '';
      const changeHours = fermentation && hours.input.value !== '';
      if (changeHours && (!selected.length || !hours.input.checkValidity())) {
        throw new Error('Select pieces and enter a valid fermentation duration.');
      }
      if (changeTarget && (!selected.length || lo.input.value === '' || hi.input.value === '' || !lo.input.checkValidity() || !hi.input.checkValidity() || Number(lo.input.value) > Number(hi.input.value))) {
        throw new Error('Select pieces and enter a valid target range.');
      }
      if (name.input.value.trim() !== all[0]?.batch_name) await renameCutBatch(id, name.input.value.trim());
      const patch = {};
      if (changeTarget) Object.assign(patch, { target_min_pct: lo.input.valueAsNumber, target_max_pct: hi.input.valueAsNumber });
      if (changeHours) patch.fermentation_target_hours = hours.input.valueAsNumber;
      if ((changeTarget || changeHours) && selected.length) await updateBatchCutSettings(id, selected, patch, zone);
      for (const cut of candidateCuts()) {
        const nowIn = selectedIds.has(cut.id);
        const wasIn = originalMembership.has(cut.id);
        if (nowIn !== wasIn) await setCutBatch(cut.id, nowIn ? id : null);
      }
      await refresh();
      open(id, zone);
    }), true, SAVE_SVG);
    saveBtn.innerHTML = SAVE_SVG + 'Save edits';
    actions.append(saveBtn);
  }

  function checkbox(cut, reason = '', checked = true, detail = '') {
    const label = document.createElement('label');
    label.className = 'batch-check-row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.disabled = Boolean(reason);
    check.checked = checked && !check.disabled;
    const wrapper = document.createElement('span');
    wrapper.className = 'batch-check-text';
    const copy = document.createElement('span');
    copy.textContent = reason ? `${batchPieceLabel(cut)} · ${reason}` : batchPieceLabel(cut);
    wrapper.append(copy);
    if (detail) {
      const meta = document.createElement('small');
      meta.className = 'batch-check-detail';
      meta.textContent = detail;
      wrapper.append(meta);
    }
    label.append(check, wrapper);
    return { label, check, cut, copy };
  }

  function membership(id, zone) {
    inMain = false;
    show(id ? 'Membership' : 'Group');
    const newBatchId = id || crypto.randomUUID();
    const name = id ? null : field('Batch name', 'text');
    const parentView = mainView ? { ...mainView } : (currentView ? { ...currentView } : null);
    backStack.push(() => { if (parentView) open(parentView.id, parentView.zone, parentView.sourceZone); else dialog.close(); });
    const candidateCuts = () => getCuts().filter(cut => id ? (cut.batch_id === id || !cut.batch_id) : !cut.batch_id);
    const originalMembership = new Set(id ? members(id).map(cut => cut.id) : []);
    const selectedIds = new Set(originalMembership);

    const formContainer = document.createElement('div');
    body.append(formContainer);
    if (name) formContainer.append(name.wrapper);
    const membershipContainer = document.createElement('div');
    formContainer.append(membershipContainer);

    function renderForm() {
      membershipContainer.replaceChildren();
      const selected = [...selectedIds].map(sid => candidateCuts().find(c => c.id === sid)).filter(Boolean).sort(byPieceNumber);
      const availableAll = candidateCuts().filter(c => !selectedIds.has(c.id)).sort(byPieceNumber);
      const available = availableAll.filter(c => zoneOf(c) === zone);
      const summaryLine = document.createElement('p');
      summaryLine.className = 'sheet-meta';
      summaryLine.textContent = `${id ? 'In batch' : 'Selected'}: ${selected.length} piece${selected.length === 1 ? '' : 's'}`;
      membershipContainer.append(summaryLine);
      const btnRow = document.createElement('div');
      btnRow.className = 'action-grid';
      const addBtn = button(`Add Cuts (${availableAll.length})`, () => openPicker('add'));
      const removeBtn = button(`Remove Cuts (${selected.length})`, () => openPicker('remove'));
      if (!availableAll.length) addBtn.disabled = true;
      if (!selected.length) removeBtn.disabled = true;
      btnRow.append(addBtn, removeBtn);
      membershipContainer.append(btnRow);
      if (selected.length) {
        const list = document.createElement('div');
        list.className = 'batch-piece-list';
        let n = 1;
        for (const cut of selected) {
          const item = document.createElement('div');
          item.className = 'batch-check-row';
          const span = document.createElement('span');
          span.className = 'batch-check-text';
          span.textContent = id ? batchPieceLabel(cut) : `#${n++} · ${cut.name}`;
          item.append(span);
          list.append(item);
        }
        membershipContainer.append(list);
      }
    }

    function openPicker(mode) {
      formContainer.style.display = 'none';
      const picker = document.createElement('div');
      body.append(picker);
      const isAdd = mode === 'add';
      let showAll = false;
      const allPool = isAdd
        ? candidateCuts().filter(c => !selectedIds.has(c.id)).sort(byPieceNumber)
        : candidateCuts().filter(c => selectedIds.has(c.id)).sort(byPieceNumber);
      const checked = new Set();
      const heading = document.createElement('h3');
      heading.className = 'batch-delete-group';
      picker.append(heading);
      const filterBtn = button('View all cuts', () => { showAll = !showAll; rebuild(); });
      const list = document.createElement('div');
      list.className = 'batch-piece-list';
      picker.append(list);
      const empty = document.createElement('p');
      empty.className = 'sheet-meta';
      picker.append(empty);

      function poolFor() {
        if (!isAdd) return allPool;
        if (showAll) return allPool;
        return allPool.filter(c => zoneOf(c) === zone);
      }

      function rebuild() {
        const pool = poolFor();
        heading.textContent = isAdd ? `Available cuts (${pool.length})` : `${id ? 'In batch' : 'Selected'} (${pool.length})`;
        empty.textContent = isAdd ? 'No available cuts to add.' : 'No cuts to remove.';
        empty.hidden = pool.length !== 0;
        list.replaceChildren();
        for (const cut of pool) {
          const row = document.createElement('label');
          row.className = 'batch-check-row';
          const check = document.createElement('input');
          check.type = 'checkbox';
          const span = document.createElement('span');
          span.className = 'batch-check-text';
          const label = id ? batchPieceLabel(cut) : cut.name;
          span.textContent = isAdd && showAll && zoneOf(cut) !== zone ? label + ' · ' + (chambers[zoneOf(cut)] || zoneOf(cut)) : label;
          row.append(check, span);
          check.addEventListener('change', () => {
            if (check.checked) checked.add(cut.id); else checked.delete(cut.id);
            confirmBtn.disabled = checked.size === 0;
          });
          list.append(row);
        }
        filterBtn.textContent = showAll ? 'This chamber only' : 'View all cuts';
        filterBtn.style.display = isAdd ? '' : 'none';
      }
      rebuild();

      backStack.push(() => {
        picker.remove();
        formContainer.style.display = '';
        renderForm();
        actions.replaceChildren(saveBtn);
      });

      actions.replaceChildren();
      const backBtn = button('Back', () => {
        const fn = backStack.pop();
        if (fn) fn();
      });
      backBtn.innerHTML = BACK_SVG + backBtn.textContent;
      if (isAdd) actions.append(filterBtn);
      const confirmLabel = isAdd ? 'Add cuts' : 'Remove cuts';
      const confirmBtn = button(confirmLabel, () => {
        if (isAdd) checked.forEach(cid => selectedIds.add(cid));
        else checked.forEach(cid => selectedIds.delete(cid));
        const fn = backStack.pop();
        if (fn) fn();
      }, true);
      confirmBtn.innerHTML = CHECK_SVG + confirmBtn.textContent;
      confirmBtn.disabled = true;
      actions.append(backBtn, confirmBtn);
    }
    renderForm();
    const saveBtn = button(id ? 'Save' : 'Group', () => save(async () => {
      if (id) {
        for (const cut of candidateCuts()) {
          const nowIn = selectedIds.has(cut.id);
          const wasIn = originalMembership.has(cut.id);
          if (nowIn !== wasIn) await setCutBatch(cut.id, nowIn ? id : null);
        }
      } else {
        const ids = [...selectedIds];
        if (ids.length < 2 || !name.input.value.trim()) throw new Error('Enter a batch name and select at least two pieces.');
        await groupCutsIntoBatch(ids, name.input.value.trim(), newBatchId);
      }
      await refresh();
      dialog.close();
      notify('Saved.');
    }), true, SAVE_SVG);
    saveBtn.innerHTML = SAVE_SVG + (id ? 'Save' : 'Group');
    actions.append(saveBtn);
  }
  function move(id, source, destination = '', cutIds = null) {
    inMain = false;
    const parentView = mainView ? { ...mainView } : (currentView ? { ...currentView } : null);
    mainView = parentView;
    previousView = null;
    backStack.push(() => { if (parentView) open(parentView.id, parentView.zone, parentView.sourceZone); else dialog.close(); });
    show('Move pieces');
    const allCuts = members(id, source);
    const preselected = cutIds ? new Set(cutIds) : null;
    const cuts = destination === 'completed' && preselected
      ? allCuts.filter(cut => preselected.has(cut.id))
      : allCuts;
    const destinationField = document.createElement('select');
    destinationField.id = 'batch-move-destination-' + Math.random().toString(36).slice(2);
    destinationField.className = 'input-field';
    destinationField.setAttribute('aria-label', 'Destination chamber');
    if (!destination) destinationField.append(new Option('Choose a chamber', ''));
    for (const [zone, label] of Object.entries(chambers)) if (zone !== source) destinationField.append(new Option(label, zone));
    destinationField.value = destination;
    body.append(destinationField);
    if (window.bindChoicePicker) window.bindChoicePicker(destinationField.id, 'Destination chamber');
    const options = document.createElement('div');
    options.className = 'batch-move-options';
    body.append(options);
    let rows = [];
    let buildMove;
    let syncSelectAll = () => {};
    const submit = button('Move pieces', () => {
      const selected = rows.filter(row => row.check.checked && !row.check.disabled);
      if (!selected.length) return;
      return save(async () => {
        if ([...options.querySelectorAll('input:not(:disabled)')].some(input => !input.checkValidity())) {
          throw new Error('Check the move date, duration, and selected weights.');
        }
        await moveBatchCuts(id, selected.map(buildMove), getChambers());
        dialog.close();
        try { await refresh(); }
        catch {
          notify('Pieces moved. Refresh the workspace to see the updated chambers.');
          return;
        }
        notify(`Moved ${selected.length} of ${cuts.length} pieces to ${chambers[destinationField.value]}.`);
      }, `Moving ${selected.length} ${selected.length === 1 ? 'piece' : 'pieces'}…`);
    }, true);
    actions.append(submit);
    function updateCount() {
      const count = rows.filter(row => row.check.checked && !row.check.disabled).length;
      submit.disabled = !count || !destinationField.value;
      submit.innerHTML = destinationField.value ? `${MOVE_PIECES_SVG}Move ${count} of ${cuts.length} to ${chambers[destinationField.value]}` : `${MOVE_PIECES_SVG}Move pieces`;
      for (const row of rows) if (row.weight) {
        row.weight.disabled = !row.check.checked;
        row.weight.closest('label').hidden = !row.check.checked;
      }
      syncSelectAll();
    }
    function setup() {
      options.replaceChildren();
      const dest = destinationField.value;
      const mode = document.createElement('select');
      mode.id = 'batch-move-mode-' + Math.random().toString(36).slice(2);
      mode.className = 'input-field';
      mode.setAttribute('aria-label', 'EQ mode');
      mode.append(new Option('Mid-cure EQ', 'eq_mid_cure'), new Option('Post-cure EQ', 'eq_post_cure'));
      const date = field(dest === 'fridge' ? 'EQ due date' : 'Move date', 'date',
        dest === 'fridge' ? formatOffsetIsoDate(7) : todayIsoDate());
      date.input.required = true;
      const needsTarget = dest === 'curing' && cuts.some(cut => !isCuringReturn(cut));
      const targetMinField = needsTarget ? field('Target min loss (%)', 'number', '30') : null;
      const targetMaxField = needsTarget ? field('Target max loss (%)', 'number', '35') : null;
      if (targetMinField) { targetMinField.input.min = '0'; targetMinField.input.max = '99'; targetMinField.input.step = '0.1'; }
      if (targetMaxField) { targetMaxField.input.min = '0'; targetMaxField.input.max = '99'; targetMaxField.input.step = '0.1'; }
      const hours = field('Fermentation hours', 'number', '48');
      hours.input.min = '1';
      hours.input.step = '0.1';
      hours.input.required = true;
      const time = field('Fermentation start time', 'time', new Date().toTimeString().slice(0, 5));
      time.input.required = true;
      if (dest === 'fridge') options.append(mode, date.wrapper);
      if (dest === 'curing' || dest === 'fermentation') options.append(date.wrapper);
      if (dest === 'curing' && targetMinField && targetMaxField) options.append(targetMinField.wrapper, targetMaxField.wrapper);
      if (dest === 'fridge' && window.bindChoicePicker && !document.getElementById(mode.id + '-trigger')) window.bindChoicePicker(mode.id, 'EQ mode');
      if (dest === 'fermentation') options.append(hours.wrapper, time.wrapper);
      const list = document.createElement('div');
      options.append(list);
      function populate() {
        list.replaceChildren();
        const selectAll = document.createElement('label');
        selectAll.className = 'batch-check-row batch-select-all';
        const selectAllCheck = document.createElement('input');
        selectAllCheck.type = 'checkbox';
        const selectAllText = document.createElement('span');
        selectAllText.className = 'batch-check-text';
        selectAll.append(selectAllCheck, selectAllText);
        list.append(selectAll);
        rows = cuts.map(cut => {
          const post = dest === 'fridge' && mode.value === 'eq_post_cure';
          const reason = dest === 'completed' ? ''
            : post && !canEnterPostCureEq(cut) ? 'Below curing target'
              : cut.eq_only ? 'EQ only' : '';
          const reached = dest === 'completed' && completedTargetReached(cut, source);
          const detail = movePieceDetail(cut, source);
          const eligible = dest === 'completed' ? reached : !reason;
          const initialChecked = preselected ? preselected.has(cut.id) : eligible;
          const row = checkbox(cut, reason, initialChecked, detail, reached);
          row.eligible = eligible;
          row.check.addEventListener('change', updateCount);
          list.append(row.label);
          if ((dest === 'curing' && !isCuringReturn(cut) || dest === 'fermentation') && !reason) {
            const initial = cut.zone === 'fermentation' && dest === 'curing' ? Number(cut.start_weight_g) : 0;
            const value = initial || getLatestCutWeight(cut, cut.logs);
            const weight = field(`${batchPieceLabel(cut)} · ${dest === 'curing' ? 'Hang weight (g)' : 'Entry weight (g)'}`, 'number', value > 0 ? value : '');
            weight.input.min = '0.1';
            weight.input.step = '0.1';
            weight.input.required = true;
            row.weight = weight.input;
            list.append(weight.wrapper);
          }
          return row;
        });
        const enabledRows = () => rows.filter(row => !row.check.disabled);
        const eligibleRows = () => enabledRows().filter(row => row.eligible);
        syncSelectAll = () => {
          const enabled = enabledRows();
          const eligible = eligibleRows();
          const allChecked = enabled.length > 0 && enabled.every(row => row.check.checked);
          const eligibleChecked = eligible.length > 0 && eligible.every(row => row.check.checked);
          const threeStep = eligible.length > 0 && eligible.length < enabled.length;
          const stateValue = allChecked ? 'all' : threeStep && eligibleChecked ? 'eligible' : 'none';
          selectAll.dataset.state = stateValue;
          selectAllCheck.disabled = !enabled.length || !destinationField.value;
          selectAllCheck.checked = stateValue !== 'none';
          selectAllText.textContent = stateValue === 'all' ? 'Clear all' : stateValue === 'eligible' || !threeStep ? 'Select all' : 'Select eligible';
        };
        selectAllCheck.addEventListener('click', () => {
          const enabled = enabledRows();
          if (!enabled.length || !destinationField.value) return;
          const eligible = eligibleRows();
          const threeStep = eligible.length > 0 && eligible.length < enabled.length;
          const stateValue = selectAll.dataset.state;
          if (stateValue === 'all') {
            rows.forEach(row => { row.check.checked = false; });
          } else if (stateValue === 'none' && threeStep) {
            const chosen = new Set(eligible);
            rows.forEach(row => { row.check.checked = chosen.has(row) && !row.check.disabled; });
          } else {
            enabled.forEach(row => { row.check.checked = true; });
          }
          updateCount();
        });
        updateCount();
      }
      mode.addEventListener('change', populate);
      buildMove = ({ cut, weight }) => {
        if (dest === 'completed') return { cut, destination: dest };
        if (dest === 'fridge') {
          if (date.input.value < todayIsoDate()) throw new Error('The EQ due date must be today or later.');
          return { cut, destination: dest, mode: mode.value, readyDate: date.input.value };
        }
        const batchMin = targetMinField?.input.value;
        const batchMax = targetMaxField?.input.value;
        return {
          cut, destination: dest, hangWeightG: weight?.value, hangDate: date.input.value,
          targetMinPct: (batchMin !== '' && batchMin != null) ? Number(batchMin) : (cut.target_min_pct || 30),
          targetMaxPct: (batchMax !== '' && batchMax != null) ? Number(batchMax) : (cut.target_max_pct || 35),
          fermentationTargetHours: Number(hours.input.value), fermentationStartTime: time.input.value,
        };
      };
      populate();
    }
    destinationField.addEventListener('change', setup);
    setup();
  }

  function confirmAdd(cut, id, zone) {
    inMain = false;
    const batch = members(id, zone)[0];
    if (!batch || cut.batch_id || busy) return;
    show('Add piece?');
    const message = document.createElement('p');
    message.textContent = `Add ${cut.name} to ${batch.batch_name || 'this group'}?`;
    body.append(message);
    actions.append(button('Cancel', () => open(id, zone)), button('Add', () => save(async () => {
      await setCutBatch(cut.id, id);
      dialog.close();
      try { await refresh(); }
      catch {
        notify('Piece added. Refresh the workspace to see the updated batch.');
        return;
      }
      notify('Piece added to batch.');
    }), true));
  }

  return { open, move, weigh, confirmAdd, deletePieces, group: zone => membership(null, zone) };
}
