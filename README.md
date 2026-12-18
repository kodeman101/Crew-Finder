# Crew Finder

An iPhone and Android app for finding your friends at festivals and concerts. Each phone shares its GPS position with your crew over mobile data, even while it's in your pocket. Everyone sees each other on a live map with distance, direction and how fresh each position is.

**What it does**

- **Crews and invite codes.** Start a crew for an event, then send friends the 6-character code to join. You don't need an email or password, just a name and a pin colour.
- **Live map.** Friends' pins show how far away and in which direction they are, their battery level and when their position was last updated. Old pins fade.
- **Background sharing.** Your location keeps updating with the screen locked. There's a **Live** mode (about every 15 to 30 seconds while you move) and a **Battery saver** mode (every few minutes).
- **Bad-signal proof.** GPS works without signal. When the network is jammed, your newest position is saved on the phone and sent as soon as a bar of signal comes back. Uploads are throttled to save data and battery.
- **Statuses.** All good, On the move, Heading to meet-up, Low battery or **Need help**. "Need help" puts a red banner and a vibration on everyone's phone.
- **Meet-up point.** Long-press the map to drop it, choose a time ("in 30 min", "after this set") and add a note.
- **Find compass.** A big arrow and distance point you to a friend or the meet-up. It doesn't need map tiles, so it still works when the map won't load in a crowd.
- **Privacy.** Only people in your crews can see you. Turning sharing off hides your position straight away. "Delete my data" removes everything.


## Screenshots

Mock-ups of the main screens (sample names, stand-in map).

| Home | Live map | Status and crew | Find compass |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/1-home.png" width="200" alt="Home screen with crews and join box"> | <img src="docs/screenshots/2-live-map.png" width="200" alt="Live map with friends' pins and a help alert"> | <img src="docs/screenshots/3-status-meetup-crew.png" width="200" alt="Status, meet-up and crew list"> | <img src="docs/screenshots/4-find-compass.png" width="200" alt="Compass arrow pointing to a friend"> |

---

## Web version on Netlify (no Supabase needed)

The `web/` folder is a website version of Crew Finder that runs entirely on Netlify: the page, one small server function (`web/netlify/functions/api.mjs`) and Netlify's built-in storage (Netlify Blobs). There are no accounts, keys or settings to fill in. Anyone can open it in Safari or Chrome with nothing to install.

It shares your location **only while the page is open and the screen is on**, and friends' pins refresh about every 8 seconds. Web crews are separate from the phone app's Supabase crews.

**Put it online (works from a phone):**

