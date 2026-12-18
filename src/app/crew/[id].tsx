import * as Haptics from 'expo-haptics';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Share,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import MapView, { Marker, type LongPressEvent } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PictureMap, type Pin, type PictureMapHandle } from '../../components/PictureMap';
import { Avatar, Button, Card, Chip, Field, H2, Muted, s, StatusTag } from '../../components/ui';
import { clearMeetup, friendly, leaveCrew, setMeetup, setStatus, type CrewState, type Member } from '../../lib/api';
import { usableFit, type Fit, type Point } from '../../lib/festmap';
import { ageMin, bearingDeg, compassPoint, distanceM, fmtAgo, fmtDistance, fmtTime, fmtUntil, type LatLng } from '../../lib/geo';
import { useCrew, useMapChoice, useMyLocation, useTick } from '../../lib/hooks';
import { removeFestivalMap, useFestivalPicture } from '../../lib/pictures';
import { useSession } from '../../lib/session';
import { C, STATUS_KEYS, STATUSES, type Status } from '../../lib/theme';
import { backgroundRunning, backgroundSupported, getMode, isSharing, startSharing, stopSharing, type Mode } from '../../lib/tracking';

const STALE_MIN = 20;
const HELP_MIN = 180;

const where = (m: Member): LatLng | null =>
  m.position?.sharing && m.position.lat != null && m.position.lng != null ? { lat: m.position.lat, lng: m.position.lng } : null;

