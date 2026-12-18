import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Avatar, Muted } from '../components/ui';
import { angleDiff, bearingDeg, compassPoint, distanceM, fmtAgo, fmtDistance, type LatLng } from '../lib/geo';
import { useCrew, useHeading, useMyLocation, useTick } from '../lib/hooks';
import { C, STATUSES } from '../lib/theme';

/**
 * Points an arrow at a friend or the meet-up. Works without map tiles, which often
 * fail to load when festival networks are overloaded: it only needs GPS, the phone's
 * compass and the friend's last shared position.
 */
export default function Compass() {
  const { crew, target } = useLocalSearchParams<{ crew: string; target: string }>();
  const { state } = useCrew(crew);
  const { pos: me, denied } = useMyLocation();
  const { heading, accuracy } = useHeading();
  useTick(10_000);

  const meetup = target === 'meetup' ? state?.meetup : null;
  const friend = target !== 'meetup' ? state?.members.find((m) => m.id === target) : null;
  const dest: LatLng | null = meetup
    ? { lat: meetup.lat, lng: meetup.lng }
    : friend?.position?.sharing && friend.position.lat != null && friend.position.lng != null
      ? { lat: friend.position.lat, lng: friend.position.lng }
      : null;
  const title = meetup ? `Meet: ${meetup.label}` : (friend?.name ?? 'Friend');

  const dist = me && dest ? distanceM(me, dest) : null;
  const bearing = me && dest ? bearingDeg(me, dest) : null;
  // Smooth the arrow so it turns the short way round instead of spinning past north.
  const shown = useRef(0);
  const turn = bearing != null && heading != null ? bearing - heading : null;
  if (turn != null) shown.current = shown.current + angleDiff(shown.current, turn);

  const arrived = dist != null && dist < 15;
  const buzzed = useRef(false);
  useEffect(() => {
    if (arrived && !buzzed.current) {
      buzzed.current = true;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    if (!arrived) buzzed.current = false;
  }, [arrived]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, padding: 24, alignItems: 'center' }}>
      <Stack.Screen options={{ title }} />
      {!state ? (
        <ActivityIndicator color={C.hot} size="large" style={{ marginTop: 80 }} />
      ) : !dest ? (
        <Muted style={{ marginTop: 40 }}>{friend ? `${friend.name} isn’t sharing their location right now.` : 'That meet-up was cleared.'}</Muted>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 }}>
            {friend && <Avatar name={friend.name} color={friend.color} size={44} />}
            <View>
              <Text style={{ color: C.ink, fontSize: 22, fontWeight: '800' }}>{title}</Text>
              <Muted>
                {friend
                  ? `${STATUSES[friend.position?.status ?? 'ok'].label} · position from ${fmtAgo(friend.position?.recorded_at)}`
                  : meetup?.note
                    ? `“${meetup.note}”`
                    : 'Meet-up point'}
              </Muted>
            </View>
          </View>

          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            {me == null ? (
              <Muted>{denied ? 'Turn on location for Crew Finder in Settings.' : 'Getting your GPS position…'}</Muted>
            ) : heading == null ? (
              <Muted>Your phone’s compass isn’t available. Use the direction below.</Muted>
            ) : (
              <View
                accessibilityLabel={`Arrow pointing ${compassPoint(bearing ?? 0)}`}
                style={{ width: 240, height: 240, borderRadius: 120, borderWidth: 2, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}
              >
                <View style={{ transform: [{ rotate: `${shown.current}deg` }], alignItems: 'center' }}>
                  <View
                    style={{
                      width: 0,
                      height: 0,
                      borderLeftWidth: 44,
                      borderRightWidth: 44,
                      borderBottomWidth: 80,
                      borderLeftColor: 'transparent',
                      borderRightColor: 'transparent',
                      borderBottomColor: arrived ? '#10B981' : C.hot,
                    }}
                  />
                  <View style={{ width: 26, height: 70, backgroundColor: arrived ? '#10B981' : C.hot, borderBottomLeftRadius: 6, borderBottomRightRadius: 6 }} />
                </View>
              </View>
            )}
            <Text style={{ color: C.ink, fontSize: 54, fontWeight: '900', marginTop: 28 }}>
              {dist == null ? '–' : arrived ? 'You’re here' : fmtDistance(dist)}
            </Text>
            {bearing != null && !arrived && (
              <Text style={{ color: C.mute, fontSize: 18, marginTop: 4 }}>
                {compassPoint(bearing)} ({Math.round(bearing)}°)
              </Text>
            )}
            {arrived && <Muted style={{ marginTop: 6 }}>Look around. GPS is only accurate to a few metres.</Muted>}
          </View>

          <Muted style={{ textAlign: 'center', marginBottom: 24 } as object}>
            {accuracy < 2 && heading != null ? 'Compass needs calibrating: wave your phone in a figure 8. ' : ''}
            Hold your phone flat. The arrow points to their last shared spot, so it may be a little behind if they’re moving.
          </Muted>
        </>
      )}
    </View>
  );
}
