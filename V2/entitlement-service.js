/**
 * entitlement-service.js — RevenueCat-Ready Entitlement & Paywall Architecture
 *
 * Kapselt Feature-Freischaltung (App-Icon-Varianten, parallele Sprachen,
 * Premium-Sprachpakete, Studio-TTS) hinter einem austauschbaren Provider-Interface,
 * sodass später ein nativer RevenueCat- / Play-Billing-Adapter ohne UI-Umbau
 * eingehängt werden kann.
 */

export const ENTITLEMENTS = Object.freeze({
  PRO: 'pro',
});

export const ENTITLEMENT_DEV_MODE_KEY = 'vocabeln_entitlement_dev_mode_v1';

export const APP_ICON_VARIANTS = Object.freeze([
  {
    id: 4,
    key: 'light_adaptive',
    label: 'Hell-Glas',
    subtitle: 'Kostenlos · Adaptiv',
    previewSrc: 'assets/icon-variants/variant-4.png',
    entitlement: null,
    alias: 'MainActivityLight',
  },
  {
    id: 5,
    key: 'obsidian_adaptive',
    label: 'Obsidian',
    subtitle: 'Adaptiv Pro',
    previewSrc: 'assets/icon-variants/variant-5.png',
    entitlement: ENTITLEMENTS.PRO,
    alias: 'MainActivityDark',
  },
  {
    id: 6,
    key: 'blue_adaptive',
    label: 'Tiefblau',
    subtitle: 'Adaptiv Pro',
    previewSrc: 'assets/icon-variants/variant-6.png',
    entitlement: ENTITLEMENTS.PRO,
    alias: 'MainActivityBlue',
  },
  {
    id: 1,
    key: 'clear_glass',
    label: 'Klares Glas',
    subtitle: 'Standard-Icon',
    previewSrc: 'assets/icon-variants/variant-1.jpg',
    entitlement: null,
    alias: 'MainActivityDefault',
  },
  {
    id: 2,
    key: 'frosted_glass',
    label: 'Milchglas',
    subtitle: 'Liquid Glass Pro',
    previewSrc: 'assets/icon-variants/variant-2.jpg',
    entitlement: ENTITLEMENTS.PRO,
    alias: 'MainActivityGlass',
  },
  {
    id: 3,
    key: 'crystal_glass',
    label: 'Kristallglas',
    subtitle: 'Liquid Glass Pro',
    previewSrc: 'assets/icon-variants/variant-3.jpg',
    entitlement: ENTITLEMENTS.PRO,
    alias: 'MainActivityRed',
  },
]);

export const FEATURE_POLICIES = Object.freeze({
  custom_app_icons: {
    key: 'custom_app_icons',
    entitlement: ENTITLEMENTS.PRO,
    title: 'Exklusive App-Icons',
    description: 'Wähle zwischen 6 App-Icons (Hell-Glas, Obsidian, Tiefblau und klassischem Liquid Glass) für deinen Homescreen.',
    benefits: [
      '6 gestaltete App-Icons (Adaptiv & Liquid Glass)',
      'Passende adaptive & monochrome Themes (One UI / Material You)',
      'Sofortige Übernahme für Launcher und Startbildschirm',
    ],
    freeVariants: [1, 4],
  },
  unlimited_languages: {
    key: 'unlimited_languages',
    entitlement: ENTITLEMENTS.PRO,
    title: 'Mehrere Sprachen parallel',
    description: 'Lerne beliebig viele Zielsprachen gleichzeitig inklusive Cross-Translation.',
    benefits: [
      'Paralleles Lernen mehrerer Zielsprachen im selben Loop',
      'Automatische Quer-Übersetzungen zwischen aktiven Sprachen',
      'Getrennte Ordner & Filter je Sprache',
    ],
    freeMaxLanguages: 1,
  },
  premium_packs: {
    key: 'premium_packs',
    entitlement: ENTITLEMENTS.PRO,
    title: 'Kuratierte Sprachpakete',
    description: 'Vollständige Themen- und Prüfungs-Decks für weitere Sprachen.',
    benefits: [
      'Kuratierte Wortschatz-Decks mit Beispielsätzen & Lautschrift',
      'Themen-Ordnerstruktur direkt einsatzbereit',
    ],
  },
  cloud_ai_tts: {
    key: 'cloud_ai_tts',
    entitlement: ENTITLEMENTS.PRO,
    title: 'Studio-KI-Stimmen',
    description: 'Chirp 3 HD & Gemini TTS ohne manuelle Einrichtung.',
    benefits: [
      'Natürliche Chirp 3 HD Stimmen in über 15 Sprachen',
      'Automatischer Offline-Cache pro Lektion',
    ],
  },
});

