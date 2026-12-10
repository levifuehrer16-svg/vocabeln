import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENTITLEMENTS,
  ENTITLEMENT_DEV_MODE_KEY,
  createLocalDevEntitlementProvider,
  createNativeBillingEntitlementProvider,
  createEntitlementService,
} from '../entitlement-service.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
  };
}

test('default all_unlocked mode grants all icon variants and multi-language access', () => {
  const storage = createMemoryStorage();
  const service = createEntitlementService({ storage });
  assert.equal(service.getDevMode(), 'all_unlocked');
  assert.equal(service.hasEntitlement(ENTITLEMENTS.PRO), true);
  for (const id of [1, 2, 3, 4, 5, 6]) {
    assert.equal(service.canSelectAppIconVariant(id), true);
  }
  assert.equal(service.canUse('unlimited_languages', { nextCount: 3 }).allowed, true);
});

test('free_preview locks icon variants 2, 3, 5, 6 while keeping 1 & 4 free and invokes onPaywallRequired', async () => {
  const storage = createMemoryStorage({ [ENTITLEMENT_DEV_MODE_KEY]: 'free_preview' });
  let paywallCalls = [];
  const service = createEntitlementService({
    storage,
    onPaywallRequired: (payload) => paywallCalls.push(payload),
  });

  assert.equal(service.getDevMode(), 'free_preview');
  assert.equal(service.hasEntitlement(ENTITLEMENTS.PRO), false);
  assert.equal(service.canSelectAppIconVariant(1), true);
  assert.equal(service.canSelectAppIconVariant(4), true);
  assert.equal(service.canSelectAppIconVariant(2), false);
  assert.equal(service.canSelectAppIconVariant(3), false);
  assert.equal(service.canSelectAppIconVariant(5), false);
  assert.equal(service.canSelectAppIconVariant(6), false);

  assert.equal(service.canUse('unlimited_languages', { nextCount: 1 }).allowed, true);
  assert.equal(service.canUse('unlimited_languages', { nextCount: 2 }).allowed, false);

  let allowedRuns = 0;
  const blocked = service.requestAccess(
    'custom_app_icons',
    { variant: 5 },
    { onAllowed: () => allowedRuns++ }
  );
  assert.equal(blocked.locked, true);
  assert.equal(allowedRuns, 0);
  assert.equal(paywallCalls.length, 1);
  assert.equal(paywallCalls[0].featureKey, 'custom_app_icons');
  assert.ok(paywallCalls[0].policy?.title);

  // Unlocking persists to storage and enables previously gated features
  const purchaseRes = await service.purchaseFeature('custom_app_icons');
  assert.equal(purchaseRes.ok, true);
  assert.equal(purchaseRes.unlocked, true);
  assert.equal(storage.getItem(ENTITLEMENT_DEV_MODE_KEY), 'all_unlocked');
  for (const id of [2, 3, 5, 6]) {
    assert.equal(service.canSelectAppIconVariant(id), true);
  }
  assert.equal(service.canUse('unlimited_languages', { nextCount: 2 }).allowed, true);

  const allowedResult = service.requestAccess(
    'custom_app_icons',
    { variant: 5 },
    { onAllowed: () => allowedRuns++ }
  );
  assert.equal(allowedResult.locked, false);
  assert.equal(allowedRuns, 1);
});

test('restorePurchases reflects provider state and setDevMode switches cleanly', async () => {
  const storage = createMemoryStorage();
  let stateChanges = 0;
  const service = createEntitlementService({
    storage,
    onStateChange: () => stateChanges++,
  });

  service.setDevMode('free_preview');
  assert.equal(service.getDevMode(), 'free_preview');
  assert.equal(stateChanges, 1);
  const res1 = await service.restorePurchases();
  assert.equal(res1.restored, false);

  const devProvider = createLocalDevEntitlementProvider({ storage, initialMode: 'all_unlocked' });
  devProvider.setDevMode('all_unlocked');
  const res2 = await service.restorePurchases();
  assert.equal(res2.restored, true);
  assert.deepEqual(res2.activeEntitlements, [ENTITLEMENTS.PRO]);
});

test('createNativeBillingEntitlementProvider delegates to AndroidBilling bridge', async () => {
  let unlocked = false;
  const mockBridge = {
    isBillingConfigured: () => true,
    getProviderName: () => 'google_play_revenuecat',
    getEntitlementsJson: () => JSON.stringify({ activeEntitlements: unlocked ? ['pro'] : [] }),
    purchaseFeature: () => {
      unlocked = true;
      return true;
    },
    restorePurchases: () => true,
  };
  const provider = createNativeBillingEntitlementProvider(mockBridge);
  const service = createEntitlementService({ provider });
  assert.equal(service.getCustomerInfo().provider, 'google_play_revenuecat');
  assert.equal(service.canSelectAppIconVariant(3), false);

  const res = await service.purchaseFeature('custom_app_icons');
  assert.equal(res.unlocked, true);
  assert.equal(service.canSelectAppIconVariant(3), true);
});
