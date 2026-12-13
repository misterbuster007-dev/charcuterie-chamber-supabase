import { getSession } from './api.js?v=eq-return-forecast';
import { supabase } from './supabaseClient.js';

export async function readBatchDeletion(batchId) {
  const userId = (await getSession())?.user.id;
  if (!userId) throw new Error('Sign in to delete a batch.');
  const cuts = [];
  const pageSize = 250;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('cuts').select('id,zone,status')
      .eq('user_id', userId).eq('batch_id', batchId).order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    cuts.push(...data);
    if (data.length < pageSize) return { userId, cuts };
  }
}

export async function deleteConfirmedBatchCuts(batchId, { userId, cuts }) {
  if ((await getSession())?.user.id !== userId) throw new Error('Your sign-in changed. Reopen the batch and try again.');
  const ids = [];
  const chunkSize = 80;
  for (let offset = 0; offset < cuts.length; offset += chunkSize) {
    const confirmedIds = cuts.slice(offset, offset + chunkSize).map(cut => cut.id);
    const { data, error } = await supabase.from('cuts').delete()
      .eq('user_id', userId).eq('batch_id', batchId).in('id', confirmedIds).select('id');
    if (error) return { ids, error };
    ids.push(...data.map(cut => cut.id));
  }
  return { ids, error: null };
}