export default function CrewScreen() {
  const { id, invite } = useLocalSearchParams<{ id: string; invite?: string }>();
  const { userId, profile } = useSession();
  const { state, error, syncedAt, saved, reload } = useCrew(id);
  const { pos: myPos, denied } = useMyLocation();
  const { height } = useWindowDimensions();
  const map = useRef<MapView>(null);
  const pic = useRef<PictureMapHandle>(null);
  const fitted = useRef(false);
  useTick(20_000);
  // Pick up a festival map saved on the line-up screen straight away.
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  // The festival map, when the crew has one, it lines up and the picture is on this phone.
  const fest = state?.map ?? null;
  const { uri: festUri, error: festError } = useFestivalPicture(fest?.path);
  const F = useMemo(() => usableFit(fest?.spots), [fest]);
  const [mapChoice, setMapChoice] = useMapChoice();
  const festival = !!(fest && F && festUri && mapChoice === 'festival');

  const me = state?.members.find((m) => m.id === userId);
  const others = useMemo(() => (state?.members ?? []).filter((m) => m.id !== userId), [state, userId]);
  const myLatLng: LatLng | null = myPos ?? (me ? where(me) : null);
  const helpers = others.filter((m) => m.position?.status === 'help' && ageMin(m.position.updated_at) < HELP_MIN);

  // Fit the map to everyone the first time we have positions.
  useEffect(() => {
    if (fitted.current || !state) return;
    const pts = state.members.map(where).filter((p): p is LatLng => !!p);
    if (myPos) pts.push(myPos);
    if (state.meetup) pts.push({ lat: state.meetup.lat, lng: state.meetup.lng });
    if (!pts.length) return;
    fitted.current = true;
    setTimeout(() => fitAll(pts), 300);
  }, [state, myPos]);

  // Buzz when a friend newly asks for help.
  const seenHelp = useRef(new Set<string>());
  useEffect(() => {
    for (const m of helpers) {
      if (!seenHelp.current.has(m.id)) {
        seenHelp.current.add(m.id);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      }
    }
  }, [helpers]);

  function fitAll(pts?: LatLng[]) {
    const list =
      pts ??
      [
        ...(state?.members.map(where).filter((p): p is LatLng => !!p) ?? []),
        ...(myPos ? [myPos] : []),
        ...(state?.meetup ? [{ lat: state.meetup.lat, lng: state.meetup.lng }] : []),
      ];
    if (festival && F && fest) {
      pic.current?.show(onPicture(list, F, fest.width, fest.height));
      return;
    }
    if (!list.length) return;
    if (list.length === 1) {
      map.current?.animateToRegion({ latitude: list[0].lat, longitude: list[0].lng, latitudeDelta: 0.004, longitudeDelta: 0.004 }, 400);
      return;
    }
    map.current?.fitToCoordinates(
      list.map((p) => ({ latitude: p.lat, longitude: p.lng })),
      { edgePadding: { top: 70, right: 50, bottom: 50, left: 50 }, animated: true },
    );
  }

  function focus(p: LatLng) {
    if (festival && F) {
      pic.current?.show([F.toPic(p.lat, p.lng)]);
      return;
    }
    map.current?.animateToRegion({ latitude: p.lat, longitude: p.lng, latitudeDelta: 0.0025, longitudeDelta: 0.0025 }, 400);
  }

  const shareInvite = () => {
    if (!state) return;
    Share.share({
      message: `Join my crew "${state.crew.name}" on Crew Finder so we can find each other. Invite code: ${state.crew.code}`,
    }).catch(() => {});
  };

  // Meet-up draft from a long-press on the map
  const [draft, setDraft] = useState<LatLng | null>(null);

  if (!state) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Stack.Screen options={{ title: 'Crew' }} />
        {error ? (
          <>
            <Muted>{error}</Muted>
            <Button title="Try again" onPress={reload} style={{ marginTop: 14 }} />
          </>
        ) : (
          <ActivityIndicator color={C.hot} size="large" />
        )}
      </View>
    );
  }

  const stale = Date.now() - syncedAt > 90_000;

  // Everyone on the festival map: friends, the meet-up and you.
  const festPins: Pin[] =
    festival && F
      ? [
          ...(state.meetup ? [{ key: 'meet', ...F.toPic(state.meetup.lat, state.meetup.lng), width: 60, height: 46, anchorY: 1, node: <MeetPin /> }] : []),
          ...others.flatMap((m) => {
            const p = where(m);
            return p ? [{ key: m.id, ...F.toPic(p.lat, p.lng), width: 90, height: 56, anchorY: 17 / 56, node: <FriendPin m={m} /> }] : [];
          }),
          ...(myLatLng ? [{ key: 'me', ...F.toPic(myLatLng.lat, myLatLng.lng), width: 22, height: 22, node: <View style={meDot} /> }] : []),
        ]
      : [];
  const lastUpdate = fmtAgo(new Date(syncedAt || Date.now()).toISOString());

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['bottom']}>
      <Stack.Screen
        options={{
          title: state.crew.name,
          headerRight: () => (
            <Pressable onPress={shareInvite} accessibilityRole="button" hitSlop={10}>
              <Text style={{ color: C.hot, fontSize: 17, fontWeight: '700' }}>Invite</Text>
            </Pressable>
          ),
        }}
      />

      {helpers.map((m) => (
        <Pressable
          key={m.id}
          onPress={() => router.push({ pathname: '/compass', params: { crew: id, target: m.id } })}
          style={{ backgroundColor: C.red, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          accessibilityRole="button"
        >
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16, flex: 1 }}>
            {m.name} needs help{m.position?.note ? `: “${m.position.note}”` : ''} · {fmtAgo(m.position?.updated_at)}
          </Text>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>Find</Text>
        </Pressable>
      ))}

      <View style={{ height: Math.round(height * 0.42) }}>
        <MapView
          ref={map}
          style={{ flex: 1 }}
          showsUserLocation
          showsMyLocationButton={false}
          showsCompass
          userInterfaceStyle="dark"
          onLongPress={(e: LongPressEvent) => setDraft({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
          initialRegion={
            myLatLng ? { latitude: myLatLng.lat, longitude: myLatLng.lng, latitudeDelta: 0.01, longitudeDelta: 0.01 } : undefined
          }
        >
          {state.meetup && (
            <Marker
              coordinate={{ latitude: state.meetup.lat, longitude: state.meetup.lng }}
              title={`Meet: ${state.meetup.label}`}
              description={state.meetup.meet_at ? fmtTime(new Date(state.meetup.meet_at)) : undefined}
              pinColor={C.hot}
            />
          )}
          {others.map((m) => {
            const p = where(m);
            if (!p) return null;
            const old = ageMin(m.position?.recorded_at) > STALE_MIN;
            const help = m.position?.status === 'help';
            return (
              <Marker
                key={`${m.id}-${m.color}-${m.name}-${help}-${old}`}
                coordinate={{ latitude: p.lat, longitude: p.lng }}
                anchor={{ x: 0.5, y: 0.5 }}
                title={m.name}
                description={`${STATUSES[m.position?.status ?? 'ok'].label} · ${fmtAgo(m.position?.recorded_at)}`}
              >
                <FriendPin m={m} />
              </Marker>
            );
          })}
        </MapView>
        {festival && F && fest && festUri && (
          <PictureMap
            ref={pic}
            key={fest.path}
            uri={festUri}
            width={fest.width}
            height={fest.height}
            pins={festPins}
            initial={onPicture(
              [...state.members.map(where).filter((p): p is LatLng => !!p), ...(myLatLng ? [myLatLng] : []), ...(state.meetup ? [state.meetup] : [])],
              F,
              fest.width,
              fest.height,
            )}
            onLongPress={(p) => setDraft(F.toGeo(p.x, p.y))}
            style={StyleSheet.absoluteFill}
            accessibilityLabel="Festival map with your crew on it"
          />
        )}
        {F && festUri && (
          <View style={{ position: 'absolute', left: 10, bottom: 10 }}>
            <Button title={festival ? 'Street map' : 'Festival map'} kind="ink" small onPress={() => setMapChoice(festival ? 'street' : 'festival')} />
          </View>
        )}
        <View style={{ position: 'absolute', right: 10, bottom: 10, gap: 8 }}>
          <Button title="Everyone" kind="ink" small onPress={() => fitAll()} />
          {myLatLng && <Button title="Me" kind="ink" small onPress={() => focus(myLatLng)} />}
        </View>
        {stale && (
          <View style={{ position: 'absolute', left: 10, top: 10, backgroundColor: C.card, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}>
            <Text style={{ color: C.ink, fontSize: 13, fontWeight: '600' }}>
              {saved ? `${error ? 'No signal' : 'Updating…'} · saved copy from ${lastUpdate}` : `Weak signal · last update ${lastUpdate}`}
            </Text>
          </View>
        )}
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        {(invite === '1' || state.members.length < 2) && (
          <Card style={{ borderColor: C.hot }}>
            <H2>Invite your friends</H2>
            <Muted>
              Send them the code. They install Crew Finder, tap Join a crew and type it in.
            </Muted>
            <Text style={{ color: C.ink, fontSize: 34, fontWeight: '900', letterSpacing: 6, marginVertical: 10 }} selectable>
              {state.crew.code}
            </Text>
            <Button title="Send invite" onPress={shareInvite} />
          </Card>
        )}

        <SharingCard denied={denied} />

        {userId && <StatusCard userId={userId} current={me?.position?.status ?? 'ok'} currentNote={me?.position?.note ?? ''} onSaved={reload} />}

        <MeetupCard crewId={id} userId={userId} state={state} myLatLng={myLatLng} onChanged={reload} onFocus={focus} />

        <Card>
          <H2>Your crew</H2>
          {others.length === 0 && <Muted>Nobody else has joined yet. Send them the invite code.</Muted>}
          {[...others]
            .sort((a, b) => {
              const ha = a.position?.status === 'help' ? 0 : 1;
              const hb = b.position?.status === 'help' ? 0 : 1;
              if (ha !== hb) return ha - hb;
              const pa = where(a);
              const pb = where(b);
              if (!pa || !pb || !myLatLng) return pa ? -1 : pb ? 1 : a.name.localeCompare(b.name);
              return distanceM(myLatLng, pa) - distanceM(myLatLng, pb);
            })
            .map((m) => (
              <FriendRow
                key={m.id}
                m={m}
                myLatLng={myLatLng}
                onFocus={(p) => focus(p)}
                onFind={() => router.push({ pathname: '/compass', params: { crew: id, target: m.id } })}
              />
            ))}
        </Card>

        <FestivalMapCard crewId={id} userId={userId} state={state} uri={festUri} error={festError} linedUp={!!F} onChanged={reload} />

        <Button
          title="Leave this crew"
          kind="danger"
          small
          style={{ alignSelf: 'flex-start', marginBottom: 24 }}
          onPress={() =>
            Alert.alert(`Leave ${state.crew.name}?`, 'You’ll stop seeing this crew and they’ll stop seeing you. You can rejoin with the code.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Leave',
                style: 'destructive',
                onPress: async () => {
                  try {
                    if (userId) await leaveCrew(id, userId);
                    router.back();
                  } catch (e) {
                    Alert.alert('Couldn’t leave', friendly(e));
                  }
                },
              },
            ])
          }
        />
        {profile && <Muted style={{ marginBottom: 20 }}>You appear as {profile.name}.</Muted>}
      </ScrollView>

      <MeetupDraft crewId={id} userId={userId} at={draft} onClose={() => setDraft(null)} onSaved={reload} />
    </SafeAreaView>
  );
}

