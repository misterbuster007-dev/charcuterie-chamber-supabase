import { supabase } from './supabaseClient.js';

export async function registerPushToken(userId) {
  if (!userId) return;
  const capacitor = window.Capacitor;
  if (capacitor?.getPlatform?.() !== 'android') return;
  if (!capacitor?.isPluginAvailable?.('PushNotifications')) return;
  const plugin = capacitor.Plugins.PushNotifications;
  if (!plugin) return;
  try {
    const perm = await plugin.requestPermissions();
    if (perm?.receive !== 'granted') return;
    await plugin.register();
    plugin.addListener('registration', async (token) => {
      if (!token?.value) return;
      await supabase.from('push_tokens').upsert(
        { user_id: userId, token: token.value, platform: 'android' },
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
  } catch (error) {
    console.warn('Push registration failed', error);
  }
}