// Defines the background location task. Must load before anything else.
import '../lib/tracking';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SessionProvider } from '../lib/session';
import { C } from '../lib/theme';
import { resumeIfNeeded } from '../lib/tracking';

export default function RootLayout() {
  useEffect(() => {
    resumeIfNeeded();
  }, []);
  return (
    <SessionProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.bg },
          headerTintColor: C.ink,
          headerTitleStyle: { fontWeight: '800' },
          contentStyle: { backgroundColor: C.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Crew Finder' }} />
        <Stack.Screen name="crew/[id]" options={{ title: '' }} />
        <Stack.Screen name="compass" options={{ title: 'Find', presentation: 'modal' }} />
        <Stack.Screen name="festival-map" options={{ title: 'Festival map' }} />
      </Stack>
    </SessionProvider>
  );
}
