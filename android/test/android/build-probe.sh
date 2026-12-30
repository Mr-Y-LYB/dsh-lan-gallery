#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
bt=${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}
sdk=${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}
[[ -n "${TEST_OUTPUT:-}" || -f build/debug.jks ]] || { echo "Run ./build.sh first"; exit 1; }
work=$(mktemp -d "$PWD/build/probe.XXXXXX")
mkdir -p "$work"/{classes,dex}
manifest=test/android/AndroidManifest.xml
if [[ -n "${TEST_OUTPUT:-}" ]]; then
  sed 's/cn.dsh.gallery.preview/cn.dsh.gallery.mobile/' "$manifest" > "$work/AndroidManifest.xml"
  manifest="$work/AndroidManifest.xml"
fi
"$bt/aapt2" link -I "$sdk" --manifest "$manifest" -o "$work/apk.zip"
java -m jdk.compiler/com.sun.tools.javac.Main -Xlint:-options -encoding UTF-8 -source 8 -target 8 \
  -bootclasspath "$bt/core-lambda-stubs.jar:$sdk" -d "$work/classes" test/android/Probe.java
"$bt/d8" --min-api 29 --lib "$sdk" --output "$work/dex" "$work"/classes/cn/dsh/gallery/probe/*.class
(cd "$work/dex" && zip -q -0 ../apk.zip classes.dex)
"$bt/zipalign" -f 4 "$work/apk.zip" "$work/aligned.apk"
if [[ -n "${TEST_OUTPUT:-}" ]]; then
  cp "$work/aligned.apk" "$TEST_OUTPUT"
  exit 0
fi
"$bt/apksigner" sign --ks build/debug.jks --ks-pass pass:android --out build/probe.apk "$work/aligned.apk"
"$bt/apksigner" verify build/probe.apk
