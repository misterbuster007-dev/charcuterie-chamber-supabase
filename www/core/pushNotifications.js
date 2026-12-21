import { supabase } from './supabaseClient.js';

const TOKEN_KEY = 'curing-chamber.push-token';
let listenersBound = false;
let currentUserId = null;
let registrationWrite = Promise.resolve();

function savePushToken(userId, token) {
  registrationWrite = registrationWrite.then(async () => {
    if (userId !== currentUserId) return;
    const { error } = await supabase.from('push_tokens').upsert(
      { user_id: userId, token, platform: 'android' },
      { onConflict: 'token' }
    );
    if (error) throw error;
    localStorage.setItem(TOKEN_KEY, token);
  }).catch(error => console.warn('Could not save push registration', error));
  return registrationWrite;
}

export async function unregisterPushToken() {
  currentUserId = null;
  await registrationWrite;
  const stored = localStorage.getItem(TOKEN_KEY);
  if (!stored) return;
  const { error } = await supabase.from('push_tokens').delete().eq('token', stored);
  if (error) throw new Error('Could not remove this device’s notification registration. Try signing out again.');
  localStorage.removeItem(TOKEN_KEY);
}

export async function registerPushToken(userId) {
  currentUserId = userId;
  if (!userId) return;
  const capacitor = window.Capacitor;
  if (capacitor?.getPlatform?.() !== 'android') return;
  if (!capacitor?.isPluginAvailable?.('PushNotifications')) return;
  const plugin = capacitor.Plugins.PushNotifications;
  if (!plugin) return;
  try {
    const perm = await plugin.requestPermissions();
    if (perm?.receive !== 'granted' || currentUserId !== userId) return;
    const stored = localStorage.getItem(TOKEN_KEY);
    if (stored) await savePushToken(userId, stored);
    if (currentUserId !== userId) return;

    if (!listenersBound) {
      listenersBound = true;
      plugin.addListener('registration', (token) => {
        if (currentUserId && token?.value) return savePushToken(currentUserId, token.value);
      });
      plugin.addListener('registrationError', (err) => {
        console.warn('Push registration error', err);
      });
      plugin.addListener('pushNotificationActionPerformed', (event) => {
        const data = event?.notification?.data;
        if (data?.type === 'cut_alert' && data?.cutId) {
          if (typeof window.openCutFromNotification === 'function') {
            window.openCutFromNotification(data.cutId);
          } else {
            window.dispatchEvent(new CustomEvent('open-cut', { detail: { cutId: data.cutId } }));
          }
        }
      });
    }

    await plugin.register();
  } catch (error) {
    console.warn('Push registration failed', error);
  }
}
