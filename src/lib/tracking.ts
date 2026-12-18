/**
 * Location sharing.
 *
 * - The phone's GPS gives a position; we upload it to Supabase over mobile data.
 * - In the background (phone in pocket) iOS and Android wake this task with new positions.
 *   That needs a development or store build: Expo Go only shares while the app is open.
 * - Uploads are throttled to save battery and data, and the latest position is kept on the
 *   phone until an upload succeeds, so a dead spot in the crowd just delays it.
 *
 * This file must be imported at the top of the root layout so the task is defined
 * whenever the app starts, including when the system launches it in the background.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { distanceM } from './geo';
import { supabase } from './supabase';

export const LOCATION_TASK = 'crew-finder-location';
export type Mode = 'live' | 'saver';

const K_SHARING = 'crew:sharing';
const K_MODE = 'crew:mode';
const K_PENDING = 'crew:pending';
const K_LAST = 'crew:last-sent';

/** Expo Go can't run background location; a development or store build can. */
export const backgroundSupported = Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;

/** How often we upload, per mode: at most every N seconds unless you've moved M metres. */
const THROTTLE: Record<Mode, { ms: number; m: number }> = {
  live: { ms: 15_000, m: 20 },
  saver: { ms: 120_000, m: 75 },
};

type Fix = { lat: number; lng: number; acc: number | null; t: number };

let lastSent: Fix | null = null;
let flushing: Promise<boolean> | null = null;

export async function getMode(): Promise<Mode> {
  return ((await AsyncStorage.getItem(K_MODE)) as Mode | null) ?? 'live';
}

export async function isSharing(): Promise<boolean> {
  return (await AsyncStorage.getItem(K_SHARING)) === '1';
}

async function loadLast(): Promise<Fix | null> {
  if (lastSent) return lastSent;
  try {
    const raw = await AsyncStorage.getItem(K_LAST);
    lastSent = raw ? (JSON.parse(raw) as Fix) : null;
  } catch {
    lastSent = null;
  }
  return lastSent;
}

/** Called with every new GPS fix, from the background task or the on-screen watcher. */
export async function report(loc: Location.LocationObject, force = false): Promise<void> {
  if (!force && !(await isSharing())) return;
  const fix: Fix = {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    acc: loc.coords.accuracy ?? null,
    t: loc.timestamp,
  };
  const prev = await loadLast();
  if (!force && prev) {
    const { ms, m } = THROTTLE[await getMode()];
    const moved = distanceM(prev, fix);
    if (fix.t - prev.t < ms && moved < m) return;
    // Skip a poor fix (common in dense crowds) if we sent a good one recently.
    if ((fix.acc ?? 0) > 80 && (prev.acc ?? 999) < (fix.acc ?? 0) && fix.t - prev.t < 120_000) return;
  }
  lastSent = fix;
  await AsyncStorage.multiSet([
    [K_LAST, JSON.stringify(fix)],
    [K_PENDING, JSON.stringify(fix)],
  ]);
  await flush();
}

/** Uploads the newest saved position, if any. Returns true when nothing is left to send. */
export function flush(): Promise<boolean> {
  if (!flushing) {
    flushing = doFlush().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

async function doFlush(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(K_PENDING);
  if (!raw) return true;
  const fix = JSON.parse(raw) as Fix;
  const { data } = await supabase.auth.getSession(); // refreshes an expired token when online
  const uid = data.session?.user.id;
  if (!uid) return false;
  let battery: number | null = null;
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (level >= 0) battery = Math.round(level * 100);
  } catch {
    // not available on this device
  }
  const { error } = await supabase.from('positions').upsert({
    user_id: uid,
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.acc,
    battery,
    sharing: true,
    recorded_at: new Date(fix.t).toISOString(),
  });
  if (error) return false;
  // Only clear it if a newer fix didn't arrive while we were uploading.
  if ((await AsyncStorage.getItem(K_PENDING)) === raw) await AsyncStorage.removeItem(K_PENDING);
  return true;
}

function taskOptions(mode: Mode): Location.LocationTaskOptions {
  const common = {
    activityType: Location.ActivityType.Fitness,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Sharing your location with your crew',
      notificationBody: 'Open Crew Finder to pause sharing.',
      notificationColor: '#FF4F2E',
    },
  };
  return mode === 'live'
    ? {
        ...common,
        accuracy: Location.Accuracy.High,
        distanceInterval: 15,
        timeInterval: 20_000,
        deferredUpdatesDistance: 25,
        deferredUpdatesInterval: 30_000,
      }
    : {
        ...common,
        accuracy: Location.Accuracy.Balanced,
        distanceInterval: 60,
        timeInterval: 120_000,
        deferredUpdatesDistance: 100,
        deferredUpdatesInterval: 300_000,
      };
}

export type StartResult = { ok: boolean; background: boolean; message?: string };

/** Turns sharing on (asking for permission as needed). Safe to call again to switch mode. */
export async function startSharing(mode: Mode): Promise<StartResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    return { ok: false, background: false, message: 'Location is switched off for Crew Finder. Turn it on in Settings to share where you are.' };
  }
  await AsyncStorage.multiSet([
    [K_SHARING, '1'],
    [K_MODE, mode],
  ]);
  try {
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    await report(now, true);
  } catch {
    // No fix yet (indoors, or GPS still warming up). The watchers will send one shortly.
  }
  if (!backgroundSupported) {
    return { ok: true, background: false, message: 'Sharing while the app is open. Expo Go can’t share in the background; a full build can.' };
  }
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    return {
      ok: true,
      background: false,
      message:
        Platform.OS === 'ios'
          ? 'Sharing only while the app is open. To keep sharing with your phone in your pocket, set Location to “Always” for Crew Finder in Settings.'
          : 'Sharing only while the app is open. To keep sharing in your pocket, allow location “All the time” for Crew Finder in Settings.',
    };
  }
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  await Location.startLocationUpdatesAsync(LOCATION_TASK, taskOptions(mode));
  return { ok: true, background: true };
}

/** Turns sharing off and hides your position from your crew. */
export async function stopSharing(): Promise<void> {
  await AsyncStorage.multiSet([[K_SHARING, '0']]);
  await AsyncStorage.multiRemove([K_PENDING, K_LAST]);
  lastSent = null;
  try {
    if (backgroundSupported && (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    }
  } catch {
    // task was not running
  }
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user.id;
  if (uid) {
    await supabase.from('positions').upsert({ user_id: uid, sharing: false, lat: null, lng: null, accuracy: null, recorded_at: null });
  }
}

/** On app start: if sharing was on but the background task stopped (e.g. after a restart), resume it. */
export async function resumeIfNeeded(): Promise<void> {
  if (!backgroundSupported || !(await isSharing())) return;
  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') return;
    if (!(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))) {
      await Location.startLocationUpdatesAsync(LOCATION_TASK, taskOptions(await getMode()));
    }
  } catch {
    // ignore: the on-screen watcher still shares while the app is open
  }
  await flush();
}

export async function backgroundRunning(): Promise<boolean> {
  if (!backgroundSupported) return false;
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}

if (backgroundSupported) {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    const newest = data.locations.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
    try {
      await report(newest);
    } catch {
      // keep the task alive; the position stays saved for the next try
    }
  });
}
