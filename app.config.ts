import type { ExpoConfig } from 'expo/config';

const appId = process.env.APP_ID || 'com.yourname.crewfinder';
const mapsKey = process.env.GOOGLE_MAPS_ANDROID_KEY;
const easProjectId = process.env.EAS_PROJECT_ID;

const config: ExpoConfig = {
  name: 'Crew Finder',
  slug: 'crew-finder',
  scheme: 'crewfinder',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  // Dark by default: festivals are mostly at night, and dark screens use less battery on OLED phones.
  userInterfaceStyle: 'dark',
  backgroundColor: '#16110E',
  ios: {
    bundleIdentifier: appId,
    supportsTablet: false,
  },
  android: {
    package: appId,
    adaptiveIcon: {
      backgroundColor: '#FF4F2E',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
  },
  ...(easProjectId ? { extra: { eas: { projectId: easProjectId } } } : {}),
  plugins: [
    'expo-router',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Crew Finder shows you on the map and shares where you are with your crew.',
        locationAlwaysAndWhenInUsePermission:
          'Crew Finder keeps sharing where you are with your crew while your phone is in your pocket. You can stop sharing at any time in the app.',
        locationAlwaysPermission:
          'Crew Finder keeps sharing where you are with your crew while your phone is in your pocket. You can stop sharing at any time in the app.',
        motionUsagePermission: 'Crew Finder uses motion to save battery when you are standing still.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      'expo-image-picker',
      {
        // Only for choosing the festival's site map. No camera or microphone, so those aren't asked for.
        photosPermission: 'Crew Finder opens your photos so you can choose the festival’s site map.',
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    ...(mapsKey ? [['react-native-maps', { androidGoogleMapsApiKey: mapsKey }] as [string, object]] : []),
  ],
};

export default config;
