import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, Button, Card, Field, H2, Muted, s } from '../components/ui';
import { cache, createCrew, forgetMe, friendly, isOffline, joinCrew, listCrews, saveProfile, type Crew } from '../lib/api';
import { fmtAgo } from '../lib/geo';
import { useSession } from '../lib/session';
import { configured } from '../lib/supabase';
import { C, PIN_COLORS } from '../lib/theme';
import { stopSharing } from '../lib/tracking';

export default function Home() {
  const { ready, userId, profile, error, retry } = useSession();

  if (!configured) {
    return (
      <Screen>
        <Card>
          <H2>Almost there</H2>
          <Muted>
            Crew Finder needs its Supabase keys. Copy .env.example to .env, fill in EXPO_PUBLIC_SUPABASE_URL and
            EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then restart with npx expo start --clear.
          </Muted>
        </Card>
      </Screen>
    );
  }
  if (!ready) {
    return (
      <Screen>
        <ActivityIndicator color={C.hot} size="large" style={{ marginTop: 80 }} />
      </Screen>
    );
  }
  if (error || !userId) {
    return (
      <Screen>
        <Card>
          <H2>Can’t connect</H2>
          <Muted>{error ?? 'Something went wrong signing in.'}</Muted>
          <Button title="Try again" onPress={retry} style={{ marginTop: 14 }} />
        </Card>
      </Screen>
    );
  }
  if (!profile) return <Onboarding userId={userId} />;
  // Keyed so a changed sign-in (rare: the old one ran out) starts a fresh list.
  return <Crews key={userId} userId={userId} />;
}

