#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export EXPO_OFFLINE=1
npx expo prebuild --platform android --no-install
# React Native 0.83's bundled resolver refers to an enum removed in Gradle 9.
node --input-type=module - <<'NODE'
import {readFileSync, writeFileSync} from 'node:fs';
const path = 'node_modules/@react-native/gradle-plugin/settings.gradle.kts';
const old = readFileSync(path, 'utf8');
const fixed = old.replace('id("org.gradle.toolchains.foojay-resolver-convention").version("0.5.0")',
  'id("org.gradle.toolchains.foojay-resolver-convention").version("1.0.0")');
if (fixed !== old) writeFileSync(path, fixed);
NODE
android/gradlew -p android :app:assembleRelease \
  -PreactNativeArchitectures="${NPU_ANDROID_ABIS:-arm64-v8a,armeabi-v7a}" --max-workers=3 --console=plain