/** People on the festival map who are near enough to it to show (a quarter of its size around it). */
function onPicture(pts: LatLng[], F: Fit, w: number, h: number): Point[] {
  return pts
    .map((p) => F.toPic(p.lat, p.lng))
    .filter((q) => q.x > -0.25 * w && q.x < 1.25 * w && q.y > -0.25 * h && q.y < 1.25 * h);
}

/** A friend's pin, on either map: their colour and initial, first name, faded when old, ringed red for help. */
function FriendPin({ m }: { m: Member }) {
  const old = ageMin(m.position?.recorded_at) > STALE_MIN;
  return (
    <View style={{ alignItems: 'center', opacity: old ? 0.55 : 1 }}>
      <Avatar name={m.name} color={m.color} size={34} ring={m.position?.status === 'help' ? C.red : undefined} />
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12, textShadowColor: '#000', textShadowRadius: 3, marginTop: 2 }}>{m.name.split(' ')[0]}</Text>
    </View>
  );
}

function MeetPin() {
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12, textShadowColor: '#000', textShadowRadius: 3 }}>Meet</Text>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: C.hot, borderWidth: 3, borderColor: '#fff' }} />
      <View style={{ width: 3, height: 8, backgroundColor: '#fff' }} />
    </View>
  );
}

const meDot = { width: 18, height: 18, borderRadius: 9, backgroundColor: C.blue, borderWidth: 3, borderColor: '#fff' } as const;

