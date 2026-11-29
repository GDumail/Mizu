/**
 * Gentle vibrations. On the phone they go through the native haptics engine (crisp, short taps
 * the system tunes for the device); elsewhere through the vibration API when there is one.
 *
 * - tick: the lightest tap (befriending steps, a breath, a menu choice)
 * - light / medium / heavy: single taps of growing weight
 * - success: a short double tap (a level gained, a new koi)
 * - rare: a little cascade (a rare koi, a secret place, a birth)
 */
export type Feel = 'tick' | 'light' | 'medium' | 'heavy' | 'success' | 'rare';

const WEB: Record<Feel, number | number[]> = {
  tick: 6, light: 10, medium: 18, heavy: 30, success: [14, 50, 22], rare: [16, 40, 16, 40, 16, 60, 40],
};

type HapticsMod = typeof import('@capacitor/haptics');
let mod: Promise<HapticsMod> | null = null;
const native = () => !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

export function haptic(f: Feel) {
  if (!native()) { try { navigator.vibrate?.(WEB[f]); } catch { /* not allowed here */ } return; }
  mod ??= import('@capacitor/haptics');
  mod.then(({ Haptics, ImpactStyle, NotificationType }) => {
    const tap = (s: typeof ImpactStyle[keyof typeof ImpactStyle]) => Haptics.impact({ style: s }).catch(() => undefined);
    switch (f) {
      case 'tick': case 'light': return tap(ImpactStyle.Light);
      case 'medium': return tap(ImpactStyle.Medium);
      case 'heavy': return tap(ImpactStyle.Heavy);
      case 'success': return Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
      case 'rare': {
        tap(ImpactStyle.Medium);
        [90, 170, 250].forEach(ms => setTimeout(() => tap(ImpactStyle.Light), ms));
        setTimeout(() => tap(ImpactStyle.Heavy), 380);
        return;
      }
    }
  }).catch(() => { /* no haptics on this device */ });
}
