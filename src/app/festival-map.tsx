import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView, { Marker, Polygon, type MapPressEvent, type MarkerDragStartEndEvent } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PictureMap, type Pin } from '../components/PictureMap';
import { Button, Card, Chip, H2, Muted, s } from '../components/ui';
import { friendly } from '../lib/api';
import { fitAdvice, MAX_SPOTS, stepText, usableFit, warp, warpTransform, type HalfSpot, type Point, type Spot, type Warp } from '../lib/festmap';
import { setMapChoice, useCrew, useMyLocation } from '../lib/hooks';
import { choosePicture, saveFestivalMap, useFestivalPicture, type Picture } from '../lib/pictures';
import { useSession } from '../lib/session';
import { C } from '../lib/theme';

/**
 * Adding the festival's own site map and lining it up with the real map, like the website does:
 * tap a place on the picture, then the same place on the real map (or "I'm standing here"), a few times.
 */

const SEE = [
  { label: 'Off', v: 0 },
  { label: 'Faint', v: 0.3 },
  { label: 'Half', v: 0.55 },
  { label: 'Strong', v: 0.8 },
];

// fresh: a newly chosen picture. edits: the spots once changed here (null: as saved). cur: a spot half done.
// basePath: the saved picture the edits were made on, to catch someone else changing it meanwhile.
type Work = { fresh: Picture | null; edits: Spot[] | null; cur: HalfSpot; basePath: string | null };

