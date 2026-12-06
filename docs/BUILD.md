# Desktop, Android and server builds

The web app is wrapped from the same `dist/` output:

- **Windows** — Electron, packaged by electron-builder as a portable `.exe`
- **Linux** — Electron AppImage + tar.gz
- **macOS** — Electron dmg + zip
- **Android** — Capacitor, packaged by Gradle as a debug-signed `.apk`
- **Docker / LAN server** — Node serves `dist/` plus the discovery API

## Windows

```bash
npm install
npm run dist:win
```

Output: `release/PrintFarm-OS-1.0.4-portable.exe` (about 75 MB, Windows x64).

The script disables `signAndEditExecutable` so packaging also works on Windows
accounts without the symlink privilege needed by electron-builder's signing
tools. The app is unsigned, so SmartScreen may ask for confirmation on first
run. Run `npm run electron` to launch the desktop build during development.

Electron loads `dist/index.html` from disk. Farm data is stored in the Electron
profile (`localStorage`), separate from the browser copy.

## Linux

Build on a Linux machine (electron-builder cross-builds Linux targets from Linux
only):

```bash
npm install
npm run dist:linux
```

Output in `release/`: `PrintFarm OS-1.0.4.AppImage` and a `.tar.gz` archive.

The AppImage contains the Electron main process, so network discovery and camera
previews work exactly like on Windows. `chmod +x` the AppImage before the first
run. Debian/Ubuntu may need `libfuse2` for AppImage; the tar.gz needs no extras.

## macOS

Build on a macOS machine:

```bash
npm install
npm run dist:mac
```

Output in `release/`: `PrintFarm OS-1.0.4.dmg` and a `.zip`. The app is unsigned
and not notarized, so Gatekeeper asks for confirmation on first launch (right
click → Open, or `xattr -dr com.apple.quarantine`). Signing needs an Apple
Developer certificate and `CSC_LINK`/`CSC_KEY_PASSWORD`.

## Linux with Docker

A multi-stage image builds the web app and serves it with the LAN discovery API:

```bash
docker compose up -d --build     # http://localhost:8080
docker compose down
```

Or without Compose:

```bash
docker build -t printfarm-os .
docker run -d --name printfarm -p 8080:8080 printfarm-os
```

Discovery needs to reach your real subnet. On Linux run the container with host
networking — uncomment `network_mode: host` in `docker-compose.yml` and remove
the `ports:` block. With Docker Desktop (macOS/Windows) or bridge networking the
scan only sees the container network, but cameras still work because they load
directly from the printer in your browser.

Environment: `PORT` (default 8080), `HOST` (default `0.0.0.0` in the image). The
container exposes `/api/health`, `/api/scan` and `/api/probe?url=`.

## Android

Requirements:

- JDK 17 (`JAVA_HOME`)
- Android SDK with `platforms;android-34` and `build-tools;34.0.0`
  (`ANDROID_HOME`, or `sdk.dir` in `android/local.properties`)

```bash
npm run android:apk
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk` (about 4 MB).

The APK is **debug-signed**, which is fine for sideloading but not for Google
Play. For a store build, create a release keystore and configure
`android/app/build.gradle` with your signing config, then run
`gradlew assembleRelease`.

Capacitor serves the app from `dist/` inside a WebView; `localStorage` persists
on the device. App ID: `com.jarys8.printfarmos`, label: “PrintFarm OS”.

## Release upload

Both artifacts are attached to the GitHub release for the current version:

https://github.com/Jarys8/printfarm-os/releases

Artifacts are intentionally kept out of git (`release/`, `*.apk` in
`.gitignore`); the repository contains the source and build configuration.
