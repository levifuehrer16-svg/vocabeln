#!/usr/bin/env bash
set -euo pipefail

# Firebase Setup & Deploy Script for existing project: vocabeln-850b9
# 1) Logs in to Firebase CLI
# 2) Registers an Android app (com.vocabeln.app) and saves google-services.json
# 3) Registers a Web app and prints the firebaseConfig snippet for firebase-config.js
# 4) Deploys Firebase Hosting (+ optional Firestore rules)

PROJECT_ID="vocabeln-850b9"
ANDROID_PACKAGE="com.vocabeln.app"

if ! command -v firebase >/dev/null 2>&1; then
  echo "Installing firebase-tools globally..."
  npm install -g firebase-tools
fi

echo "==> 1. Logging into Firebase..."
firebase login

echo "==> 2. Selecting project ${PROJECT_ID}..."
firebase use "${PROJECT_ID}"

echo "==> 3. Registering Android app (${ANDROID_PACKAGE}) in ${PROJECT_ID}..."
firebase apps:create ANDROID "Vocabeln Android" --package-name "${ANDROID_PACKAGE}" --project "${PROJECT_ID}" || true
firebase apps:sdkconfig ANDROID --project "${PROJECT_ID}" --out google-services.json || true

echo "==> 4. Registering Web app in ${PROJECT_ID} (for firebase-config.js)..."
firebase apps:create WEB "Vocabeln Web" --project "${PROJECT_ID}" || true
echo "Copy apiKey, messagingSenderId & appId below into firebase-config.js:"
firebase apps:sdkconfig WEB --project "${PROJECT_ID}" || true

echo "==> 5. Deploying Web PWA to Firebase Hosting (https://${PROJECT_ID}.web.app)..."
firebase deploy --only hosting --project "${PROJECT_ID}"

echo ""
echo "Done! Live URL: https://${PROJECT_ID}.web.app"
