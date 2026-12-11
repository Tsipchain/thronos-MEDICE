# ThronomedICE Mobile App — Build Guide

## Prerequisites

```bash
npm install -g @expo/eas-cli
eas login          # create a free account at expo.dev
```

## First-time setup

### 1. Firebase files (required for push notifications)

Create a Firebase project at [console.firebase.google.com](https://console.firebase.google.com):

- Add an **iOS app** with bundle ID `io.thronos.medice` → download `GoogleService-Info.plist` → place in `mobile/`
- Add an **Android app** with package `io.thronos.medice` → download `google-services.json` → place in `mobile/`

### 2. Link your EAS project

```bash
cd mobile
eas init          # creates the project on expo.dev, fills projectId in app.json
```

### 3. Generate native folders

```bash
npm install
npx expo prebuild --clean   # generates android/ and ios/ from app.json config
```

This auto-applies:
- BLE permissions + background mode (iOS)
- BLUETOOTH_SCAN / BLUETOOTH_CONNECT (Android 12+)
- Firebase GoogleServices files

---

## Build commands

| Target | Command |
|---|---|
| iOS simulator (dev) | `npm run build:dev` |
| Internal TestFlight / APK | `npm run build:preview` |
| App Store / Play Store | `npm run build:ios` / `npm run build:android` |

Builds run on Expo’s cloud — no Xcode/Android Studio required on your machine.

## Submit to stores

```bash
npm run submit:ios       # uploads to TestFlight / App Store
npm run submit:android   # uploads to Google Play internal track
```

For iOS submission, fill in `eas.json`:
- `appleId` — your Apple ID email
- `ascAppId` — App Store Connect app ID (from appstoreconnect.apple.com)
- `appleTeamId` — your Apple Developer team ID

---

## Local development (without a build)

```bash
npm run prebuild    # only needed once, or after native dependency changes
npm run ios        # opens in Xcode simulator
npm run android    # opens in Android emulator
```

## Environment variables

The API origin is fixed in the app source to the ThronomedICE Railway API and cannot be changed from the Settings screen. Do not put an API token or service secret in the client build.

The current `app.json` still contains a placeholder EAS project ID. The iOS and Android Firebase configuration files are also absent from this repository and are required by the current Expo configuration. Until the real project ID and those files are supplied to the build environment, EAS cannot produce the signed app packages.

New sessions store the bearer token in iOS Keychain / Android Keystore through `expo-secure-store`. On first startup, a legacy token in AsyncStorage is moved to secure storage and then removed. Rebuild the native projects after adding this plugin, and include sign-in, upgrade migration, and sign-out in device acceptance.

Before sharing an APK or IPA, test account creation/login, each supported BLE device, reconnection, profile switching, permissions, payment return, and push-notification behavior on physical Android and iOS devices. The current source code alone is not evidence that a device protocol or release build works.

The Railway API URL is set at runtime in the app’s Settings screen.
