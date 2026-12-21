import { supabase } from './supabaseClient.js';
import { getExplicitCutArtwork } from './cutArtwork.js?v=chamber-summary';
import {
  todayIsoDate,
  formatOffsetIsoDate,
  nowIsoTimestamp,
  parseDateFlexible,
  normalizeCutSilhouette,
  normalizeFridgeStatus,
  getLatestCutWeight,
  computeCutMetrics,
  getCutEqRests,
  isInitialWeightLog,
  hasCuringBaseline,
  isCuringReturn,
  getFermentationStart,
  canEnterPostCureEq,
  currentBaselineLog,
} from './curingMath.js?v=eq-return-forecast';

function historyDay(value) {
  const parsed = parseDateFlexible(value);
  return parsed ? formatOffsetIsoDate(0, parsed) : null;
}

function historyDateOnDay(value, date) {
  if (!value || value.length === 10) return date;
  const previous = parseDateFlexible(value);
  const next = parseDateFlexible(date);
  if (!previous || !next) return date;
  next.setHours(previous.getHours(), previous.getMinutes(), previous.getSeconds(), previous.getMilliseconds());
  return next.toISOString();
}

export async function correctCutHistoryDate(cut, { date, stageIndex }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || historyDay(date) !== date) {
    throw new Error('Enter a valid date.');
  }
  const stages = Array.isArray(cut.initial_stages) ? [...cut.initial_stages] : [];
  const hangDate = cut.chamber_start_date || (cut.zone === 'curing' ? cut.start_date : null);
  const expectedUpdatedAt = cut.updated_at ?? null;
  if (stageIndex != null) {
    const legacy = stageIndex === 'legacy-fermentation';
    const stage = legacy ? {
      zone: 'fermentation', started_at: cut.last_fermentation_started_at, ended_at: hangDate,
    } : stages[stageIndex];
    if (!stage?.started_at || !stage.ended_at) throw new Error('This stage is unavailable.');
    const nextStart = historyDateOnDay(stage.started_at, date);
    const previousEnd = legacy ? null : stages[Number(stageIndex) - 1]?.ended_at;
    if (date > historyDay(stage.ended_at) || (previousEnd && date < historyDay(previousEnd))) {
      throw new Error('Choose a date between the previous stage and the end of this stage.');
    }
    if (date === historyDay(stage.ended_at) && nextStart.length > 10 && stage.ended_at.length > 10 &&
        parseDateFlexible(nextStart) > parseDateFlexible(stage.ended_at)) {
      throw new Error('The start time must be on or before the end of this stage.');
    }
    if (previousEnd && date === historyDay(previousEnd) && nextStart.length > 10 &&
        previousEnd.length > 10 && parseDateFlexible(nextStart) < parseDateFlexible(previousEnd)) {
      throw new Error('The start time must be on or after the previous stage ended.');
    }
    const patch = {};
    if (!legacy) {
      stages[stageIndex] = { ...stage, started_at: nextStart };
      patch.initial_stages = stages;
    }
    const savedFermentationTime = parseDateFlexible(cut.last_fermentation_started_at)?.getTime();
    if (stage.zone === 'fermentation' && (legacy || parseDateFlexible(stage.started_at)?.getTime() === savedFermentationTime)) {
      patch.last_fermentation_started_at = nextStart;
    }
    if ((legacy || Number(stageIndex) === 0) && (!cut.original_start_date || cut.original_start_date === historyDay(stage.started_at))) {
      patch.original_start_date = date;
    }
    return updateCut(cut.id, patch, { expectedUpdatedAt });
  }

  if (!hangDate || !hasCuringBaseline(cut)) throw new Error('This cut has no first-hang date.');
  const baselineLog = currentBaselineLog(cut, cut.logs);
  const lastStage = stages.at(-1);
  const linkedStage = historyDay(lastStage?.ended_at) === hangDate;
  const priorDate = historyDay(linkedStage ? lastStage.started_at : lastStage?.ended_at)
    ?? historyDay(cut.last_fermentation_started_at) ?? null;
  const latestAllowed = [
    ...(cut.logs ?? []).filter(log => log !== baselineLog && log.logged_date >= hangDate &&
      log.note !== 'Initial fermentation weight').map(log => log.logged_date),
    ...getCutEqRests(cut).map(rest => rest.started),
    historyDay(cut.post_cure_eq?.started_at),
    historyDay(cut.completed_at),
  ].filter(Boolean).sort()[0];
  if (priorDate && date < priorDate) throw new Error('First hang cannot be before the previous stage.');
  if (latestAllowed && date > latestAllowed) throw new Error('First hang cannot be after a later weigh-in or chamber event.');
  if (linkedStage) stages[stages.length - 1] = { ...lastStage, ended_at: date };
  const originalDate = !lastStage && !priorDate && (!cut.original_start_date || cut.original_start_date === hangDate)
    ? date : cut.original_start_date;

  const { data, error } = await supabase.rpc('correct_cut_first_hang_date', {
    cut_key: cut.id, old_hang: hangDate, new_hang: date, baseline_log_key: baselineLog?.id ?? null,
    expected_update: expectedUpdatedAt, corrected_stages: stages, original_date: originalDate ?? null,
  });
  if (error) throw error;
  return data;
}

