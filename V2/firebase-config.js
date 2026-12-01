/**
 * Firebase Web SDK Integration (Modular v11 via official gstatic CDN ES Modules)
 * Pre-configured for existing Firebase project: `vocabeln-850b9`
 *
 * Works cleanly in a zero-build PWA:
 *  - Stays safely idle offline until `apiKey` & `appId` are provided (either below or in localStorage).
 *  - Supports Anonymous Auth + Firestore Cloud Sync for progress, Anti-Shelf-Help & Dopamine Feed state.
 */

export const FIREBASE_PROJECT_ID = 'vocabeln-850b9';
export const FIREBASE_CONFIG_STORAGE_KEY = 'oxford5000_firebase_web_config_v1';

const FIREBASE_SDK_VERSION = '11.1.0';

/**
 * Default Firebase Web App config for project `vocabeln-850b9`.
 * After registering your Web App in Firebase Console (Project Settings -> Your apps),
 * paste `apiKey`, `messagingSenderId`, and `appId` here OR save them via `saveRuntimeFirebaseConfig()`.
 */
export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: 'vocabeln-850b9.firebaseapp.com',
  projectId: 'vocabeln-850b9',
  storageBucket: 'vocabeln-850b9.firebasestorage.app',
  messagingSenderId: '',
  appId: '',
};

let firebaseCtx = null;

export function getEffectiveFirebaseConfig() {
  try {
    const raw = localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_FIREBASE_CONFIG, ...(parsed || {}) };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_FIREBASE_CONFIG };
}

export function saveRuntimeFirebaseConfig(partialConfig) {
  const merged = { ...getEffectiveFirebaseConfig(), ...(partialConfig || {}) };
  try {
    localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore
  }
  return merged;
}

export function isFirebaseConfigured(cfg = getEffectiveFirebaseConfig()) {
  return Boolean(cfg.apiKey && cfg.appId && cfg.projectId);
}

/**
 * Lazily initializes Firebase App + Anonymous Auth + Firestore for `vocabeln-850b9`.
 * Safe no-op when Web App `apiKey`/`appId` are not yet filled in.
 */
export async function initFirebaseApp() {
  if (firebaseCtx?.ready) return firebaseCtx;

  const config = getEffectiveFirebaseConfig();
  if (!isFirebaseConfigured(config)) {
    firebaseCtx = {
      ready: false,
      projectId: config.projectId,
      reason: 'missing_web_app_credentials',
      app: null,
      auth: null,
      db: null,
      user: null,
    };
    return firebaseCtx;
  }

  try {
    const [{ initializeApp, getApps }, authMod, fsMod] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`),
    ]);

    const app = getApps().length ? getApps()[0] : initializeApp(config);
    const auth = authMod.getAuth(app);
    const db = fsMod.getFirestore(app);

    let user = auth.currentUser;
    if (!user) {
      const cred = await authMod.signInAnonymously(auth).catch(() => null);
      user = cred?.user || null;
    }

    firebaseCtx = {
      ready: true,
      projectId: config.projectId,
      app,
      auth,
      db,
      user,
      fsMod,
    };
    return firebaseCtx;
  } catch (err) {
    firebaseCtx = {
      ready: false,
      projectId: config.projectId,
      reason: err?.message || 'firebase_init_failed',
      app: null,
      auth: null,
      db: null,
      user: null,
    };
    return firebaseCtx;
  }
}

export function getFirebaseStatus() {
  if (firebaseCtx) return firebaseCtx;
  const cfg = getEffectiveFirebaseConfig();
  return {
    ready: false,
    projectId: cfg.projectId,
    configured: isFirebaseConfigured(cfg),
  };
}

/**
 * Saves an application snapshot (vocab progress, Anti-Shelf-Help, Dopamine Feed telemetry)
 * to Firestore under `users/{uid}/state/app_snapshot`.
 */
export async function syncStateToFirestore(snapshot) {
  const ctx = await initFirebaseApp();
  if (!ctx?.ready || !ctx.db || !ctx.user) {
    return { synced: false, reason: ctx?.reason || 'not_configured' };
  }
  const { doc, setDoc, serverTimestamp } = ctx.fsMod;
  const ref = doc(ctx.db, 'users', ctx.user.uid, 'state', 'app_snapshot');
  await setDoc(ref, { ...snapshot, updatedAt: serverTimestamp() }, { merge: true });
  return { synced: true, uid: ctx.user.uid, projectId: ctx.projectId };
}

/**
 * Loads the latest cloud snapshot from Firestore for the current authenticated user.
 */
export async function loadStateFromFirestore() {
  const ctx = await initFirebaseApp();
  if (!ctx?.ready || !ctx.db || !ctx.user) {
    return { loaded: false, data: null, reason: ctx?.reason || 'not_configured' };
  }
  const { doc, getDoc } = ctx.fsMod;
  const ref = doc(ctx.db, 'users', ctx.user.uid, 'state', 'app_snapshot');
  const snap = await getDoc(ref);
  return { loaded: snap.exists(), data: snap.exists() ? snap.data() : null, uid: ctx.user.uid };
}
