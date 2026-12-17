import { PushNotifications } from '@capacitor/push-notifications';
import { Capacitor } from '@capacitor/core';
import { supabase } from './supabaseClient.js';

export async function registerPushToken(userId) {
  if (!userId) return;
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  if (!Capacitor.isPluginAvailable('PushNotifications')) return;
  try {
    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== 'granted') return;
    await PushNotifications.register();
    Promise.resolve(PushNotifications.addListener('registration', async (token) => {
      if (!token?.value) return;
      await supabase.from('push_tokens').upsert(
        { user_id: userId, token: token.value, platform: 'android' },
        { onConflict: 'token' }
      );
    })).catch(() => {});
    Promise.resolve(PushNotifications.addListener('registrationError', (err) => {
      console.warn('Push registration error', err);
    })).catch(() => {});
  } catch (error) {
    console.warn('Push registration failed', error);
  }
}
