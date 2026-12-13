import { getSession } from './api.js?v=eq-return-forecast';
import { supabase } from './supabaseClient.js';

export async function readBatchDeletion(batchId) {
  const userId = (await getSession())?.user.id;
  if (!userId) throw new Error('Sign in to delete a batch.');
  const cuts = [];
  const pageSize = 250;
  let lastId;
  for (;;) {
    let query = supabase.from('cuts').select('id,name,zone,status,cut_batch_piece_numbers(batch_id,piece_number)')
      .eq('user_id', userId).eq('batch_id', batchId).order('id').limit(pageSize);
    if (lastId) query = query.gt('id', lastId);
    const { data, error } = await query;
    if (error) throw error;
    cuts.push(...data.map(({ cut_batch_piece_numbers: numbers, ...cut }) => ({
      ...cut, batch_piece_number: numbers?.find(number => number.batch_id === batchId)?.piece_number ?? null,
    })));
    if (data.length < pageSize) return { userId, cuts };
    lastId = data.at(-1).id;
  }
}

export async function deleteConfirmedBatchCuts(batchId, { userId, cuts, zone }) {
  if ((await getSession())?.user.id !== userId) throw new Error('Your sign-in changed. Reopen the batch and try again.');
  const ids = [];
  const chunkSize = 80;
  for (let offset = 0; offset < cuts.length; offset += chunkSize) {
    const confirmedIds = cuts.slice(offset, offset + chunkSize).map(cut => cut.id);
    let query = supabase.from('cuts').delete()
      .eq('user_id', userId).eq('batch_id', batchId).in('id', confirmedIds);
    if (zone === 'completed') query = query.eq('status', 'completed');
    else if (zone) query = query.eq('zone', zone).neq('status', 'completed');
    const { data, error } = await query.select('id');
    if (error) return { ids, error };
    ids.push(...data.map(cut => cut.id));
  }
  return { ids, error: null };
}
