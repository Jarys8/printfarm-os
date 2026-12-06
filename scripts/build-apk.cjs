#!/usr/bin/env node
/* Builds the Android debug APK through the Gradle wrapper on Windows, Linux
   and macOS, so `npm run android:apk` works from cmd, PowerShell and Git Bash. */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const androidDir = path.join(__dirname, '..', 'android');
const wrapper = path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');

const result = spawnSync(`"${wrapper}" assembleDebug`, {
  cwd: androidDir,
  shell: true,
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status === null ? 1 : result.status);