export default function FestivalMapSetup() {
  const { crew: crewId } = useLocalSearchParams<{ crew: string }>();
  const { userId } = useSession();
  const { state } = useCrew(crewId);
  const saved = state?.map ?? null;
  const { uri: savedUri, error: savedErr } = useFestivalPicture(saved?.path);
  const { pos: myPos } = useMyLocation();

  const [work, setWork] = useState<Work>({ fresh: null, edits: null, cur: {}, basePath: null });
  const [busy, setBusy] = useState<'' | 'choose' | 'here' | 'find' | 'save'>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [see, setSee] = useState(0.55);
  const [query, setQuery] = useState('');

  // Kept steady between renders: the overlay is worked out again whenever this changes.
  const { fresh } = work;
  const savedW = saved?.width, savedH = saved?.height;
  const pic = useMemo(
    () =>
      fresh
        ? { uri: fresh.uri, w: fresh.width, h: fresh.height }
        : savedUri && savedW && savedH
          ? { uri: savedUri, w: savedW, h: savedH }
          : null,
    [fresh, savedUri, savedW, savedH],
  );
  const spots = useMemo(() => work.edits ?? saved?.spots ?? [], [work.edits, saved]);
  const F = useMemo(() => (pic ? usableFit(spots) : null), [pic, spots]);
  const advice = pic ? fitAdvice(spots, pic.w, pic.h) : null;
  const changed = !!work.fresh || work.edits !== null;
  const half = work.cur.x != null || work.cur.lat != null;

  // Adds half a spot; when both halves are there it becomes a spot. Works from the latest state, since
  // "I'm standing here" can finish after other taps.
  const placeSpot = useCallback(
    (part: HalfSpot) => {
      setNote(spots.length >= MAX_SPOTS ? `That’s ${MAX_SPOTS} spots already. Undo one first.` : '');
      setWork((w) => {
        const cur = { ...w.cur, ...part };
        if (cur.x == null || cur.lat == null) return { ...w, cur };
        const base = w.edits ?? saved?.spots ?? [];
        if (base.length >= MAX_SPOTS) return { ...w, cur: {} };
        return { ...w, cur: {}, edits: [...base, cur as Spot], basePath: w.basePath ?? saved?.path ?? null };
      });
    },
    [saved, spots.length],
  );

  const choose = async () => {
    setBusy('choose');
    setError('');
    try {
      const p = await choosePicture();
      if (p) setWork({ fresh: p, edits: [], cur: {}, basePath: null });
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy('');
    }
  };

  /* ---------- the real map ---------- */
  const real = useRef<MapView>(null);
  const [overlay, setOverlay] = useState<Warp | null>(null);
  const [moving, setMoving] = useState(false);
  const framed = useRef(false);

  // The picture drawn over the real map where the spots put it, to check it lines up.
  const placeOverlay = useCallback(async () => {
    const m = real.current;
    if (!m || !F || !pic) return setOverlay(null);
    try {
      const corners = await Promise.all(
        [
          [0, 0],
          [pic.w, 0],
          [0, pic.h],
        ].map(([x, y]) => {
          const g = F.toGeo(x, y);
          return m.pointForCoordinate({ latitude: g.lat, longitude: g.lng });
        }),
      );
      setOverlay(warp(corners[0], corners[1], corners[2], pic.w, pic.h));
    } catch {
      setOverlay(null);
    }
  }, [F, pic]);

  useEffect(() => {
    const t = setTimeout(placeOverlay, 0);
    return () => clearTimeout(t);
  }, [placeOverlay]);

  // Start the real map somewhere useful: the picture if it's lined up, else you, your crew or the meet-up.
  const frame = useCallback(() => {
    const m = real.current;
    if (!m || framed.current) return;
    if (F && pic) {
      framed.current = true;
      const corners = [[0, 0], [pic.w, 0], [pic.w, pic.h], [0, pic.h]].map(([x, y]) => F.toGeo(x, y));
      m.fitToCoordinates(corners.map((g) => ({ latitude: g.lat, longitude: g.lng })), {
        edgePadding: { top: 30, right: 30, bottom: 30, left: 30 },
        animated: false,
      });
      return;
    }
    const pts = [
      ...(myPos ? [myPos] : []),
      ...(state?.members ?? []).flatMap((x) => (x.position?.sharing && x.position.lat != null && x.position.lng != null ? [{ lat: x.position.lat, lng: x.position.lng }] : [])),
      ...(state?.meetup ? [state.meetup] : []),
    ];
    if (!pts.length) return;
    framed.current = true;
    if (pts.length === 1) m.animateToRegion({ latitude: pts[0].lat, longitude: pts[0].lng, latitudeDelta: 0.006, longitudeDelta: 0.006 }, 0);
    else
      m.fitToCoordinates(pts.map((p) => ({ latitude: p.lat, longitude: p.lng })), {
        edgePadding: { top: 40, right: 40, bottom: 40, left: 40 },
        animated: false,
      });
  }, [F, pic, myPos, state]);

  useEffect(() => {
    const t = setTimeout(frame, 300);
    return () => clearTimeout(t);
  }, [frame]);

  const here = async () => {
    setBusy('here');
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') return setNote('Location is off for Crew Finder. Turn it on in Settings.');
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const p = { lat: loc.coords.latitude, lng: loc.coords.longitude };
      real.current?.animateToRegion({ latitude: p.lat, longitude: p.lng, latitudeDelta: 0.003, longitudeDelta: 0.003 }, 400);
      placeSpot(p);
      const acc = loc.coords.accuracy ?? 0;
      if (acc > 30) setNote(`GPS is only accurate to about ${Math.round(acc)} m right now. Drag the spot on the real map if it’s off.`);
    } catch {
      setNote('Couldn’t get your GPS position. Try again out in the open.');
    } finally {
      setBusy('');
    }
  };

  // Finding the festival's town or venue, with the phone's own maps search (Apple or Google).
  const find = async () => {
    const q = query.trim();
    if (!q) return;
    setBusy('find');
    setNote('');
    try {
      if (Platform.OS === 'android' && (await Location.requestForegroundPermissionsAsync()).status !== 'granted') {
        return setNote('Searching needs location turned on for Crew Finder. You can move the real map by hand instead.');
      }
      const [hit] = await Location.geocodeAsync(q);
      if (!hit) return setNote('Couldn’t find that. Try the nearest town.');
      framed.current = true;
      real.current?.animateToRegion({ latitude: hit.latitude, longitude: hit.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 }, 500);
    } catch {
      setNote('Couldn’t search right now. Move the real map by hand instead.');
    } finally {
      setBusy('');
    }
  };

  const undo = () =>
    setWork((w) => {
      if (w.cur.x != null || w.cur.lat != null) return { ...w, cur: {} };
      const base = w.edits ?? saved?.spots ?? [];
      return { ...w, edits: base.slice(0, -1), basePath: w.basePath ?? saved?.path ?? null };
    });

  const moveSpot = (i: number, e: MarkerDragStartEndEvent) => {
    const { latitude: lat, longitude: lng } = e.nativeEvent.coordinate;
    setWork((w) => {
      const base = w.edits ?? saved?.spots ?? [];
      return { ...w, edits: base.map((sp, k) => (k === i ? { ...sp, lat, lng } : sp)), basePath: w.basePath ?? saved?.path ?? null };
    });
  };

  const save = async () => {
    if (!userId || !advice?.ok) return;
    if (!work.fresh && work.basePath && saved?.path !== work.basePath) {
      return setError('Someone in your crew changed the festival map while you were lining it up. Go back and open it again.');
    }
    setBusy('save');
    setError('');
    try {
      await saveFestivalMap(crewId, userId, spots, work.fresh, saved);
      await setMapChoice('festival');
      router.back();
    } catch (e) {
      setError(friendly(e));
      setBusy('');
    }
  };

  /* ---------- choosing a picture, or waiting for the saved one ---------- */
  if (!state) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Stack.Screen options={{ title: 'Festival map' }} />
        <ActivityIndicator color={C.hot} size="large" />
      </View>
    );
  }
  if (!pic) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: 16 }}>
        <Stack.Screen options={{ title: 'Festival map' }} />
        {saved ? (
          <Card>
            <H2>Festival map</H2>
            <View style={[s.row, { marginBottom: 6 }]}>
              {!savedErr && <ActivityIndicator color={C.hot} />}
              <Muted style={{ flex: 1 }}>{savedErr ?? 'Getting the festival map…'}</Muted>
            </View>
            <Button title="Choose a different picture" kind="ghost" small busy={busy === 'choose'} onPress={choose} style={{ alignSelf: 'flex-start', marginTop: 8 }} />
          </Card>
        ) : (
          <Card>
            <H2>Add the festival map</H2>
            <Muted>Use the festival’s own site map: a screenshot from their website or app, or a photo of the printed map taken straight on.</Muted>
            <Text style={{ color: C.ink, fontSize: 16, lineHeight: 24, marginVertical: 12 }}>
              1. Choose the picture.{'\n'}2. Match a few places on it with the real map, like the main stage and the entrance.{'\n'}3. Save. Everyone in the crew then sees each other on it.
            </Text>
            <Button title="Choose picture" busy={busy === 'choose'} onPress={choose} />
          </Card>
        )}
        {!!error && <Text style={{ color: C.red, fontSize: 15 }}>{error}</Text>}
      </ScrollView>
    );
  }

  /* ---------- lining it up ---------- */
  const { cur } = work;
  const nextOnPic = (half || spots.length < 2) && cur.x == null;
  const nextOnReal = cur.x != null && cur.lat == null;
  const me = F && myPos ? F.toPic(myPos.lat, myPos.lng) : null;
  const picPins: Pin[] = [
    ...(me ? [{ key: 'me', ...me, width: 18, height: 18, node: <View style={st.me} /> }] : []),
    ...spots.map((sp, i) => ({ key: `s${i}`, x: sp.x, y: sp.y, width: 30, height: 30, node: <SpotDot n={i + 1} /> })),
    ...(cur.x != null && cur.y != null ? [{ key: 'half', x: cur.x, y: cur.y, width: 30, height: 30, node: <SpotDot n={spots.length + 1} half /> }] : []),
  ];
  const outline = F ? [[0, 0], [pic.w, 0], [pic.w, pic.h], [0, pic.h]].map(([x, y]) => F.toGeo(x, y)) : null;

  const tapPicture = (p: Point) => {
    if (p.x < 0 || p.y < 0 || p.x > pic.w || p.y > pic.h) return setNote('Tap on the picture.');
    placeSpot({ x: p.x, y: p.y });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['bottom']}>
      <Stack.Screen options={{ title: saved && !work.fresh ? 'Line up the festival map' : 'Add the festival map' }} />
      <Text style={st.step} accessibilityLiveRegion="polite">
        {stepText(spots, cur, true)}
      </Text>

      <View style={[st.pane, nextOnPic && st.next]}>
        <PictureMap key={pic.uri} uri={pic.uri} width={pic.w} height={pic.h} pins={picPins} onTap={tapPicture} style={{ flex: 1 }} accessibilityLabel="Festival map picture" />
        <Text style={st.label}>Festival map</Text>
      </View>

      <View style={[st.pane, nextOnReal && st.next]}>
        <MapView
          ref={real}
          style={StyleSheet.absoluteFill}
          showsUserLocation
          showsMyLocationButton={false}
          pitchEnabled={false}
          userInterfaceStyle="dark"
          onMapReady={frame}
          onPress={(e: MapPressEvent) => placeSpot({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
          onRegionChange={() => {
            if (!moving) setMoving(true);
          }}
          onRegionChangeComplete={() => {
            placeOverlay().finally(() => setMoving(false));
          }}
        >
          {outline && <Polygon coordinates={outline.map((g) => ({ latitude: g.lat, longitude: g.lng }))} strokeColor={C.hot} strokeWidth={2} fillColor="rgba(0,0,0,0)" />}
          {spots.map((sp, i) => (
            <Marker key={`s${i}-${sp.lat}-${sp.lng}`} coordinate={{ latitude: sp.lat, longitude: sp.lng }} anchor={{ x: 0.5, y: 0.5 }} draggable onDragEnd={(e) => moveSpot(i, e)} title={`Spot ${i + 1}`}>
              <SpotDot n={i + 1} />
            </Marker>
          ))}
          {cur.lat != null && cur.lng != null && (
            <Marker coordinate={{ latitude: cur.lat, longitude: cur.lng }} anchor={{ x: 0.5, y: 0.5 }} tappable={false}>
              <SpotDot n={spots.length + 1} half />
            </Marker>
          )}
        </MapView>
        {overlay && !moving && see > 0 && (
          <Image
            pointerEvents="none"
            source={{ uri: pic.uri }}
            style={{ position: 'absolute', left: 0, top: 0, width: pic.w, height: pic.h, opacity: see, transform: warpTransform(overlay) }}
            accessibilityIgnoresInvertColors
          />
        )}
        <Text style={st.label}>Real map</Text>
        <View style={{ position: 'absolute', top: 8, right: 8 }}>
          <Button title="I’m standing here" kind="ink" small busy={busy === 'here'} onPress={here} />
        </View>
      </View>

      <ScrollView style={{ maxHeight: '38%' }} contentContainerStyle={{ padding: 12, paddingTop: 4 }} keyboardShouldPersistTaps="handled">
        {!!advice?.msg && <Muted>{advice.msg}</Muted>}
        {!!advice?.warn && <Text style={{ color: C.amber, fontSize: 15, marginTop: 4 }}>{advice.warn}</Text>}
        {!!note && <Text style={{ color: C.amber, fontSize: 15, marginTop: 4 }}>{note}</Text>}
        {!!F && (
          <View style={{ marginTop: 8 }}>
            <Text style={s.label}>Festival map over the real map</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {SEE.map((o) => (
                <Chip key={o.label} label={o.label} on={see === o.v} onPress={() => setSee(o.v)} />
              ))}
            </View>
          </View>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <Button title="Undo last spot" kind="ghost" small disabled={!half && !spots.length} onPress={undo} />
          <Button title="Change picture" kind="ghost" small busy={busy === 'choose'} onPress={choose} />
        </View>
        <View style={[s.row, { marginTop: 10 }]}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Find the town or venue on the real map"
            placeholderTextColor="#7d6a5c"
            style={[s.input, { flex: 1 }]}
            returnKeyType="search"
            onSubmitEditing={find}
            accessibilityLabel="Find a place on the real map"
          />
          <Button title="Find" kind="ink" small busy={busy === 'find'} onPress={find} />
        </View>
        {!!error && <Text style={{ color: C.red, fontSize: 15, marginTop: 8 }}>{error}</Text>}
        <Button title="Save for the crew" busy={busy === 'save'} disabled={!advice?.ok || !changed || !userId} onPress={save} style={{ marginTop: 12 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

function SpotDot({ n, half }: { n: number; half?: boolean }) {
  return (
    <View style={[st.dot, half && st.halfDot]}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 14 }}>{n}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  step: { color: C.ink, fontSize: 16, fontWeight: '600', lineHeight: 22, paddingHorizontal: 14, paddingVertical: 10 },
  pane: { flex: 1, marginHorizontal: 12, marginBottom: 8, borderRadius: 14, overflow: 'hidden', borderWidth: 2, borderColor: C.line, backgroundColor: C.card },
  next: { borderColor: C.hot },
  label: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    color: C.ink,
    fontSize: 13,
    fontWeight: '700',
    backgroundColor: 'rgba(22,17,14,0.8)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  dot: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.hot, borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  halfDot: { opacity: 0.7, borderStyle: 'dashed' },
  me: { width: 16, height: 16, borderRadius: 8, backgroundColor: C.blue, borderWidth: 3, borderColor: '#fff' },
});
