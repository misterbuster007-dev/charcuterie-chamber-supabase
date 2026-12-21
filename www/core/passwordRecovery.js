import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabaseConfig.js';

const form = document.getElementById('reset-password-form');
const status = document.getElementById('reset-password-status');
const back = document.getElementById('reset-password-back');
const cancel = document.getElementById('reset-password-cancel');
const save = form.querySelector('button[type="submit"]');
const recovery = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
let recoveryReady = false;

function showExpiredLink() {
  status.textContent = 'This reset link is invalid or expired. Request a new link from the sign-in screen.';
  form.classList.add('hidden');
  back.classList.remove('hidden');
}

async function loadRecovery() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (params.get('type') !== 'recovery' || !accessToken || !refreshToken) {
    showExpiredLink();
    return;
  }
  try {
    const { data, error } = await recovery.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error || !data.session) {
      showExpiredLink();
      return;
    }
    recoveryReady = true;
    status.textContent = '';
    form.classList.remove('hidden');
    back.classList.add('hidden');
  } catch {
    showExpiredLink();
  }
}

async function closeRecovery() {
  recoveryReady = false;
  await recovery.auth.signOut({ scope: 'local' }).catch(() => {});
  form.reset();
  form.classList.add('hidden');
  back.classList.remove('hidden');
}

cancel.onclick = async () => {
  cancel.disabled = save.disabled = true;
  await closeRecovery();
  window.location.replace('./');
};

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (save.disabled || !recoveryReady) return;
  const { password, confirmPassword } = form.elements;
  if (password.value !== confirmPassword.value) {
    status.textContent = 'The new passwords don’t match.';
    return;
  }
  save.disabled = cancel.disabled = true;
  status.textContent = 'Saving password…';
  try {
    const { error } = await recovery.auth.updateUser({ password: password.value });
    if (error) throw error;
    await closeRecovery();
    status.textContent = 'Password saved. Sign in with your new password.';
  } catch (error) {
    status.textContent = error.message || 'Could not save your password.';
  } finally {
    save.disabled = cancel.disabled = false;
  }
});

loadRecovery();
