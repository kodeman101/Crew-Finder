# Crew Finder

An iPhone and Android app for finding your friends at festivals and concerts. Each phone shares its GPS position with your crew over mobile data, even while it's in your pocket. Everyone sees each other on a live map with distance, direction and how fresh each position is.

**What it does**

- **Crews and invite codes.** Start a crew for an event, then send friends the 6-character code to join. You don't need an email or password, just a name and a pin colour.
- **Live map.** Friends' pins show how far away and in which direction they are, their battery level and when their position was last updated. Old pins fade.
- **Background sharing.** Your location keeps updating with the screen locked. There's a **Live** mode (about every 15 to 30 seconds while you move) and a **Battery saver** mode (every few minutes).
- **Bad-signal proof.** GPS works without signal. When the network is jammed, your newest position is saved on the phone and sent as soon as a bar of signal comes back. Uploads are throttled to save data and battery.
- **Works offline.** The phone keeps a copy of your crews, your friends' last positions and the meet-up point. If you open the app with no signal, you still see them, and the Find compass still points the way. It catches up as soon as you have signal.
- **Statuses.** All good, On the move, Heading to meet-up, Low battery or **Need help**. "Need help" puts a red banner and a vibration on everyone's phone.
- **Meet-up point.** Long-press the map to drop it, choose a time ("in 30 min", "after this set") and add a note.
- **Find compass.** A big arrow and distance point you to a friend or the meet-up. It doesn't need map tiles, so it still works when the map won't load in a crowd.
- **Festival map.** Add the festival's own site map from your photos and line it up with the real map once. Then everyone in the crew sees each other and the meet-up on it. Each phone keeps a copy, so it still works with no signal.
- **Privacy.** Only people in your crews can see you. Turning sharing off hides your position straight away. "Delete my data" removes everything, including the offline copy on your phone. Leaving a crew removes that crew's copy. The festival map picture is kept in a private Supabase folder that only your crew can open.


## Screenshots

Mock-ups of the main screens (sample names, stand-in map).

| Home | Live map | Status and crew | Find compass |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/1-home.png" width="200" alt="Home screen with crews and join box"> | <img src="docs/screenshots/2-live-map.png" width="200" alt="Live map with friends' pins and a help alert"> | <img src="docs/screenshots/3-status-meetup-crew.png" width="200" alt="Status, meet-up and crew list"> | <img src="docs/screenshots/4-find-compass.png" width="200" alt="Compass arrow pointing to a friend"> |

---

## Website on GitHub (nothing else needed)

The `web/public` folder is a website version of Crew Finder that runs entirely on GitHub. GitHub Pages hosts the page, and each crew's data is kept in a secret gist on the GitHub account of the person who started the crew. There's no other server, no Supabase and no Netlify. Friends don't need an account or an app: they open the invite link in Safari or Chrome.

It shares your location **only while the page is open and the screen is on**. Friends' pins refresh every 10 to 30 seconds, depending on how big the crew is. Web crews are separate from the phone app's Supabase crews.

**Put it online (one time, about 2 minutes):**

1. Free GitHub Pages needs a **public** repo (with GitHub Pro it can be private). The repo holds no keys or passwords.
2. Open **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions** (best: the workflow in `.github/workflows/pages.yml` then publishes `web/public` every time `main` changes). If you leave it on **Deploy from a branch** (`main`, `/ (root)`), it works too: the `index.html` at the top of the repo forwards to `web/public/`.
3. With **GitHub Actions**, open **Actions → Deploy website to GitHub Pages → Run workflow** once.
4. Open **https://kodeman101.github.io/Crew-Finder/**. In Safari, tap **Share → Add to Home Screen**.

A demo with sample friends and a pretend festival map is at `/demo.html` on the same site. It needs no GitHub account and shares nothing.

**Start a crew (only the person starting it, once):** Tap **Create crew → Connect GitHub**. The link opens GitHub's new-token page with only the **gist** box ticked. Set **Expiration** to last past the festival, tap **Generate token**, copy it and paste it into Crew Finder.

**Invite friends:** Tap **Send invite** and send the link. Friends open it, pick a name and they're in. Turn on **Share my location**, allow location when asked, and keep the page open in front.

**Festival map:** On the crew screen, tap **Add festival map** and choose the festival's own site map (a screenshot from their website or app, or a straight-on photo of the printed map). Then match a few places on the picture with the real map, like the main stage and the entrance: tap the place on the picture, then tap it on the real map, or tap **I'm standing here** if you're on it. Two spots work for a map that's drawn to scale; three or more also fix a map that's squashed or stretched. The picture is laid over the real map so you can check it lines up, and you can drag any numbered spot to adjust it. Tap **Save for the crew** and everyone sees each other, and the meet-up, on the festival map. **Street map** on the map switches back. Anyone in the crew can add, line up again or remove it. If you're setting it up before you go, the search box finds the festival's town or venue on the real map.

**How it works, and what to know:**