1. Go to [app.netlify.com](https://app.netlify.com) and sign up with GitHub.
2. Choose **Add new project → Import an existing project → GitHub**, then pick **crew-finder**.
3. Leave every setting as it is (Netlify reads `netlify.toml`) and tap **Deploy**.
4. Open the link it gives you, like `https://crew-finder-abc123.netlify.app`. In Safari, tap **Share → Add to Home Screen**.

Each time you push changes to GitHub, Netlify updates the site by itself. Netlify Drop (drag and drop) won't work for this version, because drag-and-drop deploys don't include the server function.

**Using it:** Pick a name, start a crew and tap **Send invite**. Friends open the link, pick a name and they're in. Turn on **Share my location**, allow location when asked, and keep the page open in front.

**How it keeps things private:** Each browser makes a random id and secret key, stored on that phone. Only members of a crew can see that crew, and only you can change your own location. Clearing the browser's data means starting again with a new name.

**Try it on your computer:** `npm i -g netlify-cli`, then run `netlify dev` in the repo folder.

## 1. Set up the free backend (about 10 minutes)

The app uses [Supabase](https://supabase.com) for sign-in, the database and live updates. The free plan is plenty for a group of friends.

1. Sign up at supabase.com and create a **New project**. Pick the region closest to you, for example Sydney.
2. Open **SQL Editor > New query**. Paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**. It creates the tables, privacy rules and invite codes, and it's safe to run again.
3. Open **Authentication > Sign In / Providers** and switch on **Allow anonymous sign-ins**.
4. Open **Project Settings > API Keys** (or press **Connect** on the project home page). Copy the **Project URL** and the **publishable key**.

> On the free plan, Supabase pauses a project after a week with no use. Open the dashboard a day before the festival and press **Restore** if it's paused.

## 2. Try it on your phone with Expo Go (no Apple account needed)

You need a computer with [Node.js](https://nodejs.org) (the LTS version).

```bash
cd crew-finder
npm install
cp .env.example .env          # then open .env and paste your Project URL and publishable key
npx expo start
```

1. Install **Expo Go** from the App Store or Google Play.
2. Scan the QR code shown in the terminal with your phone's camera.
3. Enter your name, create a crew, and get a friend to join with the code.

**Expo Go limit:** it only shares your location while the app is open on screen. That's fine for testing, but at a festival you want the full build below.

If Expo Go says the project's SDK isn't supported, run `npx expo install expo@latest --fix` and try again.

## 3. Build the real app (background sharing)

Builds run in the cloud with [EAS](https://expo.dev/eas), so you don't need a Mac or Xcode.

1. Make a free account at expo.dev, then run:
   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```
2. `init` prints a project ID. Paste it into `.env` as `EAS_PROJECT_ID`.
3. In `.env`, set `APP_ID` to something unique to you, like `com.yourname.crewfinder`.

**Android friends:**

```bash
npx eas-cli@latest build --profile preview --platform android
```

You get a link to an `.apk` file. Friends open it on their phone to install. For Google Maps on these builds, add a free Google Maps API key as `GOOGLE_MAPS_ANDROID_KEY` in `.env`. The Expo docs explain how to get one, under "react-native-maps".

**iPhone friends:** Apple requires the Apple Developer Program, which costs US$99 a year. After you've joined:

```bash
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest submit --platform ios
```

Then open App Store Connect and go to **TestFlight**. Add friends as testers by email, and they install the app through Apple's TestFlight app. You can add up to 100 people with App Store Connect access straight away. People outside that need a quick Apple beta review, which usually takes about a day.

When someone first turns on sharing, the phone asks for location permission. On iPhone, choose **Allow While Using App**. Crew Finder then asks to change it to **Always**, which is what keeps sharing going with the screen locked.

## 4. At the festival

- **Before you go in.** Charge up, open the app, switch on **Share my location** and set a meet-up point.
- **Saving battery.** Use **Battery saver** for long days and switch to **Live** when you're actually looking for each other.
- **Finding someone.** If the map won't load, tap **Find** next to a friend and follow the arrow. Hold the phone flat, and if the arrow seems off, wave the phone in a figure 8 to recalibrate the compass.
- **Old positions.** A pin that's 20+ minutes old means that person has no signal or has stopped sharing. Go to the meet-up point.

## How it works

```
phone GPS ──> app (throttle, save if offline) ──mobile data──> Supabase ──live updates──> friends' apps
```

- `src/lib/tracking.ts`: background location task, throttling, offline save-and-retry, and starting and stopping sharing
- `src/lib/hooks.ts`: live crew data (realtime plus a 30-second refresh as a safety net), your on-screen position, and the compass heading
- `src/lib/api.ts`: all database calls
- `src/app/index.tsx`: name and colour, your crews, create and join
- `src/app/crew/[id].tsx`: map, sharing switch, status, meet-up, friend list
- `src/app/compass.tsx`: the Find arrow
- `supabase/schema.sql`: tables, privacy rules (row-level security), invite codes and account deletion

Checks: `npm run typecheck` and `npm test` (distance and direction maths).

## Ideas for later

- Push notifications when a friend taps "Need help", even if your app is closed (with `expo-notifications`)
- An offline festival site map you download before the day
- Bluetooth "nearby" detection for when there's no signal at all
