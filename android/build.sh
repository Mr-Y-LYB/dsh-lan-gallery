#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
bt=${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}
sdk=${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}
test -f "$sdk" && test -x "$bt/aapt2" || { echo 'Set ANDROID_HOME (API 35 + build-tools 35.0.0)' >&2; exit 1; }
mkdir -p build
work=$(mktemp -d "$PWD/build/apk.XXXXXX")
mkdir -p "$work"/{classes,dex}
"$bt/aapt2" compile --dir res -o "$work/res.zip"
# Keep the preview separate from both the 50108 install and the owner's stable release.
case "${1:-preview}" in
  preview) app_id=cn.dsh.gallery.preview ;;
  unsigned|release) app_id=cn.dsh.gallery.mobile ;;
  viewer) app_id=cn.dsh.gallery.r3.viewer ;;
  *) echo 'Usage: bash build.sh [preview|unsigned|release|viewer]'; exit 2 ;;
esac
"$bt/aapt2" link --rename-manifest-package "$app_id" -I "$sdk" --manifest AndroidManifest.xml -A assets -R "$work/res.zip" --auto-add-overlay -o "$work/app.apk"
java -m jdk.compiler/com.sun.tools.javac.Main -Xlint:-options -encoding UTF-8 -source 8 -target 8 \
  -bootclasspath "$bt/core-lambda-stubs.jar:$sdk" -d "$work/classes" src/*.java
"$bt/d8" --min-api 29 --lib "$sdk" --output "$work/dex" "$work"/classes/cn/dsh/gallery/*.class
(cd "$work/dex" && zip -q -0 ../app.apk classes.dex)
"$bt/zipalign" -f 4 "$work/app.apk" "$work/aligned.apk"
mode=${1:-preview}
code=$(python3 ci/version.py)
if [[ "$mode" == unsigned ]]; then
  cp "$work/aligned.apk" build/unsigned.apk
  exit 0
fi
out=build/DSH-Gallery-$code-$mode.apk
if [[ "$mode" == preview ]]; then
  ks="$PWD/build/debug.jks"
  if [[ ! -f "$ks" ]]; then
    keytool -genkeypair -keystore "$ks" -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Android Debug,O=Dshgallery,C=CN'
  fi
  chmod 600 "$ks"
  "$bt/apksigner" sign --ks "$ks" --ks-pass pass:android --out "$out" "$work/aligned.apk"
else
  # apksigner prompts on the terminal. Do not accept a password as an argument.
  ks="${DSHGALLERY_KEYSTORE:?Set DSHGALLERY_KEYSTORE to an existing keystore outside the source tree}"
  [[ -f "$ks" && "$(realpath "$ks")" != "$(realpath ..)"/* ]] || { echo 'Keep your key outside this project'; exit 2; }
  expected=${DSHGALLERY_CERT_SHA256:-}
  if [[ "$mode" == viewer ]]; then
    expected=ecad67b77fb9d56556d9cffc46834b6400e81a4a57cd763ccb20d65917ea45fc
  fi
  [[ "$expected" =~ ^[a-f0-9]{64}$ ]] || { echo 'Set DSHGALLERY_CERT_SHA256 to the verified lowercase signing fingerprint without colons'; exit 2; }
  "$bt/apksigner" sign --ks "$ks" --ks-key-alias "${DSHGALLERY_ALIAS:-dshgallery}" --out "$work/signed.apk" "$work/aligned.apk"
  actual=$("$bt/apksigner" verify --print-certs "$work/signed.apk" | awk '/^Signer #1 certificate SHA-256 digest:/ {print $NF}')
  [[ "$actual" == "$expected" ]] || { echo 'Wrong signing certificate'; exit 2; }
  mv "$work/signed.apk" "$out"
fi
"$bt/apksigner" verify --verbose "$out"
"$bt/aapt" dump badging "$out" | grep -E '^(package|sdkVersion|targetSdkVersion|launchable-activity|uses-permission):'
sha256sum "$out"