function resolveStorage(explicitStorage) {
  if (explicitStorage) return explicitStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function createLocalDevEntitlementProvider({ storage = null, initialMode = 'all_unlocked' } = {}) {
  const store = resolveStorage(storage);
  const validModes = new Set(['all_unlocked', 'free_preview']);

  const readMode = () => {
    try {
      const saved = store?.getItem?.(ENTITLEMENT_DEV_MODE_KEY);
      if (validModes.has(saved)) return saved;
    } catch {
      // ignore storage read error
    }
    return validModes.has(initialMode) ? initialMode : 'all_unlocked';
  };

  let currentMode = readMode();

  const writeMode = (nextMode) => {
    const normalized = validModes.has(nextMode) ? nextMode : 'all_unlocked';
    currentMode = normalized;
    try {
      store?.setItem?.(ENTITLEMENT_DEV_MODE_KEY, normalized);
    } catch {
      // ignore storage write error
    }
    return normalized;
  };

  return {
    getName() {
      return 'local_dev';
    },
    getDevMode() {
      return currentMode;
    },
    setDevMode(mode) {
      return writeMode(mode);
    },
    getCustomerInfo() {
      const activeEntitlements = currentMode === 'all_unlocked' ? [ENTITLEMENTS.PRO] : [];
      return {
        provider: 'local_dev',
        mode: currentMode,
        activeEntitlements,
        isConfigured: true,
      };
    },
    hasEntitlement(entitlementId) {
      if (!entitlementId) return true;
      return currentMode === 'all_unlocked' && entitlementId === ENTITLEMENTS.PRO;
    },
    async purchase({ featureKey, entitlementId } = {}) {
      writeMode('all_unlocked');
      return {
        ok: true,
        unlocked: true,
        demo: true,
        featureKey: featureKey || null,
        entitlementId: entitlementId || ENTITLEMENTS.PRO,
      };
    },
    async restore() {
      currentMode = readMode();
      return {
        ok: true,
        restored: currentMode === 'all_unlocked',
        activeEntitlements: currentMode === 'all_unlocked' ? [ENTITLEMENTS.PRO] : [],
      };
    },
  };
}

export function createNativeBillingEntitlementProvider(bridge) {
  const safeParseEntitlements = () => {
    try {
      const raw = bridge?.getEntitlementsJson?.();
      if (!raw) return [];
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed?.activeEntitlements)) {
        return parsed.activeEntitlements.map((x) => String(x));
      }
      if (parsed && typeof parsed === 'object') {
        return Object.keys(parsed).filter((k) => Boolean(parsed[k]));
      }
    } catch {
      // ignore malformed JSON
    }
    return [];
  };

  return {
    getName() {
      try {
        return String(bridge?.getProviderName?.() || 'native_billing');
      } catch {
        return 'native_billing';
      }
    },
    getCustomerInfo() {
      const activeEntitlements = safeParseEntitlements();
      return {
        provider: this.getName(),
        mode: 'live',
        activeEntitlements,
        isConfigured: true,
      };
    },
    hasEntitlement(entitlementId) {
      if (!entitlementId) return true;
      return safeParseEntitlements().includes(entitlementId);
    },
    async purchase({ featureKey, entitlementId } = {}) {
      try {
        const ok = Boolean(bridge?.purchaseFeature?.(String(featureKey || entitlementId || ENTITLEMENTS.PRO)));
        return {
          ok,
          unlocked: ok && this.hasEntitlement(entitlementId || ENTITLEMENTS.PRO),
          demo: false,
        };
      } catch (err) {
        return { ok: false, unlocked: false, error: err?.message || 'Billing error' };
      }
    },
    async restore() {
      try {
        const ok = Boolean(bridge?.restorePurchases?.());
        const activeEntitlements = safeParseEntitlements();
        return {
          ok,
          restored: ok && activeEntitlements.length > 0,
          activeEntitlements,
        };
      } catch (err) {
        return { ok: false, restored: false, activeEntitlements: [], error: err?.message || 'Restore failed' };
      }
    },
  };
}

