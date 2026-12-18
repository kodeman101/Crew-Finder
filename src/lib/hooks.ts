import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { cache, friendly, loadCrew, NotInCrewError, type CrewState } from './api';
import type { LatLng } from './geo';
import { supabase } from './supabase';
import { flush, isSharing, report } from './tracking';

/**
 * Crew members, positions and meet-up, kept live with realtime updates plus a 30 s refresh as a safety net.
 * The offline copy shows first, so the screen opens straight away and still works with no signal.
 * `saved` is true while that copy is on screen and the server hasn't answered yet.
 */
export function useCrew(crewId: string) {
  const [state, setState] = useState<CrewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState(0);
  const [saved, setSaved] = useState(false);
  const busy = useRef(false);
  const answered = useRef(false);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await loadCrew(crewId);
      answered.current = true;
      setState(s);
      setSaved(false);
      setError(null);
      setSyncedAt(Date.now());
      cache.saveCrew(s);
    } catch (e) {
      if (e instanceof NotInCrewError) {
        // Don't keep showing a copy of a crew you've left.
        answered.current = true;
        setState(null);
        setSaved(false);
        cache.dropCrew(crewId);
      }
      setError(friendly(e));
    } finally {
      busy.current = false;
    }
  }, [crewId]);

  useEffect(() => {
    let live = true;
    answered.current = false;
    cache.loadCrew(crewId).then((copy) => {
      if (!live || !copy || answered.current) return;
      setState(copy.data);
      setSyncedAt(copy.savedAt);
      setSaved(true);
    });
    reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 300);
    };
    // Row-level security means we only ever receive changes for people we share a crew with.
    const channel = supabase
      .channel(`crew-${crewId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'positions' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetups', filter: `crew_id=eq.${crewId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crew_members', filter: `crew_id=eq.${crewId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'festival_maps', filter: `crew_id=eq.${crewId}` }, soon)
      .subscribe();
    const poll = setInterval(reload, 30_000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') reload();
    });
    return () => {
      live = false;
      clearTimeout(timer);
      clearInterval(poll);
      sub.remove();
      supabase.removeChannel(channel);
    };
  }, [crewId, reload]);

  return { state, error, syncedAt, saved, reload };
}

/**
 * Your own position while the app is on screen. If sharing is on it also uploads
 * (the only way to share in Expo Go, and a quicker path when the app is open).
 */
export function useMyLocation(enabled = true) {
  const [pos, setPos] = useState<(LatLng & { acc: number | null }) | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    (async () => {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        const asked = perm.canAskAgain ? await Location.requestForegroundPermissionsAsync() : perm;
        if (asked.status !== 'granted') {
          setDenied(true);
          return;
        }
      }
      setDenied(false);
      flush();
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, distanceInterval: 5, timeInterval: 5000 },
        async (loc) => {
          setPos({ lat: loc.coords.latitude, lng: loc.coords.longitude, acc: loc.coords.accuracy ?? null });
          if (await isSharing()) report(loc).catch(() => {});
        },
      );
      if (cancelled) sub.remove();
    })().catch(() => setDenied(true));
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [enabled]);

  return { pos, denied };
}

/** Compass heading in degrees from true north (falls back to magnetic). */
export function useHeading() {
  const [heading, setHeading] = useState<number | null>(null);
  const [accuracy, setAccuracy] = useState(3);
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    Location.watchHeadingAsync((h) => {
      setHeading(h.trueHeading >= 0 ? h.trueHeading : h.magHeading);
      setAccuracy(h.accuracy);
    })
      .then((s) => {
        sub = s;
        if (cancelled) s.remove();
      })
      .catch(() => setHeading(null));
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, []);
  return { heading, accuracy };
}

const K_MAPVIEW = 'crew:mapview';
export type MapChoice = 'festival' | 'street';

/** Remembers whether to show the festival map or the street map. */
export async function setMapChoice(v: MapChoice): Promise<void> {
  await AsyncStorage.setItem(K_MAPVIEW, v).catch(() => {});
}

/** Festival map or street map, as last chosen on this phone. Festival map when there is one, unless switched off. */
export function useMapChoice(): [MapChoice, (v: MapChoice) => void] {
  const [choice, setChoice] = useState<MapChoice>('festival');
  // Read again whenever the screen comes back, e.g. after saving a festival map.
  useFocusEffect(
    useCallback(() => {
      AsyncStorage.getItem(K_MAPVIEW).then((v) => setChoice(v === 'street' ? 'street' : 'festival'), () => {});
    }, []),
  );
  const set = useCallback((v: MapChoice) => {
    setChoice(v);
    setMapChoice(v);
  }, []);
  return [choice, set];
}

/** Re-renders every `ms` so "3 min ago" labels stay right. */
export function useTick(ms = 30_000) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
