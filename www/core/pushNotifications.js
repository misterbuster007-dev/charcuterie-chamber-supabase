import { supabase } from './supabaseClient.js';

const TOKEN_KEY = 'curing-chamber.push-token';
let listenersBound = false;
let currentUserId = null;

export async function registerPushToken(userId) {
  const capacitor = window.Capacitor;
  if (capacitor?.getPlatform?.() !== 'android') return;
  if (!capacitor?.isPluginAvailable?.('PushNotifications')) return;
  const plugin = capacitor.Plugins.PushNotifications;
  if (!plugin) return;
  try {
    const perm = await plugin.requestPermissions();
    if (perm?.receive !== 'granted') {
      if (!userId) {
        const stored = localStorage.getItem(TOKEN_KEY);
        if (stored) {
          await supabase.from('push_tokens').delete().eq('token', stored);
          localStorage.removeItem(TOKEN_KEY);
        }
      }
      return;
    }

    // Reassign or remove any token already stored for this device so that a
    // signed-out device stops receiving another account's notifications.
    const stored = localStorage.getItem(TOKEN_KEY);
    if (!userId) {
      currentUserId = null;
      if (stored) {
        await supabase.from('push_tokens').delete().eq('token', stored);
        localStorage.removeItem(TOKEN_KEY);
      }
      return;
    }
    currentUserId = userId;
    if (stored) {
      await supabase.from('push_tokens').upsert(
        { user_id: userId, token: stored, platform: 'android' },
        { onConflict: 'token' }
      );
    }

    if (!listenersBound) {
      listenersBound = true;
      plugin.addListener('registration', async (token) => {
        if (!token?.value) return;
        localStorage.setItem(TOKEN_KEY, token.value);
        if (!currentUserId) return;
        await supabase.from('push_tokens').upsert(
          { user_id: currentUserId, token: token.value, platform: 'android' },
          { onConflict: 'token' }
        );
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