export function resolveDefaultEntitlementProvider({ storage = null, androidBilling = null } = {}) {
  const bridge =
    androidBilling !== undefined
      ? androidBilling
      : typeof window !== 'undefined'
        ? window.AndroidBilling
        : null;
  try {
    if (bridge && typeof bridge.isBillingConfigured === 'function' && bridge.isBillingConfigured()) {
      return createNativeBillingEntitlementProvider(bridge);
    }
  } catch {
    // fall back to local dev provider
  }
  return createLocalDevEntitlementProvider({ storage });
}

export function createEntitlementService({
  provider = null,
  storage = null,
  androidBilling = undefined,
  onStateChange = null,
  onPaywallRequired = null,
} = {}) {
  const activeProvider = provider || resolveDefaultEntitlementProvider({ storage, androidBilling });

  const emitChange = () => {
    try {
      onStateChange?.(getCustomerInfo());
    } catch {
      // ignore listener error
    }
  };

  function getProvider() {
    return activeProvider;
  }

  function getCustomerInfo() {
    return activeProvider.getCustomerInfo();
  }

  function hasEntitlement(entitlementId) {
    if (!entitlementId) return true;
    return Boolean(activeProvider.hasEntitlement(entitlementId));
  }

  function getAppIconVariantMeta(variantId) {
    const id = Number(variantId) || 1;
    return APP_ICON_VARIANTS.find((v) => v.id === id) || APP_ICON_VARIANTS[0];
  }

  function canSelectAppIconVariant(variantId) {
    const meta = getAppIconVariantMeta(variantId);
    if (!meta.entitlement) return true;
    return hasEntitlement(meta.entitlement);
  }

  function canUse(featureKey, context = {}) {
    const policy = FEATURE_POLICIES[featureKey];
    if (!policy) {
      return { allowed: true, reason: 'unrestricted', policy: null };
    }

    if (featureKey === 'custom_app_icons') {
      const variant = Number(context.variant ?? context.iconVariant ?? 1) || 1;
      if (policy.freeVariants.includes(variant)) {
        return { allowed: true, reason: 'free_tier', policy };
      }
      const allowed = hasEntitlement(policy.entitlement);
      return { allowed, reason: allowed ? 'entitlement' : 'locked', policy };
    }

    if (featureKey === 'unlimited_languages') {
      const nextCount = Number(context.nextCount ?? 1);
      if (nextCount <= policy.freeMaxLanguages) {
        return { allowed: true, reason: 'free_tier', policy };
      }
      const allowed = hasEntitlement(policy.entitlement);
      return { allowed, reason: allowed ? 'entitlement' : 'locked', policy };
    }

    const allowed = hasEntitlement(policy.entitlement);
    return { allowed, reason: allowed ? 'entitlement' : 'locked', policy };
  }

  function requestAccess(featureKey, context = {}, { onAllowed = null, onLocked = null } = {}) {
    const verdict = canUse(featureKey, context);
    if (verdict.allowed) {
      onAllowed?.(verdict);
      return { ...verdict, locked: false };
    }
    const payload = {
      featureKey,
      policy: verdict.policy,
      context,
      onUnlocked: onAllowed,
    };
    if (typeof onLocked === 'function') {
      onLocked(payload);
    } else if (typeof onPaywallRequired === 'function') {
      onPaywallRequired(payload);
    }
    return { ...verdict, locked: true };
  }

  function getDevMode() {
    if (typeof activeProvider.getDevMode === 'function') {
      return activeProvider.getDevMode();
    }
    return 'live';
  }

  function setDevMode(mode) {
    if (typeof activeProvider.setDevMode === 'function') {
      const next = activeProvider.setDevMode(mode);
      emitChange();
      return next;
    }
    return getDevMode();
  }

  async function purchaseFeature(featureKey, context = {}) {
    const policy = FEATURE_POLICIES[featureKey];
    const res = await activeProvider.purchase({
      featureKey,
      entitlementId: policy?.entitlement || ENTITLEMENTS.PRO,
      context,
    });
    if (res?.ok) emitChange();
    return res;
  }

  async function restorePurchases() {
    const res = await activeProvider.restore();
    emitChange();
    return res;
  }

  return {
    getProvider,
    getCustomerInfo,
    hasEntitlement,
    getAppIconVariantMeta,
    canSelectAppIconVariant,
    canUse,
    requestAccess,
    getDevMode,
    setDevMode,
    purchaseFeature,
    restorePurchases,
  };
}
