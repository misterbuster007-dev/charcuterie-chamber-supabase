import { supabase } from './supabaseClient.js';
import { CUT_ARTWORK_OPTIONS } from './cutArtwork.js';
import { computeEquilibriumCureGrams } from './curingMath.js';

const zones = { fridge: 'EQ Fridge', curing: 'Curing Chamber', fermentation: 'Fermentation Chamber' };
const calculatorTitles = { eq: 'EQ cure calculator', scale: 'Recipe scaler', target: 'Target weight calculator' };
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
  const editor = field('recipe-editor');
  const calculator = field('recipe-calculator');
  const snapshot = field('recipe-snapshot-dialog');
  const recipeForm = field('recipe-form');
  const recipeList = field('recipe-list');
  const editorStatus = field('recipe-editor-status');
  const ingredientRows = field('recipe-ingredient-rows');
  const scaleChoice = field('calculator-recipe');
  const calculatorStatus = field('calculator-status');
  const draftPreview = field('new-recipe-preview');
  let recipes = [];
  let selected = null;
  let editing = null;
  let draftContext = false;
  let scalingRequest = 0;
  let deleting = false;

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
      actions.append(button('Use recipe', () => {
        recipesDialog.close();
        applyRecipe(recipe);
        selected = recipe;
        renderDraft();
      }, 'btn-primary'), button('Edit', () => openEditor(recipe)));
      card.append(title, detail, actions);
      recipeList.append(card);
    }
  }

  async function openRecipes() {
    if (tools.open) tools.close();
    recipeList.textContent = 'Loading recipes…';
    if (!recipesDialog.open) recipesDialog.showModal();
    try {
      await loadRecipes();
      if (recipesDialog.open && getUserId()) renderRecipes();
    } catch (error) {
      recipeList.textContent = error.message || 'Could not load recipes.';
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
      target_max_pct: value('target_max_pct'), eq_days: value('eq_days'), fermentation_hours: value('fermentation_hours'),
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
    const draft = draftContext ? getDraft() : null;
    for (const form of calculator.querySelectorAll('form[data-calculator]')) {
      form.hidden = form.dataset.calculator !== type;
      if (!form.hidden && draft?.weight > 0) form.elements.namedItem('weight').value = draft.weight;
      if (!form.hidden && type === 'target' && draft) {
        form.elements.namedItem('min').value = draft.targetMinPct;
        form.elements.namedItem('max').value = draft.targetMaxPct;
      }
    }
    calculator.showModal();
    if (type !== 'scale') return;
    const request = ++scalingRequest;
    scaleChoice.replaceChildren(new Option('Loading recipes…', ''));
    loadRecipes().then(available => {
      if (!calculator.open || request !== scalingRequest) return;
      scaleChoice.replaceChildren(new Option('Choose a recipe', ''));
      for (const recipe of available) scaleChoice.add(new Option(recipe.name, recipe.id));
      if (selected) scaleChoice.value = selected.id;
      syncPicker('calculator-recipe');
    }).catch(error => { calculatorStatus.textContent = error.message || 'Could not load recipes.'; });
  }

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
      try {
        if (form.dataset.calculator === 'eq') {
          const mix = computeEquilibriumCureGrams({
            meatGrams: weight, waterGrams: value('water'), saltPct: value('salt'), curePct: value('cure'), sugarPct: value('sugar'),
          });
          showIngredients(output, [
            { name: 'meat and water', amount: mix.totalMassG, unit: 'g' },
            { name: 'salt', amount: mix.saltG, unit: 'g' },
            { name: 'curing salt mix', amount: mix.cureG, unit: 'g' },
            { name: 'sugar', amount: mix.sugarG, unit: 'g' },
          ]);
        } else if (form.dataset.calculator === 'target') {
          const [low, high] = targetWeightRange(weight, value('min'), value('max'));
          calculatorStatus.textContent = `Target weight: ${formatNumber.format(low)}–${formatNumber.format(high)} g`;
        } else {
          const recipe = recipes.find(item => item.id === data.get('recipe'));
          if (!recipe) throw new Error('Choose a saved recipe.');
          showIngredients(output, scaleRecipe(recipe, weight));
          if (!recipe.ingredients.length) calculatorStatus.textContent = 'This recipe has no ingredient quantities.';
        }
      } catch (error) {
        calculatorStatus.textContent = error.message;
      }
    });
  }

  function renderDraft() {
    draftPreview.hidden = !selected;
    if (!selected) return;
    const { weight } = getDraft();
    field('new-recipe-name').textContent = selected.name;
    field('new-recipe-method').textContent = selected.method;
    const list = field('new-recipe-ingredients');
    list.replaceChildren();
    field('new-recipe-weight-status').textContent = weight > 0 ? '' : 'Enter a meat weight to scale the ingredients.';
    if (weight > 0) showIngredients(list, scaleRecipe(selected, weight));
  }

  field('new-recipe-clear').addEventListener('click', () => { selected = null; renderDraft(); });
  field('new-cut-recipe').addEventListener('click', openRecipes);
  field('tools-recipes').addEventListener('click', openRecipes);
  for (const id of ['new-cut-zone', 'new-green-weight', 'new-start-weight']) {
    field(id).addEventListener(id === 'new-cut-zone' ? 'change' : 'input', renderDraft);
  }

  return {
    dialogs: [tools, recipesDialog, editor, calculator, snapshot],
    openTools(fromDraft = false) { draftContext = fromDraft; tools.showModal(); },
    reset() { selected = null; renderDraft(); },
    makeSnapshot() {
      if (!selected) return null;
      const draft = getDraft();
      return {
        version: 1, recipeId: selected.id, name: selected.name, method: selected.method,
        baseWeightG: Number(selected.base_weight_g), ...draft, ingredients: scaleRecipe(selected, draft.weight),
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
      for (const dialog of [tools, recipesDialog, editor, calculator, snapshot]) dialog.close();
    },
  };
}