function FestivalMapCard({
  crewId,
  userId,
  state,
  uri,
  error,
  linedUp,
  onChanged,
}: {
  crewId: string;
  userId: string | null;
  state: CrewState;
  uri: string | null;
  error: string | null;
  linedUp: boolean;
  onChanged: () => void;
}) {
  const m = state.map;
  const open = () => router.push({ pathname: '/festival-map', params: { crew: crewId } });
  if (!m) {
    return (
      <Card>
        <H2>Festival map</H2>
        <Muted>Add the festival’s own site map and line it up once. Then the whole crew sees each other on it.</Muted>
        <Button title="Add festival map" small onPress={open} style={{ alignSelf: 'flex-start', marginTop: 10 }} />
      </Card>
    );
  }
  const by = state.members.find((x) => x.id === m.set_by);
  const text =
    error ??
    (!uri
      ? 'Getting the festival map…'
      : !linedUp
        ? 'This map’s spots don’t line up. Line it up again.'
        : `Added by ${by?.id === userId ? 'you' : (by?.name ?? 'someone')} ${fmtAgo(m.updated_at)}, lined up with ${m.spots.length} spots. Switch between it and the street map on the map.`);
  const remove = () =>
    Alert.alert('Remove the festival map?', 'It goes for everyone in the crew, and the map goes back to the street map. You can add it again later.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => removeFestivalMap(m).then(onChanged, (e) => Alert.alert('Couldn’t remove it', friendly(e))) },
    ]);
  return (
    <Card>
      <H2>Festival map</H2>
      <Muted>{text}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Button title="Line it up again" kind="ghost" small onPress={open} />
        <Button title="Remove" kind="danger" small onPress={remove} />
      </View>
    </Card>
  );
}

function FriendRow({ m, myLatLng, onFocus, onFind }: { m: Member; myLatLng: LatLng | null; onFocus: (p: LatLng) => void; onFind: () => void }) {
  const p = where(m);
  const pos = m.position;
  const dist = p && myLatLng ? `${fmtDistance(distanceM(myLatLng, p))} ${compassPoint(bearingDeg(myLatLng, p))}` : null;
  const old = ageMin(pos?.recorded_at) > STALE_MIN;
  const line = !pos?.sharing
    ? 'Not sharing location'
    : !p
      ? 'Waiting for GPS'
      : [dist, fmtAgo(pos.recorded_at), pos.battery != null ? `battery ${pos.battery}%` : null].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => p && onFocus(p)}
      accessibilityRole="button"
      accessibilityHint="Shows them on the map"
      style={({ pressed }) => [s.row, { paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.line, opacity: pressed ? 0.7 : 1 }]}
    >
      <Avatar name={m.name} color={m.color} ring={pos?.status === 'help' ? C.red : undefined} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: C.ink, fontSize: 17, fontWeight: '700' }}>{m.name}</Text>
        {pos && pos.status !== 'ok' && <StatusTag status={pos.status} />}
        <Text style={{ color: old ? '#C98A12' : C.mute, fontSize: 14 }}>{line}</Text>
        {!!pos?.note && <Text style={{ color: C.ink, fontSize: 14 }}>“{pos.note}”</Text>}
      </View>
      {p && <Button title="Find" kind="ghost" small onPress={onFind} />}
    </Pressable>
  );
}

