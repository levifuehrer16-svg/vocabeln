#!/usr/bin/env bash
set -euo pipefail

# Builds and signs a standalone offline Android APK (V2/V2.4/vocabeln-v2.4.0.apk)
# directly using Android SDK build-tools (aapt2, d8, zipalign, apksigner) + javac.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
V2_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BUILD_DIR="${SCRIPT_DIR}/build"
ASSETS_WWW="${BUILD_DIR}/assets/www"
OUT_APK="${1:-${V2_DIR}/V2.4/vocabeln-v2.4.0.apk}"

ANDROID_SDK="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="${ANDROID_SDK}/build-tools/35.0.0"
PLATFORM_JAR="${ANDROID_SDK}/platforms/android-35/android.jar"

AAPT2="${BUILD_TOOLS}/aapt2"
D8="${BUILD_TOOLS}/d8"
ZIPALIGN="${BUILD_TOOLS}/zipalign"
APKSIGNER="${BUILD_TOOLS}/apksigner"

echo "=== Vocabeln V2.4.0 Android APK Builder ==="
echo "V2 dir:      ${V2_DIR}"
echo "Android SDK: ${ANDROID_SDK}"

rm -rf "${BUILD_DIR}"
mkdir -p \
  "$(dirname "${OUT_APK}")" \
  "${BUILD_DIR}/compiled_res" \
  "${BUILD_DIR}/gen" \
  "${BUILD_DIR}/classes" \
  "${BUILD_DIR}/dex" \
  "${ASSETS_WWW}" \
  "${SCRIPT_DIR}/res/mipmap-xxxhdpi" \
  "${SCRIPT_DIR}/res/mipmap-xhdpi"

# 1. Copy app icons into mipmap resources only if missing (do_not_edit_paths guard)
[[ -f "${SCRIPT_DIR}/res/mipmap-xxxhdpi/ic_launcher.png" ]] || cp "${V2_DIR}/icons/icon-512.png" "${SCRIPT_DIR}/res/mipmap-xxxhdpi/ic_launcher.png"
[[ -f "${SCRIPT_DIR}/res/mipmap-xhdpi/ic_launcher.png" ]] || cp "${V2_DIR}/icons/icon-192.png" "${SCRIPT_DIR}/res/mipmap-xhdpi/ic_launcher.png"

# 2. Bundle all runtime web assets into build/assets/www/
echo "[1/7] Staging V2.4.0 web assets..."
WEB_FILES=(
  "index.html"
  "style.css"
  "design-system.css"
  "app.js"
  "abitur.js"
  "abitur-tasks.json"
  "ai-router.js"
  "anti-shelf-help.js"
  "audio-engine.js"
  "backup-sync.js"
  "entitlement-service.js"
  "quick-share.js"
  "book-reader.js"
  "cross-translate.js"
  "daily-loop.js"
  "dopamine-feed.js"
  "feed-recommender.js"
  "feed-schema-data.js"
  "firebase-config.js"
  "folder-tree.js"
  "french-abitur-data.js"
  "french-grammar.js"
  "fsrs-config.json"
  "fsrs-optimizer.js"
  "fsrs-scheduler.js"
  "gemini-client.js"
  "manifest.webmanifest"
  "sw.js"
  "sweet-spot.js"
  "synonym-branches.js"
  "ux-assistant.js"
  "vocab-calendar.js"
  "vocab-podcast.js"
  "vocab.json"
)
for f in "${WEB_FILES[@]}"; do
  if [[ -f "${V2_DIR}/${f}" ]]; then
    cp "${V2_DIR}/${f}" "${ASSETS_WWW}/${f}"
  fi
done
cp -r "${V2_DIR}/data" "${ASSETS_WWW}/data"
cp -r "${V2_DIR}/icons" "${ASSETS_WWW}/icons"
if [[ -d "${V2_DIR}/assets" ]]; then
  cp -r "${V2_DIR}/assets" "${ASSETS_WWW}/assets"
fi
if [[ -d "${V2_DIR}/vendor" ]]; then
  cp -r "${V2_DIR}/vendor" "${ASSETS_WWW}/vendor"
fi
if [[ -d "${V2_DIR}/languages" ]]; then
  cp -r "${V2_DIR}/languages" "${ASSETS_WWW}/languages"