- Names, positions, statuses and the meet-up are comments on the crew's gist, each encrypted (AES-256) in the browser. The key is only in the invite link, after the `#`, which browsers never send to any server. GitHub only stores scrambled text.
- The invite link also carries your GitHub token, so friends can post to the crew without a GitHub account. The token can only touch gists, but **anyone with the link could read or change your gists**. Make a token just for Crew Finder, give it an expiry, and only send links to friends. Deleting the token at [github.com/settings/tokens](https://github.com/settings/tokens) cuts off every link at once.
- **Leave this crew** removes only you. **End crew for everyone** (for whoever started it) deletes the gist and everything in it.
- GitHub allows about 500 updates an hour per account, shared by the whole crew, so uploads are spaced out by crew size: about every 15 seconds for 2 people, every 50 seconds for 6, and every 80 seconds for 10. If you're standing still, it updates every 2 minutes. Status changes and "stop sharing" go straight away. A crew holds up to 40 people.
- Everyone in a crew holds the same key and token, so a crew member who knew how could change other people's entries. It's built for a group of friends who trust each other.
- The festival map picture is saved in the crew's gist as `festival-map.txt`, encrypted the same way. Big photos are shrunk to under about 640 KB first, so they fit GitHub's 1 MB per file. Each phone downloads it once and keeps a copy.
- The street map pictures, and the place search on the festival map screen, come from OpenStreetMap (free, no account). The search sends only what you type. The Find compass works without either.

**Try it on your computer:** `python3 -m http.server 8000 --directory web/public`, then open http://localhost:8000.

## 1. Set up the free backend (about 10 minutes)

The app uses [Supabase](https://supabase.com) for sign-in, the database and live updates. The free plan is plenty for a group of friends.

1. Sign up at supabase.com and create a **New project**. Pick the region closest to you, for example Sydney.
2. Open **SQL Editor > New query**. Paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**. It creates the tables, privacy rules, invite codes and the private storage for festival map pictures, and it's safe to run again. **Already set up from an earlier version?** Run it again to add the festival map.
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

**Expo Go limit:** it only shares your location while the app is open on screen. Everything else works, including the festival map. That's fine for testing, but at a festival you want the full build below.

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

**Built the app before the festival map was added?** Build it again and send friends the new version. Choosing a picture needs native code that an older build doesn't have, so an `eas update` alone isn't enough.

When someone first turns on sharing, the phone asks for location permission. On iPhone, choose **Allow While Using App**. Crew Finder then asks to change it to **Always**, which is what keeps sharing going with the screen locked.

## 4. At the festival

- **Before you go in.** Charge up, open the app, switch on **Share my location** and set a meet-up point.
- **Festival map.** Add it while you still have good signal (see below), and get everyone to open the crew once so their phone downloads it.
- **Saving battery.** Use **Battery saver** for long days and switch to **Live** when you're actually looking for each other.
- **Finding someone.** If the map won't load, tap **Find** next to a friend and follow the arrow. Hold the phone flat, and if the arrow seems off, wave the phone in a figure 8 to recalibrate the compass.
- **Old positions.** A pin that's 20+ minutes old means that person has no signal or has stopped sharing. Go to the meet-up point.
- **No signal at all.** The app opens with the crew as you last saw it. The map says "No signal · saved copy from …" so you know how old it is. Tiles may not load, but the pins, the meet-up and the Find compass still work.

**Adding the festival map:** On the crew screen, tap **Add festival map** and choose the festival's own site map from your photos (a screenshot from their website or app, or a straight-on photo of the printed map). Then match a few places on the picture with the real map, like the main stage and the entrance: tap the place on the picture, then tap it on the real map, or tap **I'm standing here** if you're on it. Two spots work for a map that's drawn to scale; three or more also fix a map that's squashed or stretched. The picture is laid over the real map so you can check it lines up, and you can drag any numbered spot to adjust it. Tap **Save for the crew** and everyone sees the festival map. **Street map** at the bottom of the map switches back, and long-press still sets the meet-up. Anyone in the crew can add it, line it up again or remove it. If you're setting it up before you go, the search box finds the festival's town or venue. Big photos are shrunk before uploading, so it uses little data. If the last person leaves a crew, its festival map is removed.

## How it works

```
phone GPS ──> app (throttle, save if offline) ──mobile data──> Supabase ──live updates──> friends' apps (keep a copy for no signal)
```

- `src/lib/tracking.ts`: background location task, throttling, offline save-and-retry, and starting and stopping sharing
- `src/lib/hooks.ts`: live crew data (realtime plus a 30-second refresh as a safety net), your on-screen position, and the compass heading
- `src/lib/api.ts`: all database calls
- `src/lib/cache.ts`: the offline copy on the phone (who you are, your crews, friends' last positions, the meet-up and the festival map's line-up), so the app opens with no signal
- `src/lib/festmap.ts`: the maths that lines the festival map picture up with the real map (the same method as the website version)
- `src/lib/pictures.ts`: choosing, shrinking, uploading and keeping a copy of the festival map picture
- `src/app/index.tsx`: name and colour, your crews, create and join
- `src/app/crew/[id].tsx`: map, sharing switch, status, meet-up, friend list
- `src/app/compass.tsx`: the Find arrow
- `src/app/festival-map.tsx`: adding and lining up the festival map
- `src/components/PictureMap.tsx`: the festival map picture with pins, drag and pinch-to-zoom
- `supabase/schema.sql`: tables, privacy rules (row-level security), invite codes, festival map picture storage and account deletion

Checks: `npm run typecheck` and `npm test` (distance and direction maths, the offline copy and the festival map line-up).

## Ideas for later

- Push notifications when a friend taps "Need help", even if your app is closed (with `expo-notifications`)
- Bluetooth "nearby" detection for when there's no signal at all
