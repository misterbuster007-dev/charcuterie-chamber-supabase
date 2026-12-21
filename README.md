# Charcuterie Hub

Charcuterie Hub tracks curing, fermentation, EQ, batches, weigh-ins, and chamber sensors. Render serves the web app from `www/`. The Android app uses Capacitor, and Supabase handles accounts, data, and scheduled alerts.

## Run and test

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npm test
npm run test:lessons
```

The lesson check runs all six guides at 320 and 390 CSS pixels in a local browser fixture with scripted clicks and simulated saves. It uses Edge on Windows by default. Set `CHARCUTERIE_TEST_BROWSER` to a Chromium browser executable on other setups.

Run `npm run test:release` before pushing a Render release. It runs both suites above. The phone check also loads the real sign-in, signup confirmation, and password reset pages at both widths using a local Auth stub.

To open the web app locally, run `python3 -m http.server 8000 --directory www` and visit `http://localhost:8000`. The app uses the Supabase project configured in `www/core/supabaseClient.js`. Use a disposable account for any test that writes data.

## Android

Use JDK 21 and Android SDK Platform 37 with its build tools. Set `ANDROID_HOME` to your SDK directory or set `sdk.dir` in `android/local.properties`. The checked-in Gradle wrapper supplies the Gradle version. On Linux or WSL, from the repository root:

```sh
npm ci
npx --no-install cap sync android
cd android
bash ./gradlew :app:assembleDebug
```

On Windows, run `gradlew.bat :app:assembleDebug` in `android`. The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk` relative to the repository root.

For Google Play, set `CHARCUTERIE_UPLOAD_KEYSTORE` to the upload keystore path and `CHARCUTERIE_UPLOAD_PASSWORD` through your local signing environment. Run `:app:bundleRelease` with the same wrapper. The release bundle is written to `android/app/build/outputs/bundle/release/app-release.aab`. Check `applicationId`, `versionCode`, and `versionName` in `android/app/build.gradle` before uploading. Firebase push builds also need the project's `android/app/google-services.json`.

## Deploy

The Render site deploys from GitHub `main`. Edge Functions deploy separately to the linked Supabase project. For the alert worker, run the tests, confirm the project's cron secret and existing JWT setting, then deploy just `evaluate-chamber-alerts` and verify the active function version.

Keep local build output and disposable fixtures under `dist/`. The Home Assistant add-on has its own [setup notes](home_assistant_bridge/README.md).
