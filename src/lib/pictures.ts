/**
 * Festival map pictures: choosing one, making it small enough to share, keeping it in Supabase Storage
 * where only the crew can open it, and keeping a copy on the phone so it still shows with no signal.
 *
 * In storage a picture is festival-maps/<crew id>/<random>.jpg. Each new picture gets a new name, so a
 * copy on the phone never goes stale: a different name means a different picture.
 * On the phone it's <documents>/festival-maps/<crew id>/<random>.jpg (documents, not the cache, so the
 * phone doesn't clear it to save space in the middle of a festival).
 */
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import type { FestivalMap } from './api';
import type { Spot } from './festmap';
import { supabase } from './supabase';

const BUCKET = 'festival-maps';
const MAX_BYTES = 4_500_000; // the bucket allows 5 MB
// Longest side in pixels and JPEG quality, tried in turn until the picture is small enough.
const SIZES: [number, number][] = [
  [2048, 0.8],
  [1600, 0.72],
  [1280, 0.65],
];

/** A picture ready to upload: a JPEG on this phone. */
export type Picture = { uri: string; width: number; height: number };

/** Opens the photo picker and shrinks the chosen picture. Null if they back out. */
export async function choosePicture(): Promise<Picture | null> {
  // The system picker needs no permission to choose a photo. "Compatible" turns HEIC into JPEG.
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  if (res.canceled || !res.assets?.length) return null;
  const src = res.assets[0].uri;
  for (const [side, compress] of SIZES) {
    let out: Picture;
    try {
      // Decoding straight to this size means a huge photo is never loaded in full.
      const ctx = ImageManipulator.manipulate(src, { maxWidth: side, maxHeight: side });
      const img = await ctx.renderAsync();
      const saved = await img.saveAsync({ format: SaveFormat.JPEG, compress });
      img.release();
      ctx.release();
      out = { uri: saved.uri, width: saved.width, height: saved.height };
    } catch {
      throw new Error('Couldn’t open that picture. Try a screenshot of the map instead.');
    }
    if (new File(out.uri).size <= MAX_BYTES) return out;
  }
  throw new Error('That picture is too detailed to share. Try a smaller screenshot of the map.');
}