function SharingCard({ denied }: { denied: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [mode, setMode] = useState<Mode>('live');
  const [bg, setBg] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    (async () => {
      setOn(await isSharing());
      setMode(await getMode());
      setBg(await backgroundRunning());
    })();
  }, []);

  const apply = async (next: boolean, m: Mode = mode) => {
    setBusy(true);
    setMsg('');
    try {
      if (next) {
        const r = await startSharing(m);
        setOn(r.ok);
        setBg(r.background);
        setMsg(r.message ?? '');
      } else {
        await stopSharing();
        setOn(false);
        setBg(false);
      }
    } catch (e) {
      setMsg(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <H2>Share my location</H2>
          <Muted>
            {on
              ? bg
                ? mode === 'live'
                  ? 'On, even with your phone locked. Updates about every 15 to 30 seconds while you move.'
                  : 'On in battery saver. Updates every few minutes.'
                : 'On while the app is open.'
              : 'Off. Your crew can’t see where you are.'}
          </Muted>
        </View>
        {busy ? <ActivityIndicator color={C.hot} /> : <Switch value={!!on} onValueChange={(v) => apply(v)} trackColor={{ true: C.hot }} accessibilityLabel="Share my location" />}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 }}>
        <Chip label="Live" on={mode === 'live'} onPress={() => { setMode('live'); if (on) apply(true, 'live'); }} />
        <Chip label="Battery saver" on={mode === 'saver'} onPress={() => { setMode('saver'); if (on) apply(true, 'saver'); }} />
      </View>
      {!!msg && <Text style={{ color: C.amber, marginTop: 6, fontSize: 14 }}>{msg}</Text>}
      {denied && <Text style={{ color: C.red, marginTop: 6, fontSize: 14 }}>Location is off for Crew Finder. Turn it on in Settings.</Text>}
      {!backgroundSupported && on && (
        <Text style={{ color: C.mute, marginTop: 6, fontSize: 13 }}>Test mode (Expo Go): sharing pauses when you leave the app.</Text>
      )}
    </Card>
  );
}

