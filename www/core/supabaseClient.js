import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SUPABASE_URL = 'https://oyczcgimdegxnlvlqqww.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_P2BIuNfKbHbR3bq-oo2bqw_KV7a681s';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});