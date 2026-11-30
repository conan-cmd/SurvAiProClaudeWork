# SurvAIPro mobile (App Store & Google Play)

Native iOS/Android apps built with Capacitor. The apps load the live web app
(`app.survaipro.com`) inside a native shell, so **every web feature appears in
the store apps automatically — no mobile release needed for app changes**.
This folder is completely separate from the web build: Vercel ignores it and
the root typecheck excludes it.

- App ID: `com.survaipro.app` (same on both stores)
- Name: SurvAIPro
- Icons/splash: generated into both platforms from `assets/` (regenerate with
  `npx @capacitor/assets generate --iconBackgroundColor '#0F172A' --splashBackgroundColor '#0F172A'`)
- Camera/microphone permissions are configured on both platforms (survey
  photos, dictation, the voice assistant).

After changing `capacitor.config.ts`, run `npx cap copy` (or `npx cap sync`
on a machine with the native toolchains).

## Building for Google Play (can be done on Windows)

1. Install Android Studio.
2. Open the `mobile/android` folder in Android Studio; let Gradle sync.
3. Build → Generate Signed App Bundle → create a new keystore.
   **Keep the keystore file + passwords somewhere safe forever** — losing it
   means you can never update the app on Play.
4. Upload the `.aab` to Google Play Console → create the app (SurvAIPro,
   Business category) → fill the listing (description, screenshots, icon) →
   privacy policy URL: `https://app.survaipro.com/privacy`.
5. Data-safety form: declares account creation, email, photos uploaded by the
   user; data encrypted in transit; no ads.

## Building for the App Store (needs a Mac, or Codemagic cloud build)

No Mac? Use Codemagic (codemagic.io — free tier covers this):
1. Sign in with GitHub, add this repo, choose the Capacitor iOS workflow with
   project path `mobile`.
2. Connect App Store Connect (App Manager API key from
   appstoreconnect.apple.com → Users & Access → Integrations) and let
   Codemagic manage signing certificates automatically.
3. Build → it uploads straight to TestFlight; promote to App Store from
   App Store Connect.

With a Mac: `cd mobile/ios/App && pod install`, open `App.xcworkspace` in
Xcode, set your signing team, Product → Archive → Distribute.

## Store listing notes

- Keep descriptions honest about requiring a SurvAIPro account.
- Apple review: sign in with a demo account (create one for review, e.g.
  applereview@survaipro.com) and supply its credentials in the review notes.
- Phase 2 (planned): native push notifications for deposit paid / proposal
  signed / nudge replies — strengthens Apple's "app-like" expectations.
