import { addBatchWeightLogs, completeCut, groupCutsIntoBatch, hangFridgeCutInChamber, pullCutToFridge, renameCutBatch, setCutBatch, updateCut } from './api.js?v=batch-mode';
import { canEnterPostCureEq, formatOffsetIsoDate, getLatestCutWeight, isCuringReturn, todayIsoDate } from './curingMath.js?v=batch-mode';

const chambers = { fridge: 'EQ Fridge', fermentation: 'Fermentation', curing: 'Curing', completed: 'Completed' };
const zoneOf = cut => cut.status === 'completed' ? 'completed' : cut.zone;

export function bindBatchView({ getCuts, getChambers, refresh, openCut, notify }) {
  const dialog = document.getElementById('batch-dialog');
  const title = document.getElementById('batch-title');
  const body = document.getElementById('batch-body');
  const actions = document.getElementById('batch-actions');
  const status = document.getElementById('batch-status');
  const closeButton = document.getElementById('batch-close');
  let busy = false;
  const members = (id, zone) => getCuts().filter(cut => cut.batch_id === id && (!zone || zoneOf(cut) === zone));

  function button(label, click, primary = false) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = primary ? 'btn-primary' : 'btn-secondary';
    node.textContent = label;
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
    if (!dialog.open) dialog.showModal();
  }

  async function save(work) {
    if (busy) return;
    busy = true;
    closeButton.disabled = true;
    body.inert = actions.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    status.textContent = '';
    try { await work(); }
    catch (error) { status.textContent = error.message || 'Could not save changes.'; }
    finally {
      busy = false;
      closeButton.disabled = false;
      body.inert = actions.inert = false;
      dialog.removeAttribute('aria-busy');
    }
  }
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });

  function open(id, zone) {
    const all = members(id);
    const cuts = members(id, zone);
    show(all[0]?.batch_name || 'Batch');
    if (zone) body.append(chambers[zone] || zone);
    const list = document.createElement('div');
    list.className = 'batch-piece-list';
    for (const cut of cuts) {
      const grams = getLatestCutWeight(cut, cut.logs);
      list.append(button(`${cut.name} · ${grams > 0 ? grams + ' g' : 'No weight'}${zone ? '' : ' · ' + chambers[zoneOf(cut)]}`, () => {
        if (busy) return;
        dialog.close();
        openCut(cut);
      }));
    }
    body.append(list);
    if (zone && cuts.length !== all.length) actions.append(button(`All ${all.length} pieces`, () => open(id)));
    if (cuts.some(cut => zoneOf(cut) === 'curing')) actions.append(button('Log batch weigh-in', () => weigh(id, zone), true));
    if (zone && cuts.length) actions.append(button('Move pieces', () => move(id, zone)));
    if (all.length) actions.append(button('Edit batch', () => edit(id, zone)));
  }

  function weigh(id, zone) {
    show('Log batch weigh-in');
    const date = field('Weigh-in date', 'date', todayIsoDate());
    body.append(date.wrapper);
    const weights = members(id, zone).filter(cut => zoneOf(cut) === 'curing').map(cut => {
      const last = getLatestCutWeight(cut, cut.logs);
      const { wrapper, input } = field(`${cut.name}${last > 0 ? ' · Last ' + last + ' g' : ''}`, 'number');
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
      open(id, zone);
      notify(`Saved ${values.length} weigh-in${values.length === 1 ? '' : 's'}.`);
    }), true);
    function updateCount() {
      const count = weights.filter(row => row.input.value !== '').length;
      submit.disabled = count === 0;
      submit.textContent = count ? `Save ${count} weigh-in${count === 1 ? '' : 's'}` : 'Save weigh-ins';
    }
    weights.forEach(row => row.input.addEventListener('input', updateCount));
    updateCount();
    actions.append(button('Back', () => open(id, zone)), submit);
  }

  function edit(id, zone) {
    show('Edit batch');
    const all = members(id);
    const name = field('Batch name', 'text', all[0]?.batch_name);
    body.append(name.wrapper);
    const lo = field('Minimum loss (%)', 'number');
    const hi = field('Maximum loss (%)', 'number');
    for (const { input } of [lo, hi]) { input.min = '0'; input.max = '99'; input.step = '0.1'; }
    body.append(lo.wrapper, hi.wrapper);
    const boxes = all.map(cut => checkbox(cut, zoneOf(cut) === 'completed' ? 'Completed' : '', false));
    body.append(...boxes.map(row => row.label));
    actions.append(button('Back', () => open(id, zone)), button('Save edits', () => save(async () => {
      if (!name.input.value.trim()) throw new Error('Enter a batch name.');
      const selected = boxes.filter(row => row.check.checked && !row.check.disabled);
      const changeTarget = lo.input.value !== '' || hi.input.value !== '';
      if (changeTarget && (!selected.length || lo.input.value === '' || hi.input.value === '' || !lo.input.checkValidity() || !hi.input.checkValidity() || Number(lo.input.value) > Number(hi.input.value))) {
        throw new Error('Select pieces and enter a valid target range.');
      }
      await renameCutBatch(id, name.input.value.trim());
      if (changeTarget) for (const { cut } of selected) {
        await updateCut(cut.id, { target_min_pct: Number(lo.input.value), target_max_pct: Number(hi.input.value) });
      }
      await refresh();
      open(id, zone);
    }), true), button('Change membership', () => membership(id, zone)));
  }

  function checkbox(cut, reason = '', checked = true) {
    const label = document.createElement('label');
    label.className = 'batch-check-row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.disabled = Boolean(reason);
    check.checked = checked && !check.disabled;
    const copy = document.createElement('span');
    copy.textContent = reason ? `${cut.name} · ${reason}` : cut.name;
    label.append(check, copy);
    return { label, check, cut };
  }

  function membership(id, zone) {
    show(id ? 'Batch membership' : 'Group into batch');
    const newBatchId = id || crypto.randomUUID();
    const name = id ? null : field('Batch name', 'text');
    if (name) body.append(name.wrapper);
    const rows = getCuts().filter(cut => id
      ? cut.batch_id === id || (!cut.batch_id && (!zone || zoneOf(cut) === zone))
      : !cut.batch_id && zoneOf(cut) === zone
    ).map(cut => checkbox(cut, '', Boolean(id && cut.batch_id === id)));
    body.append(...rows.map(row => row.label));
    if (id) actions.append(button('Back', () => open(id, zone)));
    actions.append(button('Save batch', () => save(async () => {
      if (id) {
        for (const { cut, check } of rows) {
          if (check.checked !== (cut.batch_id === id)) await setCutBatch(cut.id, check.checked ? id : null);
        }
      } else {
        const ids = rows.filter(row => row.check.checked).map(row => row.cut.id);
        if (ids.length < 2 || !name.input.value.trim()) throw new Error('Enter a batch name and select at least two pieces.');
        await groupCutsIntoBatch(ids, name.input.value.trim(), newBatchId);
      }
      await refresh();
      dialog.close();
      notify('Batch saved.');
    }), true));
  }

  function move(id, source, destination = '') {
    show('Move pieces');
    const cuts = members(id, source);
    const destinationField = document.createElement('select');
    destinationField.className = 'input-field';
    destinationField.setAttribute('aria-label', 'Destination chamber');
    if (!destination) destinationField.append(new Option('Choose a chamber', ''));
    for (const [zone, label] of Object.entries(chambers)) if (zone !== source) destinationField.append(new Option(label, zone));
    destinationField.value = destination;
    body.append(destinationField);
    const options = document.createElement('div');
    options.className = 'batch-move-options';
    body.append(options);
    let rows = [];
    let moveOne;
    const submit = button('Move pieces', () => save(async () => {
      const selected = rows.filter(row => row.check.checked && !row.check.disabled);
      if (!selected.length) return;
      if ([...options.querySelectorAll('input:not(:disabled)')].some(input => !input.checkValidity())) {
        throw new Error('Check the move date, duration, and selected weights.');
      }
      const errors = [];
      let moved = 0;
      for (const row of selected) {
        try { await moveOne(row); moved++; }
        catch (error) { errors.push(`${row.cut.name}: ${error.message}`); }
      }
      await refresh();
      if (errors.length) {
        move(id, source, destinationField.value);
        throw new Error(`Moved ${moved} of ${selected.length}. ${errors.join(' ')}`);
      }
      dialog.close();
      notify(`Moved ${moved} of ${cuts.length} pieces to ${chambers[destinationField.value]}.`);
    }), true);
    const toggleAll = button('Select all eligible', () => {
      const available = rows.filter(row => !row.check.disabled);
      const select = available.some(row => !row.check.checked);
      available.forEach(row => { row.check.checked = select; });
      updateCount();
    });
    actions.append(button('Cancel', () => { if (!busy) dialog.close(); }), toggleAll, submit);
    function updateCount() {
      const count = rows.filter(row => row.check.checked && !row.check.disabled).length;
      const eligible = rows.filter(row => !row.check.disabled).length;
      toggleAll.disabled = !eligible || !destinationField.value;
      toggleAll.textContent = count && count === eligible ? 'Clear selection' : 'Select all eligible';
      submit.disabled = !count || !destinationField.value;
      submit.textContent = destinationField.value ? `Move ${count} of ${cuts.length} to ${chambers[destinationField.value]}` : 'Move pieces';
      for (const row of rows) if (row.weight) {
        row.weight.disabled = !row.check.checked;
        row.weight.closest('label').hidden = !row.check.checked;
      }
    }
    function setup() {
      options.replaceChildren();
      const dest = destinationField.value;
      const mode = document.createElement('select');
      mode.className = 'input-field';
      mode.setAttribute('aria-label', 'EQ mode');
      mode.append(new Option('Mid-cure EQ', 'eq_mid_cure'), new Option('Post-cure EQ', 'eq_post_cure'));
      const date = field(dest === 'fridge' ? 'EQ due date' : 'Move date', 'date',
        dest === 'fridge' ? formatOffsetIsoDate(7) : todayIsoDate());
      date.input.required = true;
      const hours = field('Fermentation hours', 'number', '48');
      hours.input.min = '1';
      hours.input.step = '0.1';
      hours.input.required = true;
      const time = field('Fermentation start time', 'time', new Date().toTimeString().slice(0, 5));
      time.input.required = true;
      if (dest === 'fridge') options.append(mode, date.wrapper);
      if (dest === 'curing' || dest === 'fermentation') options.append(date.wrapper);
      if (dest === 'fermentation') options.append(hours.wrapper, time.wrapper);
      const list = document.createElement('div');
      options.append(list);
      function populate() {
        list.replaceChildren();
        rows = cuts.map(cut => {
          const post = dest === 'fridge' && mode.value === 'eq_post_cure';
          const reason = post && !canEnterPostCureEq(cut) ? 'Below curing target'
            : cut.eq_only && dest !== 'completed' ? 'EQ only' : '';
          const row = checkbox(cut, reason, false);
          row.check.addEventListener('change', updateCount);
          list.append(row.label);
          if ((dest === 'curing' && !isCuringReturn(cut) || dest === 'fermentation') && !reason) {
            const initial = cut.zone === 'fermentation' && dest === 'curing' ? Number(cut.start_weight_g) : 0;
            const value = initial || getLatestCutWeight(cut, cut.logs);
            const weight = field(`${cut.name} · ${dest === 'curing' ? 'Hang weight (g)' : 'Entry weight (g)'}`, 'number', value > 0 ? value : '');
            weight.input.min = '0.1';
            weight.input.step = '0.1';
            weight.input.required = true;
            row.weight = weight.input;
            list.append(weight.wrapper);
          }
          return row;
        });
        updateCount();
      }
      mode.addEventListener('change', populate);
      moveOne = ({ cut, weight }) => {
        if (dest === 'completed') return completeCut(cut);
        if (dest === 'fridge') {
          if (date.input.value < todayIsoDate()) throw new Error('The EQ due date must be today or later.');
          return pullCutToFridge(cut, { mode: mode.value, readyDate: date.input.value }, getChambers());
        }
        return hangFridgeCutInChamber(cut, {
          zone: dest, hangWeightG: weight?.value, hangDate: date.input.value,
          targetMinPct: cut.target_min_pct, targetMaxPct: cut.target_max_pct,
          fermentationTargetHours: Number(hours.input.value), fermentationStartTime: time.input.value,
        }, getChambers());
      };
      populate();
    }
    destinationField.addEventListener('change', setup);
    setup();
  }

  return { open, move, group: zone => membership(null, zone) };
}