function StatusCard({ userId, current, currentNote, onSaved }: { userId: string; current: Status; currentNote: string; onSaved: () => void }) {
  const [note, setNote] = useState(currentNote);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => setNote(currentNote), [currentNote]);

  const save = async (st: Status, n = note) => {
    setBusy(true);
    setMsg('');
    try {
      await setStatus(userId, st, n);
      if (st === 'help') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved();
    } catch (e) {
      setMsg(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <H2>Your status</H2>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
        {STATUS_KEYS.map((k) => (
          <Chip key={k} label={STATUSES[k].label} on={current === k} color={k === 'ok' ? undefined : STATUSES[k].color} onPress={() => save(k)} />
        ))}
      </View>
      <View style={[s.row, { marginTop: 4 }]}>
        <TextInput
          value={note}
          onChangeText={setNote}
          maxLength={80}
          placeholder="Note for the crew, e.g. front left near the flag"
          placeholderTextColor="#7d6a5c"
          style={[s.input, { flex: 1 }]}
          returnKeyType="done"
          onSubmitEditing={() => save(current)}
          accessibilityLabel="Note for the crew"
        />
        <Button title="Save" kind="ink" small busy={busy} onPress={() => save(current)} disabled={note === currentNote} />
      </View>
      {!!msg && <Text style={{ color: C.red, marginTop: 6 }}>{msg}</Text>}
    </Card>
  );
}

function MeetupCard({
  crewId,
  userId,
  state,
  myLatLng,
  onChanged,
  onFocus,
}: {
  crewId: string;
  userId: string | null;
  state: NonNullable<ReturnType<typeof useCrew>['state']>;
  myLatLng: LatLng | null;
  onChanged: () => void;
  onFocus: (p: LatLng) => void;
}) {
  const m = state.meetup;
  if (!m) {
    return (
      <Card>
        <H2>Meet-up point</H2>
        <Muted>Long-press anywhere on the map to set a spot everyone heads to if you get split up.</Muted>
        {myLatLng && userId && (
          <Button
            title="Meet where I am"
            kind="ghost"
            small
            style={{ alignSelf: 'flex-start', marginTop: 10 }}
            onPress={() => setMeetup(crewId, userId, { ...myLatLng, label: 'Where I am now', meet_at: null, note: null }).then(onChanged, (e) => Alert.alert('Couldn’t set it', friendly(e)))}
          />
        )}
      </Card>
    );
  }
  const p = { lat: m.lat, lng: m.lng };
  const setter = state.members.find((x) => x.id === m.set_by);
  return (
    <Card style={{ borderColor: C.hot }}>
      <H2>Meet: {m.label}</H2>
      <Text style={{ color: C.ink, fontSize: 16, marginBottom: 4 }}>
        {m.meet_at ? `${fmtTime(new Date(m.meet_at))}, ${fmtUntil(m.meet_at)}` : 'No set time'}
        {myLatLng ? ` · ${fmtDistance(distanceM(myLatLng, p))} ${compassPoint(bearingDeg(myLatLng, p))} of you` : ''}
      </Text>
      {!!m.note && <Muted>“{m.note}”</Muted>}
      <Muted>Set by {setter?.id === userId ? 'you' : (setter?.name ?? 'someone')} {fmtAgo(m.updated_at)}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Button title="Find it" small onPress={() => router.push({ pathname: '/compass', params: { crew: crewId, target: 'meetup' } })} />
        <Button title="Show on map" kind="ink" small onPress={() => onFocus(p)} />
        {userId && (
          <Button
            title="I’m on my way"
            kind="ghost"
            small
            onPress={() => setStatus(userId, 'meet', '').then(onChanged, (e) => Alert.alert('Couldn’t update', friendly(e)))}
          />
        )}
        <Button title="Clear" kind="ghost" small onPress={() => clearMeetup(crewId).then(onChanged, (e) => Alert.alert('Couldn’t clear', friendly(e)))} />
      </View>
    </Card>
  );
}

const WHEN = [
  { label: 'No time', min: null },
  { label: 'In 15 min', min: 15 },
  { label: 'In 30 min', min: 30 },
  { label: 'In 1 hour', min: 60 },
  { label: 'After this set', min: 75 },
] as const;

function MeetupDraft({ crewId, userId, at, onClose, onSaved }: { crewId: string; userId: string | null; at: LatLng | null; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState<number | null>(30);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const save = async () => {
    if (!at || !userId) return;
    if (!label.trim()) return setMsg('Name the spot, like “Sound desk” or “Big tree”.');
    setBusy(true);
    try {
      await setMeetup(crewId, userId, {
        ...at,
        label: label.trim(),
        note: note.trim() || null,
        meet_at: when == null ? null : new Date(Date.now() + when * 60000).toISOString(),
      });
      setLabel('');
      setNote('');
      setMsg('');
      onSaved();
      onClose();
    } catch (e) {
      setMsg(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={!!at} animationType="slide" transparent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' }}>
        <View style={{ backgroundColor: C.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 36 }}>
          <H2>Set the meet-up here</H2>
          <Muted>Everyone in the crew will see it on their map.</Muted>
          <Field label="What’s the spot called?" value={label} onChangeText={setLabel} maxLength={40} placeholder="e.g. Sound desk" autoFocus />
          <Text style={[s.label, { marginTop: 12 }]}>When</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {WHEN.map((w) => (
              <Chip key={w.label} label={w.label} on={when === w.min} onPress={() => setWhen(w.min)} />
            ))}
          </View>
          <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={80} placeholder="e.g. left side, under the lights" />
          {!!msg && <Text style={{ color: C.red, marginTop: 8 }}>{msg}</Text>}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
            <Button title="Set meet-up" onPress={save} busy={busy} style={{ flex: 1 }} />
            <Button title="Cancel" kind="ghost" onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