function fermentationStartTimestamp(date, time) {
  if (!time && date === todayIsoDate()) return nowIsoTimestamp();
  const localTime = time || new Date().toTimeString().slice(0, 5);
  const start = parseDateFlexible(`${date}T${localTime}`);
  if (!start) throw new Error('Enter a valid fermentation start date and time.');
  return start.toISOString();
}

function initialStageExit(cut, endedAt) {
  const fermentation = cut.zone === 'fermentation';
  const initialEq = cut.zone === 'fridge' && normalizeFridgeStatus(cut.sheet_status) === 'Fridge Curing';
  if (!fermentation && !initialEq) return {};

  const startedAt = fermentation
    ? getFermentationStart(cut)?.toISOString() || cut.chamber_start_date || cut.start_date
    : cut.start_date;
  const start = parseDateFlexible(startedAt);
  const end = parseDateFlexible(endedAt);
  if (!start || !end) return {};

  const stages = Array.isArray(cut.initial_stages) ? cut.initial_stages : [];
  if (stages.some(stage => stage.zone === cut.zone && stage.started_at === startedAt)) return {};
  const endBeforeStart = startedAt.length === 10 || endedAt.length === 10
    ? formatOffsetIsoDate(0, end) < formatOffsetIsoDate(0, start)
    : end < start;
  if (endBeforeStart) throw new Error('The move date must be on or after the stage start date.');

  const weight = Number(fermentation ? cut.start_weight_g : cut.green_weight_g);
  return {
    initial_stages: [...stages, {
      zone: cut.zone,
      started_at: startedAt,
      ended_at: endedAt,
      weight_g: Number.isFinite(weight) && weight > 0 ? weight : null,
    }],
  };
}

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onAuthStateChange(callback) {
  return supabase.auth.onAuthStateChange((_event, session) => {
    callback(session);
  });
}

function friendlySignInError(error) {
  const code = error?.code || '';
  const message = error?.message || '';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return 'Email or password is incorrect. Check them and try again.';
  }
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'This email is not confirmed yet. Check your email for the confirmation link, then sign in.';
  }
  if (code === 'over_request_rate_limit' || /rate limit|too many requests/i.test(message)) {
    return 'Too many sign-in attempts. Wait a minute and try again.';
  }
  if (code === 'validation_failed' || /invalid email|unable to validate email/i.test(message)) {
    return 'Enter a valid email address.';
  }
  return message || 'Sign-in failed. Please try again.';
}

export async function signInWithEmail(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendlySignInError(error));
  return data;
}

export async function signUpWithEmail(email, password, displayName = '') {
  const name = displayName.trim();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: new URL('./email-confirmed.html', window.location.href).href,
      ...(name ? { data: { name } } : {}),
    },
  });
  if (error) {
    if (error.code === 'user_already_exists' || /already (been )?registered/i.test(error.message || '')) {
      throw new Error('This email already has an account. Sign in instead.');
    }
    throw error;
  }
  return data;
}

export async function updateDisplayName(displayName) {
  const { data, error } = await supabase.auth.updateUser({ data: { name: displayName.trim() || null } });
  if (error) throw error;
  return data.user;
}

export async function requestPasswordReset(email) {
  const redirectTo = new URL('./reset-password.html', window.location.href).href;
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

export async function updateAccountPassword(password, currentPassword) {
  const { error } = await supabase.auth.updateUser({
    password, ...(currentPassword === undefined ? {} : { current_password: currentPassword }),
  });
  if (error) throw error;
}

export async function signInAsGuest() {
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data;
}

export async function signInWithGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname },
  });
  if (error) throw new Error(error.message || 'Could not start Google sign-in.');
  return data;
}

export async function addEmailToAccount(email, password) {
  const { data, error } = await supabase.auth.updateUser({ email, password });
  if (error) {
    if (error.code === 'email_exists' || /already (been )?registered/i.test(error.message || '')) {
      throw new Error('This email already has an account. Use another email, or sign out and sign in with it.');
    }
    throw error;
  }
  return data;
}

