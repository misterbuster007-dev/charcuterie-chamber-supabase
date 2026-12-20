import { supabase } from './supabaseClient.js';
import { CUT_ARTWORK_OPTIONS, CUT_PRESET_GROUPS, getCutArtwork } from './cutArtwork.js';
import { computeEquilibriumCureGrams } from './curingMath.js';
import { RECIPE_CATALOG } from './recipeCatalog.js?v=full-recipe-catalog';

const zones = { fridge: 'EQ Fridge', curing: 'Curing Chamber', fermentation: 'Fermentation Chamber' };
const calculatorTitles = { eq: 'EQ cure calculator', target: 'Target weight calculator' };
const formatNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

export function scaleRecipe(recipe, meatWeight) {
  const ratio = Number(meatWeight) / Number(recipe.base_weight_g);
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('Enter a meat weight greater than zero.');
  return recipe.ingredients.map(item => ({
    ...item, amount: Number((Number(item.amount) * ratio).toPrecision(10)),
  }));
}

export function targetWeightRange(weight, minLoss, maxLoss) {
  if (![weight, minLoss, maxLoss].every(Number.isFinite) || weight <= 0 || minLoss < 0 || maxLoss >= 100 || maxLoss < minLoss) {
    throw new Error('Enter a weight and a valid minimum and maximum loss percentage.');
  }
  return [weight * (1 - maxLoss / 100), weight * (1 - minLoss / 100)];
}

function showIngredients(container, ingredients) {
  container.replaceChildren();
  for (const ingredient of ingredients) {
    const row = document.createElement('li');
    row.textContent = `${formatNumber.format(ingredient.amount)} ${ingredient.unit} ${ingredient.name}`;
    container.append(row);
  }
}

