import AsyncStorage from '@react-native-async-storage/async-storage';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { createCache } from './cache';
import type { Spot } from './festmap';
import { forgetPictures, removeMapsOnlyYouHave } from './pictures';
import { supabase } from './supabase';
import type { Status } from './theme';

/** The offline copy of what the app last saw (see cache.ts). */
export const cache = createCache(AsyncStorage);

export type Profile = { id: string; name: string; color: number };
export type Crew = { id: string; name: string; code: string; created_by: string | null; created_at: string };
export type Position = {
  user_id: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  battery: number | null;
  status: Status;
  note: string | null;
  sharing: boolean;
  recorded_at: string | null;
  updated_at: string;
};
export type Meetup = {
  crew_id: string;
  lat: number;
  lng: number;
  label: string;
  meet_at: string | null;
  note: string | null;
  set_by: string | null;
  updated_at: string;
};
/** The crew's festival site map: a picture in storage and the spots that line it up (see festmap.ts). */
export type FestivalMap = {
  crew_id: string;
  path: string;
  width: number;
  height: number;
  spots: Spot[];
  set_by: string | null;
  updated_at: string;
};
export type Member = Profile & { position: Position | null };
export type CrewState = { crew: Crew; members: Member[]; meetup: Meetup | null; map: FestivalMap | null };

/** The server said this crew is gone or you're no longer in it (as opposed to "no signal"). */
export class NotInCrewError extends Error {
  constructor() {
    super('You are no longer in this crew.');
  }
}

/** True when the server couldn't be reached: no signal, a jammed network or Supabase briefly down. */
export function isOffline(e: unknown): boolean {
  if (isAuthRetryableFetchError(e)) return true;
  const m = (e as { message?: string })?.message ?? String(e);
  return /network|fetch|timed? ?out|offline/i.test(m);
}

/** Turns a Supabase error into a sentence a person can act on. */
export function friendly(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  if (isOffline(e)) return 'No connection right now. It will catch up when you have signal.';
  if (/anonymous.*disabled|signups not allowed/i.test(m)) return 'Anonymous sign-ins are switched off in Supabase. Turn them on under Authentication > Sign In / Providers.';
  return m;
}

function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data;
}

/** Signs in quietly (no email or password) the first time, then reuses that sign-in. */
export async function ensureSession(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (data.session) return data.session.user.id;
  // With no signal, an expired sign-in can't be refreshed, but it's still saved on the phone.
  // Stop here: signing in again would make a brand-new account and lose your crews.
  if (error && isAuthRetryableFetchError(error)) throw error;
  const res = await supabase.auth.signInAnonymously();
  if (res.error || !res.data.user) throw res.error ?? new Error('Could not sign in');
  return res.data.user.id;
}

export async function getProfile(uid: string): Promise<Profile | null> {
  return check(await supabase.from('profiles').select('id,name,color').eq('id', uid).maybeSingle()) as Profile | null;
}

export async function saveProfile(uid: string, name: string, color: number): Promise<Profile> {
  return check(
    await supabase.from('profiles').upsert({ id: uid, name: name.trim(), color }).select('id,name,color').single(),
  ) as Profile;
}

export async function listCrews(): Promise<Crew[]> {
  return check(await supabase.from('crews').select('*').order('created_at', { ascending: false })) as Crew[];
}

export async function createCrew(name: string): Promise<Crew> {
  return check(await supabase.rpc('create_crew', { p_name: name.trim() })) as Crew;
}

export async function joinCrew(code: string): Promise<Crew> {
  return check(await supabase.rpc('join_crew', { p_code: code })) as Crew;
}

export async function leaveCrew(crewId: string, uid: string): Promise<void> {
  await removeMapsOnlyYouHave(uid, crewId);
  check(await supabase.from('crew_members').delete().eq('crew_id', crewId).eq('user_id', uid));
  await cache.dropCrew(crewId);
  forgetPictures(crewId);
}

export async function loadCrew(crewId: string): Promise<CrewState> {
  const [crewRes, memRes, meetRes, mapRes] = await Promise.all([
    supabase.from('crews').select('*').eq('id', crewId).maybeSingle(),
    supabase.from('crew_members').select('user_id').eq('crew_id', crewId),
    supabase.from('meetups').select('*').eq('crew_id', crewId).maybeSingle(),
    supabase.from('festival_maps').select('*').eq('crew_id', crewId).maybeSingle(),
  ]);
  const crew = check(crewRes) as Crew | null;
  if (!crew) throw new NotInCrewError();
  const ids = (check(memRes) as { user_id: string }[]).map((m) => m.user_id);
  const [profRes, posRes] = await Promise.all([
    supabase.from('profiles').select('id,name,color').in('id', ids),
    supabase.from('positions').select('*').in('user_id', ids),
  ]);
  const profiles = new Map((check(profRes) as Profile[]).map((p) => [p.id, p]));
  const positions = new Map((check(posRes) as Position[]).map((p) => [p.user_id, p]));
  const members = ids.map((id) => ({
    ...(profiles.get(id) ?? { id, name: 'New member', color: 0 }),
    position: positions.get(id) ?? null,
  }));
  return {
    crew,
    members,
    meetup: (check(meetRes) as Meetup | null) ?? null,
    map: (check(mapRes) as FestivalMap | null) ?? null,
  };
}

export async function setStatus(uid: string, status: Status, note: string): Promise<void> {
  check(await supabase.from('positions').upsert({ user_id: uid, status, note: note.trim() || null }));
}

export async function setMeetup(
  crewId: string,
  uid: string,
  m: { lat: number; lng: number; label: string; meet_at: string | null; note: string | null },
): Promise<void> {
  check(await supabase.from('meetups').upsert({ crew_id: crewId, set_by: uid, ...m }));
}

export async function clearMeetup(crewId: string): Promise<void> {
  check(await supabase.from('meetups').delete().eq('crew_id', crewId));
}

/** Deletes the person's profile, position, memberships and sign-in, and the offline copy on this phone. */
export async function forgetMe(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (data.session) await removeMapsOnlyYouHave(data.session.user.id);
  check(await supabase.rpc('forget_me'));
  await cache.clear();
  forgetPictures();
  await supabase.auth.signOut({ scope: 'local' });
}