export async function deleteAccount() {
  const { data, error } = await supabase.functions.invoke('delete-account', { method: 'POST' });
  if (error) {
    let message = 'Could not delete your account. Please try again.';
    try {
      const body = await error.context?.json?.();
      message = body?.error || body?.message || message;
    } catch { /* Keep the default message. */ }
    throw new Error(message);
  }
  if (!data?.deleted) throw new Error('Could not confirm account deletion. Please try again.');
  return data;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function clearLocalSession() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}

async function requireUserId() {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Not signed in.');
  return userId;
}

export async function ensureDefaultChambers() {
  const userId = await requireUserId();
  const defaults = [
    { user_id: userId, zone_key: 'fridge', name: 'EQ Fridge', temp_range: '2–4°C', humidity_range: 'EQ / Brine', sort_order: 1 },
    { user_id: userId, zone_key: 'curing', name: 'Curing Chamber', temp_range: '10–15°C', humidity_range: '70–80% RH', sort_order: 2 },
    { user_id: userId, zone_key: 'fermentation', name: 'Fermentation Chamber', temp_range: '20–24°C', humidity_range: '85–90% RH', sort_order: 3 },
  ];

  const { error } = await supabase
    .from('chambers')
    .upsert(defaults, { onConflict: 'user_id,zone_key', ignoreDuplicates: true });
  if (error) throw error;

  const { data, error: selErr } = await supabase
    .from('chambers')
    .select('*')
    .eq('user_id', userId)
    .order('sort_order', { ascending: true });
  if (selErr) throw selErr;
  return data || [];
}

export async function fetchWorkspaceData() {
  const userId = await requireUserId();
  const [chambers, { data: cuts, error: cutsErr }, logs] = await Promise.all([
    ensureDefaultChambers(),
    supabase
      .from('cuts')
      .select('*')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    fetchWorkspaceWeightLogs(userId),
  ]);
  if (cutsErr) throw cutsErr;

  const logsByCutId = new Map();
  for (const log of logs || []) {
    const list = logsByCutId.get(log.cut_id) || [];
    list.push(log);
    logsByCutId.set(log.cut_id, list);
  }

  const hydratedCuts = (cuts || []).map((cut) => ({
    ...cut,
    logs: logsByCutId.get(cut.id) || [],
  }));
  const batchIds = [...new Set(hydratedCuts.map(cut => cut.batch_id).filter(Boolean))];
  if (batchIds.length) {
    const [{ data: batches, error: batchError }, { data: numbers, error: numberError }] = await Promise.all([
      supabase.from('cut_batches').select('id, name').eq('user_id', userId).in('id', batchIds),
      supabase.from('cut_batch_piece_numbers').select('batch_id, cut_id, piece_number').eq('user_id', userId).in('batch_id', batchIds),
    ]);
    if (batchError) throw batchError;
    if (numberError) throw numberError;
    const names = new Map((batches || []).map(batch => [batch.id, batch.name]));
    const pieceNumbers = new Map((numbers || []).map(row => [`${row.batch_id}:${row.cut_id}`, row.piece_number]));
    for (const cut of hydratedCuts) {
      cut.batch_name = names.get(cut.batch_id) || null;
      cut.batch_piece_number = pieceNumbers.get(`${cut.batch_id}:${cut.id}`) ?? null;
    }
  }

  return { userId, chambers, cuts: hydratedCuts };
}

async function fetchWorkspaceWeightLogs(userId) {
  const logs = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('weight_logs')
      .select('*')
      .eq('user_id', userId)
      .order('logged_date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    logs.push(...data);
    if (data.length < pageSize) return logs;
  }
}

