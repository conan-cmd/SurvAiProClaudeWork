import type { CapacitorConfig } from "@capacitor/cli"

// SurvAIPro mobile shell: the native apps load the live web app, so every
// feature shipped to app.survaipro.com appears in the store apps with no
// mobile release. This folder is fully separate from the web build — Vercel
// never looks at it.
const config: CapacitorConfig = {
  appId: "com.survaipro.app",
  appName: "SurvAIPro",
  webDir: "www",
  server: {
    // Load production directly; cookies (NextAuth session) persist natively.
    url: "https://app.survaipro.com",
    allowNavigation: [
      "app.survaipro.com",
      "accounts.google.com",
      "login.microsoftonline.com",
      "oauth.pipedrive.com",
      "*.stripe.com",
      "login.xero.com",
    ],
  },
  ios: {
    contentInset: "automatic",
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: "#0F172A",
      showSpinner: false,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#0F172A",
    },
  },
}

export default config