fi
if [[ -d "${V2_DIR}/packs" ]]; then
  cp -r "${V2_DIR}/packs" "${ASSETS_WWW}/packs"
fi

# 3. Compile Android resources with aapt2
echo "[2/7] Compiling Android resources (incl. Samsung Widget layouts)..."
"${AAPT2}" compile --dir "${SCRIPT_DIR}/res" -o "${BUILD_DIR}/compiled_res/res.zip"

# 4. Link resources & assets into base APK + generate R.java
echo "[3/7] Linking resources and bundling assets..."
"${AAPT2}" link \
  -I "${PLATFORM_JAR}" \
  --manifest "${SCRIPT_DIR}/AndroidManifest.xml" \
  -A "${BUILD_DIR}/assets" \
  --java "${BUILD_DIR}/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 35 \
  --version-code 14 \
  --version-name "2.4.0" \
  -o "${BUILD_DIR}/unaligned.apk" \
  "${BUILD_DIR}/compiled_res/res.zip"

# 5. Compile Java sources (MainActivity + Samsung Widget Provider)
echo "[4/7] Compiling MainActivity.java & VocabelnWidgetProvider.java..."
javac \
  --release 11 \
  -Xlint:all \
  -classpath "${PLATFORM_JAR}" \
  -d "${BUILD_DIR}/classes" \
  "${BUILD_DIR}/gen/com/vocabeln/app/R.java" \
  "${SCRIPT_DIR}/src/com/vocabeln/app/VocabelnWidgetProvider.java" \
  "${SCRIPT_DIR}/src/com/vocabeln/app/StreakWidgetProvider.java" \
  "${SCRIPT_DIR}/src/com/vocabeln/app/MainActivity.java"

# 6. Convert Java bytecode to Dalvik Executable (classes.dex)
echo "[5/7] Converting bytecode to classes.dex..."
CLASS_FILES=()
while IFS= read -r -d '' cf; do
  CLASS_FILES+=("${cf}")
done < <(find "${BUILD_DIR}/classes" -name '*.class' -print0)

"${D8}" \
  --min-api 26 \
  --lib "${PLATFORM_JAR}" \
  --output "${BUILD_DIR}/dex" \
  "${CLASS_FILES[@]}"

# Inject classes.dex into unaligned APK
(cd "${BUILD_DIR}/dex" && zip -q -u "${BUILD_DIR}/unaligned.apk" classes.dex)

# 7. Align APK and sign with persistent keystore so future updates install in-place without losing progress
echo "[6/7] Aligning APK..."
"${ZIPALIGN}" -f -p 4 "${BUILD_DIR}/unaligned.apk" "${BUILD_DIR}/aligned.apk"

KEYSTORE_PATH="${VOCABELN_KEYSTORE_PATH:-${HOME}/.vocabeln-v2-signing.keystore}"
LEGACY_KEYSTORE="/tmp/vocabeln-v2-signing.keystore"
if [[ ! -f "${KEYSTORE_PATH}" && -f "${LEGACY_KEYSTORE}" ]]; then
  cp "${LEGACY_KEYSTORE}" "${KEYSTORE_PATH}"
fi

KEY_ALIAS="vocabeln_v2"
KEY_PASS="vocabeln2026"
if [[ ! -f "${KEYSTORE_PATH}" ]]; then
  echo "Generating persistent self-signed Android signing keystore at ${KEYSTORE_PATH}..."
  keytool -genkeypair \
    -v \
    -keystore "${KEYSTORE_PATH}" \
    -alias "${KEY_ALIAS}" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "${KEY_PASS}" \
    -keypass "${KEY_PASS}" \
    -dname "CN=Vocabeln V2, OU=App, O=Vocabeln, L=Munich, ST=Bavaria, C=DE" >/dev/null 2>&1
fi

echo "[7/7] Signing APK (v2 + v3)..."
"${APKSIGNER}" sign \
  --ks "${KEYSTORE_PATH}" \
  --ks-key-alias "${KEY_ALIAS}" \
  --ks-pass "pass:${KEY_PASS}" \
  --key-pass "pass:${KEY_PASS}" \
  --out "${OUT_APK}" \
  "${BUILD_DIR}/aligned.apk"

rm -f "${OUT_APK}.idsig"

echo ""
echo "✅ APK V2.4.0 built & signed successfully: ${OUT_APK}"
ls -lh "${OUT_APK}"