export async function updateChamberRanges(chamberId, { tempRange, humidityRange }) {
  const userId = await requireUserId();
  const { data, error } = await supabase
    .from('chambers')
    .update({
      temp_range: String(tempRange || '').trim(),
      humidity_range: String(humidityRange || '').trim(),
    })
    .eq('id', chamberId)
    .eq('user_id', userId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

function newCutRow(input, chambers, userId) {
  const zone = ['fridge', 'curing', 'fermentation'].includes(input.zone) ? input.zone : 'fridge';
  const isFridge = zone === 'fridge';
  const chamber = chambers.find((c) => c.zone_key === zone);
  const shape = getExplicitCutArtwork(input.cutType)
    ? input.cutType
    : normalizeCutSilhouette(input.cutType, input.name);
  const startDate = input.startDate || todayIsoDate();
  const isFerment = zone === 'fermentation';
  const fermIso = isFerment ? fermentationStartTimestamp(startDate, input.fermentationStartTime) : null;

  const hasGreenInput = input.greenWeightG !== undefined && input.greenWeightG !== null && String(input.greenWeightG).trim() !== '';
  const rawGreen = hasGreenInput ? Number(input.greenWeightG) : 0;
  const rawStart = Number(input.startWeightG);
  if (isFridge && hasGreenInput && (isNaN(rawGreen) || rawGreen < 0)) {
    throw new Error('Weight must be 0g or greater.');
  }
  if (!isFridge && (!Number.isFinite(rawStart) || rawStart <= 0)) {
    throw new Error('Enter an initial hang weight greater than 0g.');
  }
  const greenWeightG = isFridge ? Math.max(0, rawGreen) : 0;
  const brineWaterG = isFridge ? Math.max(0, Number(input.brineWaterG) || 0) : 0;
  const startWeightG = isFridge ? 0 : rawStart;
  const currentWeightG = isFridge ? greenWeightG : startWeightG;

  return {
    user_id: userId,
    chamber_id: chamber?.id || null,
    name: String(input.name || '').trim(),
    cut_type: shape,
    stage: isFridge ? 'fridge' : 'chamber',
    zone,
    status: 'active',
    cure_method: isFridge ? (input.cureMethod || 'eq_vacuum') : '',
    sheet_status: isFridge ? 'Fridge Curing' : (isFerment ? 'Fermenting' : 'Curing'),
    start_date: startDate,
    ready_date: isFridge ? (input.readyDate || formatOffsetIsoDate(7)) : null,
    chamber_start_date: isFridge ? null : startDate,
    fermentation_started_at: fermIso,
    last_fermentation_started_at: fermIso,
    green_weight_g: greenWeightG,
    brine_water_g: brineWaterG,
    start_weight_g: startWeightG,
    current_weight_g: currentWeightG,
    target_min_pct: Number(input.targetMinPct) || 30,
    target_max_pct: Number(input.targetMaxPct) || 35,
    fermentation_target_hours: isFerment ? (Math.max(1, Number(input.fermentationTargetHours) || 48)) : (Number(input.fermentationTargetHours) || 48),
    notes: String(input.notes || '').trim(),
    ...(input.recipeSnapshot ? { recipe_snapshot: input.recipeSnapshot } : {}),
    ...(isFridge && input.eqOnly ? { eq_only: true } : {}),
    sort_order: Number(input.sortOrder) || 0,
  };
}

function initialWeightRow(cut) {
  return {
    cut_id: cut.id,
    user_id: cut.user_id,
    logged_date: cut.start_date,
    weight_g: cut.start_weight_g,
    note: 'Initial weight logged',
  };
}

export async function createCutBatch(pieces, chambers, expectedUserId, batchName) {
  const userId = await requireUserId();
  if (userId !== expectedUserId) throw new Error('Your sign-in changed. Reopen Add Cut to start again.');
  const rows = pieces.map(({ id, input }) => ({ ...newCutRow(input, chambers, userId), id }));
  const { error } = await supabase.from('cuts').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw error;

  const logs = rows.flatMap((cut, index) => cut.start_weight_g > 0
    ? [{ ...initialWeightRow(cut), id: pieces[index].logId }] : []);
  if (logs.length) {
    const { error: logError } = await supabase.from('weight_logs').upsert(logs, { onConflict: 'id', ignoreDuplicates: true });
    if (logError) throw logError;
  }
  if (pieces.length > 1) {
    const name = batchName || rows[0].name.replace(/\s+1$/, '');
    rows[0].batch_id = await groupCutsIntoBatch(rows.map(cut => cut.id), name, rows[0].id);
    rows[0].batch_name = name;
  }
  return rows[0];
}

export async function groupCutsIntoBatch(cutIds, name, batchId = crypto.randomUUID()) {
  const { data, error } = await supabase.rpc('group_cuts_into_batch', {
    batch_key: batchId, batch_name: name.trim(), cut_ids: cutIds,
  });
  if (error) throw error;
  return data;
}

export async function renameCutBatch(batchId, name) {
  const userId = await requireUserId();
  const { error } = await supabase.from('cut_batches').update({ name: name.trim() })
    .eq('user_id', userId).eq('id', batchId).select('id').single();
  if (error) throw error;
}

export async function setCutBatch(cutId, batchId) {
  return updateCut(cutId, { batch_id: batchId });
}

export async function updateBatchCutSettings(batchId, cutIds, patch, zone) {
  const userId = await requireUserId();
  const { data, error } = await supabase.from('cuts').update({
    ...patch, updated_at: new Date().toISOString(),
  }).eq('user_id', userId).eq('batch_id', batchId).eq('zone', zone).eq('status', 'active').in('id', cutIds).select('id');
  if (error) throw error;
  if (data.length !== cutIds.length) throw new Error('Some selected pieces have moved. Reopen the batch and check the changes.');
}

export async function addBatchWeightLogs(batchId, { loggedDate, weights, requestId }) {
  const { data, error } = await supabase.rpc('add_batch_weight_logs', {
    batch_key: batchId, weigh_date: loggedDate,
    weights: weights.map(({ cutId, weightG }) => ({ cut_id: cutId, weight_g: Number(weightG) })),
    request_key: requestId,
  });
  if (error) throw error;
  return data;
}

export async function createCut(input, chambers = []) {
  const row = newCutRow(input, chambers, await requireUserId());

  const { data: createdCut, error } = await supabase
    .from('cuts')
    .insert(row)
    .select()
    .single();
  if (error) throw error;

  let createdLogs = [];
  if (row.start_weight_g > 0) {
    const { data: initLog, error: logErr } = await supabase
      .from('weight_logs')
      .insert(initialWeightRow({ ...row, id: createdCut.id }))
      .select()
      .single();
    if (logErr) throw logErr;
    createdLogs = [initLog];
  }

  return { ...createdCut, logs: createdLogs };
}

export async function updateCut(cutId, patch, { expectedUpdatedAt } = {}) {
  const userId = await requireUserId();
  const safePatch = { ...patch };
  const rawFermHours = safePatch.fermentation_target_hours ?? safePatch.fermentationTargetHours;
  delete safePatch.fermentationTargetHours;
  if (rawFermHours !== undefined) {
    const parsedHours = Number(rawFermHours);
    if (Number.isFinite(parsedHours) && parsedHours > 0) {
      safePatch.fermentation_target_hours = Math.round(parsedHours);
    } else {
      delete safePatch.fermentation_target_hours;
    }
  }

  let query = supabase
    .from('cuts')
    .update({
      ...safePatch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', cutId)
    .eq('user_id', userId);
  if (expectedUpdatedAt !== undefined) {
    query = expectedUpdatedAt === null ? query.is('updated_at', null) : query.eq('updated_at', expectedUpdatedAt);
  }
  const { data, error } = await query.select().single();
  if (expectedUpdatedAt !== undefined && error?.code === 'PGRST116') {
    throw new Error('This cut changed. Reopen its history and try again.');
  }
  if (error) throw error;
  return data;
}

export async function deleteCut(cutId) {
  const userId = await requireUserId();
  const { error } = await supabase
    .from('cuts')
    .delete()
    .eq('id', cutId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function addWeightLog(cutId, { weightG, loggedDate, note }) {
  const userId = await requireUserId();
  const w = Number(weightG);
  if (isNaN(w) || w <= 0) throw new Error('Weight must be greater than 0g.');
  const dateStr = loggedDate || todayIsoDate();

  const { data: logEntry, error: logErr } = await supabase
    .from('weight_logs')
    .insert({
      cut_id: cutId,
      user_id: userId,
      logged_date: dateStr,
      weight_g: w,
      note: String(note || 'Logged weight update').trim(),
    })
    .select()
    .single();
  if (logErr) throw logErr;

  const { data: updatedCut, error: cutErr } = await supabase
    .from('cuts')
    .update({
      current_weight_g: w,
      updated_at: new Date().toISOString(),
    })
    .eq('id', cutId)
    .eq('user_id', userId)
    .select()
    .single();
  if (cutErr) throw cutErr;

  return { logEntry, cut: updatedCut };
}

export async function recalculateCutCurrentWeightFromLogs(cutId) {
  const userId = await requireUserId();
  const { data: logs, error: logsErr } = await supabase
    .from('weight_logs')
    .select('*')
    .eq('cut_id', cutId)
    .eq('user_id', userId)
    .order('logged_date', { ascending: true })
    .order('created_at', { ascending: true });
  if (logsErr) throw logsErr;

  const { data: cut, error: getErr } = await supabase
    .from('cuts')
    .select('*')
    .eq('id', cutId)
    .eq('user_id', userId)
    .single();
  if (getErr) throw getErr;

  const latestW = logs && logs.length
    ? Number(logs[logs.length - 1].weight_g)
    : (Number(cut.start_weight_g) || 0);

  const { data: updatedCut, error: updErr } = await supabase
    .from('cuts')
    .update({
      current_weight_g: latestW,
      updated_at: new Date().toISOString(),
    })
    .eq('id', cutId)
    .eq('user_id', userId)
    .select()
    .single();
  if (updErr) throw updErr;

  return { cut: updatedCut, logs: logs || [] };
}

export async function updateWeightLog(logId, { weightG, loggedDate, note }) {
  const userId = await requireUserId();
  const w = Number(weightG);
  if (isNaN(w) || w <= 0) throw new Error('Weight must be greater than 0g.');

  const { data: updatedLog, error } = await supabase
    .from('weight_logs')
    .update({
      weight_g: w,
      logged_date: loggedDate || todayIsoDate(),
      note: String(note || '').trim(),
    })
    .eq('id', logId)
    .eq('user_id', userId)
    .select()
    .single();
  if (error) throw error;

  const { cut, logs } = await recalculateCutCurrentWeightFromLogs(updatedLog.cut_id);
  return { logEntry: updatedLog, cut, logs };
}

export async function deleteWeightLog(logId, cutId) {
  const userId = await requireUserId();
  const { data: log, error: logError } = await supabase
    .from('weight_logs')
    .select('note')
    .eq('id', logId)
    .eq('cut_id', cutId)
    .eq('user_id', userId)
    .single();
  if (logError) throw logError;
  if (isInitialWeightLog(log)) throw new Error('Change the starting weight in Edit Cut.');

  const { error } = await supabase
    .from('weight_logs')
    .delete()
    .eq('id', logId)
    .eq('cut_id', cutId)
    .eq('user_id', userId);
  if (error) throw error;

  return recalculateCutCurrentWeightFromLogs(cutId);
}

function prepareHang(cut, { zone = 'curing', hangWeightG, hangDate, targetMinPct = 30, targetMaxPct = 35, fermentationTargetHours = 48, fermentationStartTime, notes = '' }, chambers) {
  if (cut.eq_only) throw new Error('Edit this cut and turn off EQ only before moving it to drying or fermentation.');
  const destZone = zone === 'fermentation' ? 'fermentation' : 'curing';
  const isFerment = destZone === 'fermentation';
  const chamber = chambers.find((c) => c.zone_key === destZone);
  const rawW = Number(hangWeightG);
  const entryWeight = cut.zone === 'fermentation' && !isFerment ? Number(cut.start_weight_g) : 0;
  const w = Number.isFinite(rawW) && rawW > 0 ? rawW
    : entryWeight > 0 ? entryWeight : getLatestCutWeight(cut, cut.logs);
  if (!Number.isFinite(w) || w <= 0) {
    throw new Error('Hang weight must be greater than 0g.');
  }
  const dateStr = hangDate || todayIsoDate();
  const fermIso = isFerment ? fermentationStartTimestamp(dateStr, fermentationStartTime) : null;
  const openRest = getCutEqRests(cut).find(rest => !rest.returned);
  if (!isFerment && openRest && dateStr < openRest.started) {
    throw new Error('Return date must be on or after the EQ entry date.');
  }

  const resumingCuring = destZone === 'curing' && isCuringReturn(cut);
  const keepBaseline = Number(cut.start_weight_g) > 0
    && (resumingCuring || (cut.zone === destZone && cut.status !== 'completed'));
  const patch = {
    chamber_id: chamber?.id || null,
    stage: 'chamber',
    zone: destZone,
    status: 'active',
    sheet_status: isFerment ? 'Fermenting' : 'Curing',
    ...(!keepBaseline && cut.zone !== destZone ? initialStageExit(cut, fermIso || dateStr) : {}),
    ...(destZone === 'curing' && cut.eq_rests?.some(rest => !rest.returned) ? {
      eq_rests: getCutEqRests(cut).map(rest => rest.returned ? rest : { ...rest, returned: dateStr }),
      ...(cut.next_weigh_in_date ? { next_weigh_in_date: null } : {}),
    } : {}),
    start_date: keepBaseline ? (cut.chamber_start_date || cut.start_date || dateStr) : dateStr,
    chamber_start_date: keepBaseline ? (cut.chamber_start_date || cut.start_date || dateStr) : dateStr,
    start_weight_g: keepBaseline ? Number(cut.start_weight_g) : w,
    current_weight_g: w,
    target_min_pct: resumingCuring ? cut.target_min_pct : Math.min(Number(targetMinPct) || 30, Number(targetMaxPct) || 35),
    target_max_pct: resumingCuring ? cut.target_max_pct : Math.max(Number(targetMinPct) || 30, Number(targetMaxPct) || 35),
    fermentation_target_hours: Math.round(Math.max(1, Number(fermentationTargetHours ?? cut.fermentation_target_hours) || 48)),
    fermentation_started_at: fermIso,
    last_fermentation_started_at: fermIso || cut.last_fermentation_started_at || null,
    notes: notes ? String(notes).trim() : (cut.notes || ''),
  };

  const log = !keepBaseline && w > 0 ? {
    cut_id: cut.id,
    logged_date: dateStr,
    weight_g: w,
    note: isFerment ? 'Initial fermentation weight' : 'Initial hang weight',
  } : null;
  return { patch, log };
}

export async function hangFridgeCutInChamber(cut, options, chambers = []) {
  const userId = await requireUserId();
  const { patch, log } = prepareHang(cut, options, chambers);
  const updatedCut = await updateCut(cut.id, patch);
  let logs = Array.isArray(cut.logs) ? [...cut.logs] : [];

  if (log) {
    const { data: createdLog, error: logErr } = await supabase
      .from('weight_logs')
      .insert({ ...log, user_id: userId })
      .select()
      .single();
    if (logErr) throw logErr;
    logs.push(createdLog);
  }

  return { ...updatedCut, logs };
}

export async function moveCutBetweenChambers(cut, destZone, chambers = []) {
  const targetZone = destZone === 'fermentation' ? 'fermentation' : 'curing';
  const isFerment = targetZone === 'fermentation';
  const chamber = chambers.find((c) => c.zone_key === targetZone);
  if (cut.zone !== targetZone) {
    return hangFridgeCutInChamber(cut, {
      zone: targetZone,
      targetMinPct: cut.target_min_pct,
      targetMaxPct: cut.target_max_pct,
      fermentationTargetHours: cut.fermentation_target_hours,
    }, chambers);
  }
  const fermStart = isFerment ? nowIsoTimestamp() : null;
  return updateCut(cut.id, {
    chamber_id: chamber?.id || null,
    stage: 'chamber',
    zone: targetZone,
    status: 'active',
    sheet_status: isFerment ? 'Fermenting' : 'Curing',
    fermentation_started_at: fermStart,
    last_fermentation_started_at: fermStart || cut.last_fermentation_started_at || null,
  });
}

function preparePull(cut, { mode = 'eq_mid_cure', days = 7, readyDate = '', notes = '' }, chambers) {
  if (mode === 'eq_post_cure' && !canEnterPostCureEq(cut)) {
    throw new Error('Post-cure EQ is available after reaching the minimum target weight loss.');
  }
  const fridgeChamber = chambers.find((c) => c.zone_key === 'fridge');
  const latestW = getLatestCutWeight(cut, cut.logs);
  const startStr = todayIsoDate();
  const targetReady = readyDate || formatOffsetIsoDate(Math.max(1, Number(days) || 7));
  const forecast = computeCutMetrics(cut, cut.logs).estFinishDate;
  const start = parseDateFlexible(startStr);
  const remainingDays = forecast && start ? Math.max(0, Math.round((forecast - start) / 86400000)) : null;

  return {
    chamber_id: fridgeChamber?.id || null,
    stage: 'fridge',
    zone: 'fridge',
    status: 'active',
    cure_method: 'eq_vacuum',
    ...(cut.zone === 'fermentation' ? initialStageExit(cut, nowIsoTimestamp()) : {}),
    ...(mode === 'eq_mid_cure' ? {
      eq_rests: [...(cut.eq_rests ?? []).filter(rest => rest.returned), {
        started: startStr, scheduled: targetReady, weight: latestW,
        from_zone: cut.status === 'completed' && hasCuringBaseline(cut) ? 'curing' : cut.zone,
        remaining_days: remainingDays,
      }],
    } : {}),
    sheet_status: normalizeFridgeStatus(mode === 'eq_post_cure' ? 'Post-Cure EQ' : 'Mid-Cure EQ'),
    start_date: startStr,
    ready_date: targetReady,
    fermentation_started_at: null,
    last_fermentation_started_at: cut.zone === 'fermentation'
      ? (cut.fermentation_started_at || nowIsoTimestamp())
      : (cut.last_fermentation_started_at || null),
    green_weight_g: latestW > 0 ? latestW : (Number(cut.green_weight_g) || 0),
    current_weight_g: latestW > 0 ? latestW : (Number(cut.current_weight_g) || 0),
    notes: notes ? String(notes).trim() : (cut.notes || ''),
  };
}

export async function pullCutToFridge(cut, options, chambers = []) {
  return updateCut(cut.id, preparePull(cut, options, chambers));
}

function prepareCompletion(cut, notes = '') {
  const latestW = getLatestCutWeight(cut, cut.logs);
  const completedAt = nowIsoTimestamp();
  return {
    status: 'completed',
    completed_at: completedAt,
    ...initialStageExit(cut, completedAt),
    current_weight_g: latestW > 0 ? latestW : (Number(cut.current_weight_g) || 0),
    green_weight_g: cut.stage === 'fridge' && latestW > 0 ? latestW : (Number(cut.green_weight_g) || 0),
    notes: notes ? String(notes).trim() : (cut.notes || ''),
  };
}

export async function completeCut(cut, notes = '') {
  const { completed_at: completedAt, ...patch } = prepareCompletion(cut, notes);
  try {
    return await updateCut(cut.id, { ...patch, completed_at: completedAt });
  } catch (error) {
    const missingColumn = ['PGRST204', '42703'].includes(error.code)
      && String(error.message).includes('completed_at');
    if (!missingColumn) throw error;
    return updateCut(cut.id, patch);
  }
}

export async function moveBatchCuts(batchId, selections, chambers = []) {
  const moves = selections.map(({ cut, destination, ...options }) => {
    const prepared = destination === 'completed' ? { patch: prepareCompletion(cut, options.notes) }
      : destination === 'fridge' ? { patch: preparePull(cut, options, chambers) }
        : prepareHang(cut, { ...options, zone: destination }, chambers);
    return {
      ...prepared,
      cut_id: cut.id,
      expected_updated_at: cut.updated_at ?? null,
    };
  });
  const { data, error } = await supabase.rpc('move_cut_batch_pieces', { batch_key: batchId, moves });
  if (error) throw error;
  return data;
}

export function canRevertCuringToFridgeEq(cut) {
  if (!cut) return false;
  if (cut.zone !== 'curing' || cut.status !== 'active') return false;
  const stages = Array.isArray(cut.initial_stages) ? cut.initial_stages : [];
  if (!stages.some(stage => stage.zone === 'fridge')) return false;
  const logs = Array.isArray(cut.logs) ? cut.logs : [];
  return logs.length === 1 && logs[0].note === 'Initial hang weight';
}

export async function revertCuringCutToFridgeEq(cut, chambers = []) {
  if (!canRevertCuringToFridgeEq(cut)) throw new Error('This cut cannot be reverted to the EQ fridge.');
  const userId = await requireUserId();
  const fridge = chambers.find(chamber => chamber.zone_key === 'fridge');
  const stages = Array.isArray(cut.initial_stages) ? cut.initial_stages : [];
  let eqIndex = -1;
  for (let index = stages.length - 1; index >= 0; index--) {
    if (stages[index].zone === 'fridge') { eqIndex = index; break; }
  }
  const eqStage = stages[eqIndex];
  const green = Number(eqStage.weight_g) || Number(cut.green_weight_g) || Number(cut.current_weight_g) || 0;
  const startDate = historyDay(eqStage.started_at) || cut.start_date;
  const remainingStages = stages.filter((_, index) => index !== eqIndex);
  await updateCut(cut.id, {
    chamber_id: fridge?.id || null,
    stage: 'fridge',
    zone: 'fridge',
    status: 'active',
    sheet_status: 'Fridge Curing',
    start_date: startDate,
    chamber_start_date: null,
    ready_date: cut.ready_date || formatOffsetIsoDate(7),
    start_weight_g: 0,
    current_weight_g: green,
    green_weight_g: green,
    initial_stages: remainingStages,
    fermentation_started_at: null,
    last_fermentation_started_at: remainingStages.some(stage => stage.zone === 'fermentation')
      ? cut.last_fermentation_started_at : null,
  }, { expectedUpdatedAt: cut.updated_at ?? null });
  const hangLog = cut.logs[0];
  if (hangLog?.id) {
    const { error } = await supabase.from('weight_logs').delete()
      .eq('id', hangLog.id).eq('cut_id', cut.id).eq('user_id', userId);
    if (error) throw error;
  }
}

export async function restoreCutToActive(cut, chambers = []) {
  const isFridge = cut.stage === 'fridge' || cut.zone === 'fridge';
  const chamber = chambers.find((c) => c.zone_key === cut.zone);
  const latestW = getLatestCutWeight(cut, cut.logs);
  const isFerment = !isFridge && cut.zone === 'fermentation';
  const fermIso = isFerment
    ? (cut.fermentation_started_at || cut.last_fermentation_started_at || nowIsoTimestamp())
    : null;

  return updateCut(cut.id, {
    chamber_id: chamber?.id || null,
    status: 'active',
    sheet_status: isFridge
      ? normalizeFridgeStatus(cut.sheet_status)
      : (isFerment ? 'Fermenting' : 'Curing'),
    fermentation_started_at: fermIso,
    last_fermentation_started_at: fermIso || cut.last_fermentation_started_at || null,
    current_weight_g: latestW > 0 ? latestW : (Number(cut.current_weight_g) || 0),
    green_weight_g: isFridge && latestW > 0 ? latestW : (Number(cut.green_weight_g) || 0),
  });
}