export function bindRecipeTools({ getUserId, getDraft, applyRecipe, syncPicker }) {
  const field = id => document.getElementById(id);
  const tools = field('tools-menu');
  const recipesDialog = field('recipes-dialog');
  const detail = field('recipe-detail');
  const detailWeight = field('recipe-detail-weight');
  const applyButton = field('recipe-detail-apply');
  const editor = field('recipe-editor');
  const calculator = field('recipe-calculator');
  const eqForm = calculator.querySelector('[data-calculator="eq"]');
  const snapshot = field('recipe-snapshot-dialog');
  const recipeForm = field('recipe-form');
  const recipeList = field('recipe-list');
  const editorStatus = field('recipe-editor-status');
  const ingredientRows = field('recipe-ingredient-rows');
  const calculatorStatus = field('calculator-status');
  const draftPreview = field('new-recipe-preview');
  let recipes = [];
  let selected = null;
  let editing = null;
  let eqIngredients = [];
  let deleting = false;
  let preset = '';
  let viewingRecipe = null;

  function showRegion(region) {
    const eu = region === 'eu';
    field('recipe-us').setAttribute('aria-pressed', String(!eu));
    field('recipe-eu').setAttribute('aria-pressed', String(eu));
    field('recipe-region-note').textContent = eu
      ? 'EU limits vary by product and may be expressed as nitrite ion. Recipe quantities stay as published.'
      : 'US limits vary by product and curing method. Recipe quantities stay as published.';
    field('recipe-region-link').href = eu
      ? 'https://eur-lex.europa.eu/eli/reg/2023/2108/oj'
      : 'https://www.ecfr.gov/current/title-9/section-424.21';
  }

  function renderDetail() {
    if (!viewingRecipe) return;
    const weight = detailWeight.valueAsNumber;
    const valid = detailWeight.validity.valid && weight > 0;
    showIngredients(field('recipe-detail-ingredients'), valid ? scaleRecipe(viewingRecipe, weight) : []);
    applyButton.disabled = !valid;
  }

  function openDetail(recipe) {
    viewingRecipe = recipe;
    field('recipe-detail-title').textContent = recipe.name;
    field('recipe-detail-method').textContent = recipe.method || '';
    const fat = field('recipe-detail-fat');
    fat.hidden = !recipe.backFatPct;
    fat.textContent = recipe.backFatPct ? `Added back fat · ${recipe.backFatPct}% of batch weight` : '';
    const source = field('recipe-detail-source');
    source.hidden = !recipe.source;
    if (recipe.source) source.href = recipe.source;
    field('recipe-region').hidden = !recipe.source;
    detailWeight.value = getDraft().weight || recipe.base_weight_g;
    renderDetail();
    detail.showModal();
    window.onboarding?.lessonEvent?.('recipeDetail');
  }

  function browse(cut = '') {
    if (!recipesDialog.open) recipesDialog.showModal();
    window.onboarding?.lessonEvent?.('recipeBrowse');
    field('recipe-new').hidden = true;
    field('recipe-cuts').hidden = !cut;
    field('recipe-personal').hidden = Boolean(cut);
    field('recipes-title').textContent = cut || 'Choose a cut';
    recipeList.replaceChildren();
    if (cut) {
      const entries = RECIPE_CATALOG.filter(recipe => recipe.presets.includes(cut));
      if (!entries.length) recipeList.textContent = 'No published recipe in the app for this cut yet.';
      for (const recipe of entries) recipeList.append(button(recipe.name, () => openDetail(recipe)));
      return;
    }
    for (const [label, cuts] of CUT_PRESET_GROUPS) {
      const heading = document.createElement('h3');
      heading.textContent = label;
      const grid = document.createElement('div');
      grid.className = 'recipe-preset-grid';
      for (const [name, category] of cuts) {
        const entry = button(name, () => browse(name));
        const image = document.createElement('img');
        image.src = `./cuts/${getCutArtwork(category, name).artwork}.svg`;
        image.alt = '';
        image.loading = 'lazy';
        entry.prepend(image);
        grid.append(entry);
      }
      recipeList.append(heading, grid);
    }
  }

  detailWeight.addEventListener('input', renderDetail);
  eqForm.addEventListener('input', () => {
    eqIngredients = [];
    field('calculator-copy').hidden = true;
    field('calculator-output').replaceChildren();
    calculatorStatus.textContent = '';
  });
  field('calculator-convert').addEventListener('click', () => {
    const ppm = eqForm.elements.namedItem('ppm');
    const strength = eqForm.elements.namedItem('strength');
    if (!ppm.validity.valid || !strength.validity.valid || !(ppm.valueAsNumber >= 0) || !(strength.valueAsNumber > 0)) {
      calculatorStatus.textContent = 'Enter a recipe target and the sodium nitrite percentage printed on your curing mix.';
      return;
    }
    const basis = eqForm.elements.namedItem('ppm-basis').value;
    const sodiumNitritePpm = ppm.valueAsNumber * (basis === 'ion' ? 69 / 46 : 1);
    const curePct = sodiumNitritePpm / (100 * strength.valueAsNumber);
    if (curePct > 100) {
      calculatorStatus.textContent = 'Check the target and mix strength. The calculated percentage exceeds 100%.';
      return;
    }
    eqForm.elements.namedItem('cure').value = Number(curePct.toPrecision(8));
    eqForm.dispatchEvent(new Event('input'));
    calculatorStatus.textContent = `Curing mix set to ${formatNumber.format(curePct)}%. Enter the batch weight and tap Calculate.`;
  });
  field('recipe-detail-back').addEventListener('click', () => detail.close());
  field('recipe-us').addEventListener('click', () => showRegion('us'));
  field('recipe-eu').addEventListener('click', () => showRegion('eu'));
  showRegion('us');
  applyButton.addEventListener('click', () => {
    if (applyButton.disabled || !viewingRecipe) return;
    const recipe = viewingRecipe;
    detail.close();
    recipesDialog.close();
    applyRecipe(recipe, detailWeight.valueAsNumber);
    selected = recipe;
    renderDraft();
    window.onboarding?.lessonEvent?.('recipeApplied');
  });
  recipesDialog.addEventListener('close', () => window.onboarding?.lessonEvent?.('recipeClosed'));
  detail.addEventListener('close', () => window.onboarding?.lessonEvent?.('recipeDetailClosed'));

  for (const option of CUT_ARTWORK_OPTIONS) {
    field('recipe-artwork').add(new Option(option.label, option.value));
  }

  async function loadRecipes() {
    const userId = getUserId();
    if (!userId) return [];
    const { data, error } = await supabase.from('recipes').select('*').eq('user_id', userId).order('name');
    if (error) throw error;
    if (getUserId() !== userId) return [];
    recipes = data || [];
    return recipes;
  }

  function button(label, onClick, className = 'btn-secondary') {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.addEventListener('click', onClick);
    return element;
  }

  function renderRecipes() {
    recipeList.replaceChildren();
    if (!recipes.length) {
      recipeList.textContent = 'No recipes yet.';
      return;
    }
    for (const recipe of recipes) {
      const card = document.createElement('section');
      card.className = 'card-box recipe-list-item';
      const title = document.createElement('strong');
      title.textContent = recipe.name;
      const detail = document.createElement('p');
      detail.className = 'sheet-meta';
      detail.textContent = `${zones[recipe.starting_zone]} · ${recipe.ingredients.length} ingredients`;
      const actions = document.createElement('div');
      actions.className = 'recipe-actions';
      const openRecipeBtn = button('Open recipe', () => openDetail(recipe), 'btn-primary');
      openRecipeBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>Open recipe';
      actions.append(openRecipeBtn,
        button('Edit', () => openEditor(recipe)));
      card.append(title, detail, actions);
      recipeList.append(card);
    }
  }

  async function openRecipes() {
    if (tools.open) tools.close();
    field('recipes-title').textContent = 'My recipes';
    field('recipe-new').hidden = false;
    field('recipe-cuts').hidden = false;
    field('recipe-personal').hidden = true;
    recipeList.textContent = 'Loading recipes…';
    if (!recipesDialog.open) recipesDialog.showModal();
    try {
      await loadRecipes();
      if (recipesDialog.open && !field('recipe-new').hidden && getUserId()) renderRecipes();
    } catch (error) {
      if (!field('recipe-new').hidden) recipeList.textContent = error.message || 'Could not load recipes.';
    }
  }

  function addIngredient(item = {}) {
    const row = field('recipe-ingredient-template').content.firstElementChild.cloneNode(true);
    row.querySelector('[name="ingredientName"]').value = item.name ?? '';
    row.querySelector('[name="ingredientAmount"]').value = item.amount ?? '';
    row.querySelector('[name="ingredientUnit"]').value = item.unit ?? 'g';
    row.querySelector('button').addEventListener('click', () => row.remove());
    ingredientRows.append(row);
    return row;
  }

  function updateDurationFields() {
    const zone = recipeForm.elements.namedItem('starting_zone').value;
    for (const [name, requiredZone] of [['eq_days', 'fridge'], ['fermentation_hours', 'fermentation']]) {
      const input = recipeForm.elements.namedItem(name);
      input.disabled = zone !== requiredZone;
      input.required = !input.disabled;
      input.closest('label').classList.toggle('hidden', input.disabled);
    }
  }
  field('recipe-zone').addEventListener('change', updateDurationFields);

  function openEditor(recipe) {
    editing = recipe?.id || null;
    deleting = false;
    field('recipe-delete').textContent = 'Delete recipe';
    field('recipe-delete').hidden = !editing;
    field('recipe-delete').disabled = false;
    field('recipe-editor-title').textContent = editing ? 'Edit recipe' : 'New recipe';
    editorStatus.textContent = '';
    recipeForm.reset();
    ingredientRows.replaceChildren();
    if (recipe) {
      for (const key of ['name', 'cut_type', 'starting_zone', 'cure_method', 'base_weight_g',
        'target_min_pct', 'target_max_pct', 'eq_days', 'fermentation_hours', 'method']) {
        recipeForm.elements.namedItem(key).value = recipe[key] ?? '';
      }
      for (const ingredient of recipe.ingredients) addIngredient(ingredient);
    }
    for (const id of ['recipe-artwork', 'recipe-zone', 'recipe-cure-method']) syncPicker(id);
    updateDurationFields();
    editor.showModal();
  }

  field('recipe-add-ingredient').addEventListener('click', () => {
    if (ingredientRows.childElementCount >= 40) return;
    addIngredient().querySelector('input').focus();
  });
  field('recipe-new').addEventListener('click', () => openEditor(null));

  recipeForm.addEventListener('submit', async event => {
    event.preventDefault();
    const userId = getUserId();
    if (!userId) return;
    const data = new FormData(recipeForm);
    const text = key => String(data.get(key) || '').trim();
    const value = key => Number(data.get(key));
    const row = {
      user_id: userId, name: text('name'), cut_type: text('cut_type'), starting_zone: text('starting_zone'),
      cure_method: text('cure_method'), base_weight_g: value('base_weight_g'), target_min_pct: value('target_min_pct'),
      target_max_pct: value('target_max_pct'), eq_days: value('eq_days') || 7, fermentation_hours: value('fermentation_hours'),
      method: text('method'), updated_at: new Date().toISOString(),
      ingredients: [...ingredientRows.children].map(element => ({
        name: element.querySelector('[name="ingredientName"]').value.trim(),
        amount: Number(element.querySelector('[name="ingredientAmount"]').value),
        unit: element.querySelector('[name="ingredientUnit"]').value.trim(),
      })),
    };
    if (!row.name || row.target_min_pct > row.target_max_pct ||
        row.ingredients.some(item => !item.name || !item.unit || !Number.isFinite(item.amount) || item.amount <= 0)) {
      editorStatus.textContent = 'Check the recipe name, loss range, and ingredient quantities.';
      return;
    }
    const save = field('recipe-save');
    save.disabled = true;
    try {
      const operation = editing ? supabase.from('recipes').update(row).eq('id', editing).eq('user_id', userId)
        : supabase.from('recipes').insert(row);
      const { error } = await operation.select('id').single();
      if (error) throw error;
      if (getUserId() !== userId) return;
      editor.close();
      await openRecipes();
    } catch (error) {
      editorStatus.textContent = error.message || 'Could not save your recipe.';
    } finally {
      save.disabled = false;
    }
  });

  field('recipe-delete').addEventListener('click', async event => {
    const userId = getUserId();
    if (!userId || !editing) return;
    if (!deleting) {
      deleting = true;
      event.target.textContent = 'Confirm delete';
      editorStatus.textContent = 'Existing cuts keep their saved recipe copies.';
      return;
    }
    const remove = field('recipe-delete');
    remove.disabled = true;
    try {
      const { error } = await supabase.from('recipes').delete().eq('id', editing).eq('user_id', userId);
      if (error) throw error;
      if (getUserId() === userId) {
        editor.close();
        await openRecipes();
      }
    } catch (error) {
      editorStatus.textContent = error.message || 'Could not delete the recipe.';
    } finally {
      remove.disabled = false;
    }
  });

  function openCalculator(type) {
    tools.close();
    field('calculator-title').textContent = calculatorTitles[type];
    calculatorStatus.textContent = '';
    field('calculator-output').replaceChildren();
    const draft = getDraft();
    eqIngredients = [];
    field('calculator-copy').hidden = true;
    for (const form of calculator.querySelectorAll('form[data-calculator]')) {
      form.hidden = form.dataset.calculator !== type;
      if (!form.hidden && draft?.weight > 0) form.elements.namedItem('weight').value = draft.weight;
      if (!form.hidden && type === 'target' && draft) {
        form.elements.namedItem('min').value = draft.targetMinPct;
        form.elements.namedItem('max').value = draft.targetMaxPct;
      }
    }
    calculator.showModal();
  }

  field('calculator-copy').addEventListener('click', () => {
    if (!eqIngredients.length) return;
    const notes = field('new-cut-notes');
    const lines = eqIngredients.map(item => `${formatNumber.format(item.amount)} ${item.unit} ${item.name}`);
    notes.value = [notes.value.trim(), ['EQ calculation', ...lines].join('\n')].filter(Boolean).join('\n\n');
    calculator.close();
  });

  for (const trigger of tools.querySelectorAll('[data-open-calculator]')) {
    trigger.addEventListener('click', () => openCalculator(trigger.dataset.openCalculator));
  }
  for (const form of calculator.querySelectorAll('form[data-calculator]')) {
    form.addEventListener('submit', event => {
      event.preventDefault();
      const data = new FormData(form);
      const value = key => Number(data.get(key));
      const weight = value('weight');
      const output = field('calculator-output');
      calculatorStatus.textContent = '';
      output.replaceChildren();
      field('calculator-copy').hidden = true;
      eqIngredients = [];
      try {
        if (form.dataset.calculator === 'eq') {
          const mix = computeEquilibriumCureGrams({
            meatGrams: weight, waterGrams: value('water'), saltPct: value('salt'), curePct: value('cure'), sugarPct: value('sugar'),
          });
          eqIngredients = [
            { name: 'meat and water', amount: mix.totalMassG, unit: 'g' },
            { name: 'salt', amount: mix.saltG, unit: 'g' },
            { name: 'curing salt mix', amount: mix.cureG, unit: 'g' },
            { name: 'sugar', amount: mix.sugarG, unit: 'g' },
          ];
          showIngredients(output, eqIngredients);
          field('calculator-copy').hidden = false;
        } else {
          const [low, high] = targetWeightRange(weight, value('min'), value('max'));
          calculatorStatus.textContent = `Target weight: ${formatNumber.format(low)}–${formatNumber.format(high)} g`;
        }
      } catch (error) {
        calculatorStatus.textContent = error.message;
      }
    });
  }

  function renderDraft() {
    draftPreview.hidden = !selected;
    if (!selected) return;
    const { weight, isBatch } = getDraft();
    field('new-recipe-name').textContent = selected.name;
    field('new-recipe-method').textContent = selected.method;
    const list = field('new-recipe-ingredients');
    list.replaceChildren();
    field('new-recipe-weight-status').textContent = weight > 0
      ? (isBatch ? `Ingredients for ${formatNumber.format(weight)} g across the batch` : '')
      : 'Enter a meat weight to scale the ingredients.';
    if (weight > 0) showIngredients(list, scaleRecipe(selected, weight));
  }

  field('new-recipe-clear').addEventListener('click', () => { selected = null; renderDraft(); });
  field('new-cut-recipe').addEventListener('click', () => browse(preset));
  field('recipe-cuts').addEventListener('click', () => browse());
  field('recipe-personal').addEventListener('click', openRecipes);
  for (const id of ['new-cut-zone', 'new-green-weight', 'new-start-weight']) {
    field(id).addEventListener(id === 'new-cut-zone' ? 'change' : 'input', renderDraft);
  }

  return {
    dialogs: [tools, recipesDialog, detail, editor, calculator, snapshot],
    openTools() { tools.showModal(); },
    setPreset(value) { preset = value; },
    reset() { preset = ''; selected = null; renderDraft(); },
    refreshDraft: renderDraft,
    makeSnapshot(weight) {
      if (!selected) return null;
      const draft = getDraft();
      const pieceWeight = weight ?? draft.weight;
      const { isBatch, ...settings } = draft;
      return {
        version: 1, recipeId: selected.id, name: selected.name, method: selected.method,
        source: selected.source, baseWeightG: Number(selected.base_weight_g), ...settings, weight: pieceWeight,
        ingredients: scaleRecipe(selected, pieceWeight),
      };
    },
    showSnapshot(cut) {
      const saved = cut.recipe_snapshot;
      if (!saved) return;
      field('recipe-snapshot-title').textContent = saved.name;
      field('recipe-snapshot-weight').textContent = `Ingredients for ${formatNumber.format(saved.weight)} g`;
      field('recipe-snapshot-method').textContent = saved.method || '';
      showIngredients(field('recipe-snapshot-ingredients'), saved.ingredients || []);
      snapshot.showModal();
    },
    signOut() {
      recipes = [];
      selected = null;
      viewingRecipe = null;
      for (const dialog of [detail, tools, recipesDialog, editor, calculator, snapshot]) dialog.close();
    },
  };
}