const randomName = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.jpg`;

function crewFolder(crewId: string) {
  return new Directory(Paths.document, 'festival-maps', crewId);
}

/** Where this phone keeps the picture at `path` (crew id / file name). */
function localFile(path: string) {
  const [crewId, name] = path.split('/');
  return new File(crewFolder(crewId), name);
}

/** Removes this crew's other pictures from the phone, keeping `keep`. */
function tidy(crewId: string, keep: string) {
  try {
    const dir = crewFolder(crewId);
    if (!dir.exists) return;
    for (const f of dir.list()) if (f.name !== keep) f.delete();
  } catch {
    // leftovers only take space; the next tidy gets them
  }
}

/** Deletes the pictures kept on this phone: one crew's, or all of them. */
export function forgetPictures(crewId?: string) {
  try {
    const dir = crewId ? crewFolder(crewId) : new Directory(Paths.document, 'festival-maps');
    if (dir.exists) dir.delete();
  } catch {
    // nothing to delete, or the phone won't let us; either way there's nothing more to do
  }
}

// Downloads under way, so two screens asking for the same picture share one download.
const downloading = new Map<string, Promise<string>>();

/** The picture's address on this phone, downloading it first if it isn't here yet. */
export function localPicture(path: string): Promise<string> {
  const file = localFile(path);
  if (file.exists) return Promise.resolve(file.uri);
  let job = downloading.get(path);
  if (!job) {
    job = download(path, file).finally(() => downloading.delete(path));
    downloading.set(path, job);
  }
  return job;
}

async function download(path: string, file: File): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data) throw error ?? new Error('Couldn’t get the festival map.');
  const [crewId, name] = path.split('/');
  crewFolder(crewId).create({ intermediates: true, idempotent: true });
  // Download under a temporary name so a dropped connection never leaves half a picture behind.
  const part = new File(crewFolder(crewId), `${name}.part`);
  await File.downloadFileAsync(data.signedUrl, part, { idempotent: true });
  if (file.exists) part.delete(); // this phone saved it meanwhile
  else part.rename(name);
  tidy(crewId, name);
  return file.uri;
}

/** The festival map picture for a crew, from the phone or downloaded once. Retries every 30 s without signal. */
export function useFestivalPicture(path: string | null | undefined): { uri: string | null; error: string | null } {
  const [got, setGot] = useState<{ path: string; uri: string | null; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    localPicture(path).then(
      (uri) => {
        if (live) setGot({ path, uri, error: null });
      },
      () => {
        if (!live) return;
        setGot({ path, uri: null, error: 'Couldn’t get the festival map yet. It will appear when you have signal.' });
        retry = setTimeout(() => setAttempt((n) => n + 1), 30_000);
      },
    );
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [path, attempt]);
  if (!path || got?.path !== path) return { uri: null, error: null };
  return { uri: got.uri, error: got.error };
}

/**
 * Saves the festival map for the crew: uploads a new picture if there is one, then the spots.
 * Replacing a picture removes the old one from storage once the new one is in place.
 */
export async function saveFestivalMap(
  crewId: string,
  userId: string,
  spots: Spot[],
  picture: Picture | null,
  current: FestivalMap | null,
): Promise<FestivalMap> {
  let path = current?.path;
  let width = current?.width;
  let height = current?.height;
  let uploaded: string | null = null;
  if (picture) {
    path = `${crewId}/${randomName()}`;
    const body = await new File(picture.uri).arrayBuffer();
    const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    uploaded = path;
    width = picture.width;
    height = picture.height;
  }
  if (!path || !width || !height) throw new Error('Choose the festival map picture first.');

  // Rounded: a tenth of a pixel and about a centimetre are plenty.
  const clean = spots.map((p) => ({
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    lat: Math.round(p.lat * 1e7) / 1e7,
    lng: Math.round(p.lng * 1e7) / 1e7,
  }));
  const res = await supabase
    .from('festival_maps')
    .upsert({ crew_id: crewId, path, width, height, spots: clean, set_by: userId })
    .select('*')
    .single();
  if (res.error) {
    if (uploaded) await supabase.storage.from(BUCKET).remove([uploaded]);
    throw res.error;
  }

  if (picture && uploaded) {
    // Keep a copy here so this phone doesn't download what it just sent.
    try {
      crewFolder(crewId).create({ intermediates: true, idempotent: true });
      await new File(picture.uri).copy(localFile(uploaded));
      tidy(crewId, uploaded.split('/')[1]);
    } catch {
      // it'll download instead
    }
    if (current?.path && current.path !== uploaded) await supabase.storage.from(BUCKET).remove([current.path]);
  }
  return res.data as FestivalMap;
}

/**
 * Before you leave a crew (or all of them), removes the festival map of any crew you're the last one
 * in. Once you're gone nobody could open the picture again, and only crew members may remove it.
 * Throws if it can't, so the leaving can stop and be tried again.
 */
export async function removeMapsOnlyYouHave(uid: string, crewId?: string): Promise<void> {
  let q = supabase.from('festival_maps').select('*');
  if (crewId) q = q.eq('crew_id', crewId);
  const { data: maps, error } = await q;
  if (error) throw error;
  if (!maps?.length) return;
  const ids = (maps as FestivalMap[]).map((m) => m.crew_id);
  const { data: members, error: e2 } = await supabase.from('crew_members').select('crew_id, user_id').in('crew_id', ids);
  if (e2) throw e2;
  for (const map of maps as FestivalMap[]) {
    const others = (members ?? []).some((m: { crew_id: string; user_id: string }) => m.crew_id === map.crew_id && m.user_id !== uid);
    if (others) continue;
    const { error: e3 } = await supabase.storage.from(BUCKET).remove([map.path]);
    if (e3) throw e3;
    const { error: e4 } = await supabase.from('festival_maps').delete().eq('crew_id', map.crew_id);
    if (e4) throw e4;
  }
}

/** Removes the crew's festival map for everyone, and its picture from storage and this phone. */
export async function removeFestivalMap(map: FestivalMap): Promise<void> {
  const { error } = await supabase.from('festival_maps').delete().eq('crew_id', map.crew_id);
  if (error) throw error;
  // Nobody points at the picture now, so a failure here only leaves an unused file.
  await supabase.storage.from(BUCKET).remove([map.path]);
  forgetPictures(map.crew_id);
}