function Screen({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ColorPicker({ value, onChange }: { value: number; onChange: (i: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
      {PIN_COLORS.map((c, i) => (
        <Pressable
          key={c}
          accessibilityRole="button"
          accessibilityLabel={`Pin colour ${i + 1}`}
          accessibilityState={{ selected: value === i }}
          onPress={() => onChange(i)}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c, borderWidth: 3, borderColor: value === i ? C.ink : 'transparent' }}
        />
      ))}
    </View>
  );
}

function Onboarding({ userId, editing, onDone }: { userId: string; editing?: boolean; onDone?: () => void }) {
  const { profile, setProfile } = useSession();
  const [name, setName] = useState(profile?.name ?? '');
  const [color, setColor] = useState(profile?.color ?? Math.floor(Math.random() * PIN_COLORS.length));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const save = async () => {
    if (!name.trim()) return setMsg('Add the name your friends know you by.');
    setBusy(true);
    try {
      setProfile(await saveProfile(userId, name, color));
      onDone?.();
    } catch (e) {
      setMsg(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <Card>
      <View style={[s.row, { marginBottom: 6 }]}>
        <Avatar name={name || '?'} color={color} size={48} />
        <H2>{editing ? 'Edit your pin' : 'Find your crew at the festival'}</H2>
      </View>
      {!editing && <Muted>Pick the name and colour your friends will see on the map. No email or password needed.</Muted>}
      <Field label="Your name" value={name} onChangeText={setName} maxLength={30} placeholder="e.g. Kody" autoFocus={!editing} returnKeyType="done" onSubmitEditing={save} />
      <Text style={[s.label, { marginTop: 14 }]}>Pin colour</Text>
      <ColorPicker value={color} onChange={setColor} />
      {!!msg && <Text style={{ color: C.red, marginTop: 10 }}>{msg}</Text>}
      <Button title={editing ? 'Save' : 'Continue'} onPress={save} busy={busy} style={{ marginTop: 16 }} />
    </Card>
  );
  return editing ? body : <Screen>{body}</Screen>;
}

function Crews({ userId }: { userId: string }) {
  const { profile, setProfile } = useSession();
  const [crews, setCrews] = useState<Crew[] | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null); // set while the list is the offline copy
  const [offline, setOffline] = useState(false);
  const answered = useRef(false);
  const [newName, setNewName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'' | 'create' | 'join'>('');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    // The saved list shows straight away, and it's all there is with no signal.
    if (!answered.current) {
      cache.loadCrews().then((copy) => {
        if (!copy || answered.current) return;
        setCrews(copy.data);
        setSavedAt(copy.savedAt);
      });
    }
    listCrews()
      .then((list) => {
        answered.current = true;
        setCrews(list);
        setSavedAt(null);
        setOffline(false);
        cache.saveCrews(list);
      })
      .catch((e) => (isOffline(e) ? setOffline(true) : setMsg(friendly(e))));
  }, []);
  useFocusEffect(load);

  const create = async () => {
    if (!newName.trim()) return setMsg('Give your crew a name, like the festival you’re going to.');
    setBusy('create');
    setMsg('');
    try {
      const c = await createCrew(newName);
      setNewName('');
      router.push({ pathname: '/crew/[id]', params: { id: c.id, invite: '1' } });
    } catch (e) {
      setMsg(friendly(e));
    } finally {
      setBusy('');
    }
  };

  const join = async () => {
    if (code.replace(/[^a-z0-9]/gi, '').length < 6) return setMsg('Invite codes are 6 letters and numbers.');
    setBusy('join');
    setMsg('');
    try {
      const c = await joinCrew(code);
      setCode('');
      router.push({ pathname: '/crew/[id]', params: { id: c.id } });
    } catch (e) {
      setMsg(friendly(e));
    } finally {
      setBusy('');
    }
  };

  const forget = () =>
    Alert.alert('Delete everything about you?', 'This removes your name, location and crews from Crew Finder. It can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await stopSharing();
            await forgetMe();
            setProfile(null);
            Alert.alert('Done', 'Your data has been deleted. Close and reopen the app to start fresh.');
          } catch (e) {
            Alert.alert('Couldn’t delete', friendly(e));
          }
        },
      },
    ]);

  return (
    <Screen>
      {editing ? (
        <Onboarding userId={userId} editing onDone={() => setEditing(false)} />
      ) : (
        <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel="Edit your name and colour">
          <View style={[s.row, { marginBottom: 16 }]}>
            <Avatar name={profile?.name ?? '?'} color={profile?.color ?? 0} size={44} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.ink, fontSize: 22, fontWeight: '800' }}>Hi {profile?.name}</Text>
              <Muted>Tap to change your name or colour</Muted>
            </View>
          </View>
        </Pressable>
      )}

      <Card>
        <H2>Your crews</H2>
        {offline && (
          <Muted style={{ marginBottom: 6 }}>
            {crews === null
              ? 'No connection right now. Your crews will show when you have signal.'
              : savedAt
                ? `No signal. This is your saved list from ${fmtAgo(new Date(savedAt).toISOString())}.`
                : 'No signal right now. This list may be out of date.'}
          </Muted>
        )}
        {crews === null ? (
          !offline && <ActivityIndicator color={C.hot} />
        ) : crews.length === 0 ? (
          <Muted>You’re not in a crew yet. Start one and send the code to your friends, or join theirs.</Muted>
        ) : (
          crews.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/crew/[id]', params: { id: c.id } })}
              style={({ pressed }) => ({ paddingVertical: 14, borderTopWidth: 1, borderTopColor: C.line, opacity: pressed ? 0.7 : 1 })}
            >
              <Text style={{ color: C.ink, fontSize: 18, fontWeight: '700' }}>{c.name}</Text>
              <Muted>Invite code {c.code}</Muted>
            </Pressable>
          ))
        )}
      </Card>

      <Card>
        <H2>Start a crew</H2>
        <Field label="Crew name" value={newName} onChangeText={setNewName} maxLength={40} placeholder="e.g. Falls Festival 2027" returnKeyType="go" onSubmitEditing={create} />
        <Button title="Create crew" onPress={create} busy={busy === 'create'} style={{ marginTop: 12 }} />
      </Card>

      <Card>
        <H2>Join a crew</H2>
        <Field
          label="Invite code"
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={8}
          placeholder="e.g. K7QF2M"
          returnKeyType="go"
          onSubmitEditing={join}
        />
        <Button title="Join" kind="ink" onPress={join} busy={busy === 'join'} style={{ marginTop: 12 }} />
      </Card>

      {!!msg && <Text style={{ color: C.red, marginBottom: 14, fontSize: 15 }}>{msg}</Text>}

      <Button title="Delete my data" kind="danger" small onPress={forget} style={{ alignSelf: 'flex-start', marginTop: 8 }} />
    </Screen>
  );
}
