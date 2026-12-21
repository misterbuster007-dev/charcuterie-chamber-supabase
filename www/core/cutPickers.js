import { canEnterPostCureEq } from './curingMath.js?v=batch-summary-1';
import { CUT_ARTWORK_OPTIONS, CUT_PRESET_GROUPS, getCutArtwork, getExplicitCutArtwork } from './cutArtwork.js?v=chamber-summary';
import { cutArtworkUrl } from './cutCards.js?v=cut-cards-1';

export function setCutPickerLabel(triggerId, label) {
  document.getElementById(triggerId).firstElementChild.textContent = label;
}

export function setCutShape(form, value, artwork = getExplicitCutArtwork(value)) {
  document.getElementById(`${form}-cut-shape`).value = value;
  const label = CUT_ARTWORK_OPTIONS.find(option => option.artwork === artwork)?.label || 'Automatic';
  setCutPickerLabel(`${form}-cut-shape-trigger`, label);
}

export function syncChoicePicker(selectId) {
  const select = document.getElementById(selectId);
  setCutPickerLabel(`${selectId}-trigger`, select.selectedOptions[0]?.textContent.trim() || 'Choose');
}

export function bindCutPickers({ state, recipeTools, bindDialogBackdrop, openPullModalForCut, openPrepHangModalForCut }) {
  const picker = document.getElementById('cut-picker');
  const list = document.getElementById('cut-picker-options');

  bindDialogBackdrop(picker);

  function bindPicker(triggerId, groups, onSelect) {
    document.getElementById(triggerId).addEventListener('click', () => {
      list.replaceChildren();
      for (const [, options] of groups()) {
        const group = document.createElement('section');
        const card = document.createElement('div');
        card.className = 'cut-picker-card';
        for (const option of options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'cut-picker-row' + (option.selected ? ' is-selected' : '');
          const left = document.createElement('span');
          left.className = 'cut-picker-row-label';
          if (option.artwork) {
            const image = document.createElement('img');
            image.src = cutArtworkUrl(option.artwork);
            image.alt = '';
            image.className = 'cut-picker-row-art';
            left.append(image);
          }
          const text = document.createElement('span');
          text.className = 'cut-picker-row-text';
          text.textContent = option.label;
          left.append(text);
          button.append(left);
          const ring = document.createElement('span');
          ring.className = 'cut-picker-row-ring';
          const dot = document.createElement('span');
          dot.className = 'cut-picker-row-dot';
          ring.append(dot);
          button.append(ring);
          button.addEventListener('click', () => {
            onSelect(option);
            picker.close();
          });
          card.append(button);
        }
        group.append(card);
        list.append(group);
      }
      list.scrollTop = 0;
      picker.showModal();
    });
  }

  bindPicker('btn-sheet-move-chamber', () => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    const options = [{ label: 'Mid-cure EQ', value: 'eq_mid_cure' }];
    if (canEnterPostCureEq(cut)) options.push({ label: 'Post-cure EQ', value: 'eq_post_cure' });
    if (cut?.status === 'completed' || cut?.zone === 'fermentation') options.push({ label: 'Curing Chamber', value: 'curing' });
    if (cut?.status === 'completed' || cut?.zone !== 'fermentation') options.push({ label: 'Fermentation Chamber', value: 'fermentation' });
    return [['', options]];
  }, ({ value }) => {
    const cut = state.cuts.find(item => item.id === state.selectedCutId);
    if (!cut) return;
    if (value.startsWith('eq_')) openPullModalForCut(cut, value, { equalizationOnly: true, lockMode: true });
    else openPrepHangModalForCut(cut, value);
  });

  function bindChoicePicker(selectId) {
    const select = document.getElementById(selectId);
    const trigger = document.createElement('button');
    trigger.id = `${selectId}-trigger`;
    trigger.type = 'button';
    trigger.className = 'input-field cut-picker-trigger cut-picker-trigger--centered';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.append(document.createElement('span'));
    select.after(trigger);
    select.classList.add('hidden');
    const label = select.closest('label');
    if (label) label.htmlFor = trigger.id;
    syncChoicePicker(selectId);

    bindPicker(trigger.id, () => {
      const options = Array.from(select.options)
        .filter(option => !option.disabled && !option.hidden && option.value !== '')
        .map(option => ({ label: option.textContent.trim(), value: option.value, selected: option.value === select.value }));
      return [['', options]];
    }, (option) => {
      select.value = option.value;
      syncChoicePicker(selectId);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  const nameInput = document.getElementById('new-cut-name');
  const presetGroups = [
    ['', [{ label: 'Custom cut', value: '' }]],
    ...CUT_PRESET_GROUPS.map(([label, entries]) => [
      label,
      entries.map(([name, category]) => ({
        label: name, value: name, artwork: getCutArtwork(category, name).artwork,
      })),
    ]),
  ];
  bindPicker('new-cut-preset', () => presetGroups, (option) => {
    setCutPickerLabel('new-cut-preset', option.label);
    recipeTools.setPreset(option.value);
    if (!option.value) return;
    nameInput.value = option.value;
    setCutShape('new', `artwork:${option.artwork}`);
    const preset = CUT_PRESET_GROUPS.flatMap(([, cuts]) => cuts).find(([name]) => name === option.value);
    const zone = document.getElementById('new-cut-zone');
    if (preset?.[1] === 'salami') zone.value = 'fermentation';
    syncChoicePicker(zone.id);
    zone.dispatchEvent(new Event('change'));
  });
  const shapeGroups = [
    ['', [{ label: 'Automatic from cut name', value: '' }]],
    ['Artwork', CUT_ARTWORK_OPTIONS],
  ];
  bindPicker('new-cut-shape-trigger', () => shapeGroups, (option) => {
    setCutShape('new', option.value);
    setCutPickerLabel('new-cut-preset', 'Custom cut');
  });
  bindPicker('edit-cut-shape-trigger', () => shapeGroups, (option) => {
    setCutShape('edit', option.value);
  });
  nameInput.addEventListener('input', () => setCutPickerLabel('new-cut-preset', 'Custom cut'));
  bindChoicePicker('new-cut-zone');
  bindChoicePicker('new-cure-method');
  bindChoicePicker('prep-hang-zone');
  bindChoicePicker('pull-mode');
  bindChoicePicker('recipe-zone');
  bindChoicePicker('recipe-artwork');
  bindChoicePicker('recipe-cure-method');
  bindChoicePicker('edit-post-cure-mode');
  bindChoicePicker('chamber-settings-zone');
  bindChoicePicker('chamber-settings-source');
  bindChoicePicker('chamber-settings-temperature-sensor');
  bindChoicePicker('chamber-settings-humidity-sensor');
  window.syncChoicePicker = syncChoicePicker;
  window.bindChoicePicker = bindChoicePicker;
}
