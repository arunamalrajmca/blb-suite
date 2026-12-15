// Optional-host permission intent lifecycle, isolated from background event wiring.
// Chrome APIs and worker orchestration are injected so the state machine can be
// tested independently while background.js retains ownership of event listeners.
(function (global) {
  function createSiteFeaturePermissionLifecycle({
    chrome,
    normalizeSiteHostname,
    isSensitiveSiteHostname,
    isHttpPageUrl,
    originPatternForUrl,
    hasHostAccessForTab,
    reconcileRuntimeContentScriptRegistrations,
    injectEnabledTabsForGrantedOrigins
  }) {
const SITE_FEATURE_PERMISSION_PENDING_TTL_MS = 5 * 60 * 1000;
const SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM = 'site-feature-permission-pending-cleanup';

let pendingSiteFeatureToggleMutationQueue = Promise.resolve();

async function pruneExpiredPendingSiteFeatureToggles(now = Date.now()) {
  const result = await serializePendingSiteFeatureToggleMutation(async () => {
    const data = await chrome.storage.local.get({
      pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
    });
    const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
      ? {...data.pendingSiteFeatureToggles} : {};
    const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
      ? {...data.siteFeaturePreferenceRequestIds} : {};
    const expired = [];
    let changed = false;
    for (const [origin,intent] of Object.entries(pending)) {
      const entries = Object.fromEntries(pendingSiteFeatureEntries(intent));
      for (const [feature,featureIntent] of Object.entries(entries)) {
        const requestedAt = Number(featureIntent?.requestedAt);
        if (!Number.isFinite(requestedAt) || now-requestedAt>SITE_FEATURE_PERMISSION_PENDING_TTL_MS || now<requestedAt) {
          delete entries[feature];
          const requestKey = origin + '|' + feature;
          if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) delete requestIds[requestKey];
          if (!expired.includes(origin)) expired.push(origin);
          changed = true;
        }
      }
      const remaining = serializePendingSiteFeatureEntries(Object.entries(entries));
      if (remaining) pending[origin] = remaining;
      else if (Object.prototype.hasOwnProperty.call(pending,origin)) {
        delete pending[origin];
        changed = true;
      }
    }
    if (changed) await chrome.storage.local.set({
      pendingSiteFeatureToggles:pending,
      siteFeaturePreferenceRequestIds:requestIds
    });
    return {expired,remaining:pending};
  });
  await schedulePendingSiteFeatureToggleCleanup();
  return {expired:result.expired};
}

async function schedulePendingSiteFeatureToggleCleanup() {
  // Alarm state is derived from the latest persisted intents while holding the
  // same mutation queue used by intent creation, cancellation, and expiry.
  // Reading a caller's earlier snapshot here can clear an alarm that a newer
  // popup intent has just scheduled.
  return serializePendingSiteFeatureToggleMutation(async () => {
    const data = await chrome.storage.local.get({pendingSiteFeatureToggles:{}});
    const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
      ? data.pendingSiteFeatureToggles : {};
    let nextExpiry = Infinity;
    for (const intent of Object.values(pending)) {
      for (const [,featureIntent] of pendingSiteFeatureEntries(intent)) {
        const requestedAt = Number(featureIntent?.requestedAt);
        if (Number.isFinite(requestedAt)) {
          nextExpiry = Math.min(nextExpiry,requestedAt + SITE_FEATURE_PERMISSION_PENDING_TTL_MS + 1);
        }
      }
    }
    if (Number.isFinite(nextExpiry)) {
      await chrome.alarms.create(SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM,{when:Math.max(Date.now()+1000,nextExpiry)});
    } else {
      await chrome.alarms.clear(SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM);
    }
  });
}

function serializePendingSiteFeatureToggleMutation(operation) {
  const result = pendingSiteFeatureToggleMutationQueue.then(operation, operation);
  pendingSiteFeatureToggleMutationQueue = result.then(() => undefined, () => undefined);
  return result;
}

function pendingSiteFeatureEntries(intent) {
  if (intent?.features && typeof intent.features === 'object' && !Array.isArray(intent.features)) {
    return Object.entries(intent.features)
      .filter(([feature, value]) =>
        (feature === 'pageButton' || feature === 'doubleClick') && value && typeof value === 'object');
  }
  if (intent?.feature === 'pageButton' || intent?.feature === 'doubleClick') {
    return [[intent.feature, {
      requestedAt:intent.requestedAt,
      ...(intent.requestId ? {requestId:intent.requestId} : {})
    }]];
  }
  return [];
}

function serializePendingSiteFeatureEntries(entries) {
  const valid = Object.fromEntries(entries.filter(([feature]) =>
    feature === 'pageButton' || feature === 'doubleClick'));
  const values = Object.entries(valid);
  if (!values.length) return undefined;
  if (values.length === 1) {
    const [feature, value] = values[0];
    return {feature, requestedAt:value.requestedAt, ...(value.requestId ? {requestId:value.requestId} : {})};
  }
  return {features:valid};
}

async function commitPendingSiteFeatureTogglesForGrantedOrigins(origins, now = Date.now()) {
  const grantedOrigins = new Set(Array.isArray(origins) ? origins.map(String) : []);
  if (!grantedOrigins.size) return {committed:[], expired:[]};
  return serializePendingSiteFeatureToggleMutation(async () => {
    const data = await chrome.storage.local.get({
      masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{},pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
    });
    const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
      ? {...data.pendingSiteFeatureToggles} : {};
    const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object'
      ? {...data.pageSelectionButtonSites} : {};
    const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object'
      ? {...data.doubleClickBlbSites} : {};
    const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
      ? {...data.siteFeaturePreferenceRequestIds} : {};
    const committed = [];
    const expired = [];

    for (const [origin, intent] of Object.entries(pending)) {
      const entries = Object.fromEntries(pendingSiteFeatureEntries(intent));
      if (!Object.keys(entries).length) {
        delete pending[origin];
        expired.push(origin);
        continue;
      }
      if (!grantedOrigins.has(origin)) continue;
      let parsed;
      try { parsed = new URL(origin.endsWith('/*') ? origin.slice(0,-1) : origin); }
      catch (_) {
        for (const [feature, featureIntent] of Object.entries(entries)) {
          const requestKey = origin + '|' + feature;
          if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) {
            delete requestIds[requestKey];
          }
        }
        delete pending[origin];
        expired.push(origin);
        continue;
      }
      const key = normalizeSiteHostname(parsed.hostname);
      for (const [feature, featureIntent] of Object.entries(entries)) {
        const requestedAt = Number(featureIntent?.requestedAt);
        if (!Number.isFinite(requestedAt) || now-requestedAt>SITE_FEATURE_PERMISSION_PENDING_TTL_MS ||
            now<requestedAt || data.masterEnabled===false || !key ||
            isSensitiveSiteHostname(parsed.hostname) || (key===BLB_HOSTNAME && feature!=='pageButton')) {
          delete entries[feature];
          const requestKey = origin + '|' + feature;
          if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) {
            delete requestIds[requestKey];
          }
          if (!expired.includes(origin)) expired.push(origin);
          continue;
        }
        if (feature==='pageButton') {
          pageSites[key]=true;
          if (key===BLB_HOSTNAME) doubleSites[key]=false;
        } else doubleSites[key]=true;
        const requestKey = origin + '|' + feature;
        if (featureIntent?.requestId) requestIds[requestKey] = featureIntent.requestId;
        delete entries[feature];
        committed.push({origin,feature});
      }
      const remaining = serializePendingSiteFeatureEntries(Object.entries(entries));
      if (remaining) pending[origin]=remaining;
      else delete pending[origin];
    }
    if (committed.length || expired.length) {
      await chrome.storage.local.set({
        pendingSiteFeatureToggles:pending,
        pageSelectionButtonSites:pageSites,
        doubleClickBlbSites:doubleSites,
        siteFeaturePreferenceRequestIds:requestIds
      });
    }
    return {committed,expired};
  });
}

// Commit any popup intent before scanning tabs. The popup may close while
// Chrome's permission prompt is pending, and the user may switch tabs before
// the grant arrives. Activate every already-open tab covered by the grant;
// checking only the currently active tab can strand the original site tab.
async function handleGrantedHostPermissions(origins) {
  const grantedOrigins = Array.isArray(origins) ? origins.map(String) : [];
  if (!grantedOrigins.length) return {committed:[],expired:[]};
  await updateRevokedSiteHostAccess(grantedOrigins, false);
  const result = await commitPendingSiteFeatureTogglesForGrantedOrigins(grantedOrigins);
  // A revocation callback may already have captured a no-access snapshot and
  // be waiting to remove this origin's persistent registration. Drain that
  // reconciliation before activating the newly granted host, otherwise its
  // delayed unregister can remove the registration created by this grant.
  await reconcileRuntimeContentScriptRegistrations();
  await injectEnabledTabsForGrantedOrigins(grantedOrigins);
  return result;
}


async function recoverPendingSiteFeatureTogglesAfterWorkerStart() {
  const data = await chrome.storage.local.get({pendingSiteFeatureToggles:{}});
  const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
    ? data.pendingSiteFeatureToggles : {};
  const grantedOrigins = [];
  for (const origin of Object.keys(pending)) {
    try {
      if (await chrome.permissions.contains({origins:[origin]})) grantedOrigins.push(origin);
    } catch (_) {
      // A transient permission API failure must leave the durable intent
      // untouched so a later worker activation can retry recovery.
    }
  }
  if (!grantedOrigins.length) return {committed:[],expired:[],checked:Object.keys(pending).length};
  const result = await handleGrantedHostPermissions(grantedOrigins);
  return {...result,checked:Object.keys(pending).length};
}

// MV3 workers can be suspended after Chrome grants access but before the
// onAdded handler finishes. The event is not replayed on worker restart, so
// recover durable, still-valid intents whenever this worker instance starts.

    return {
      SITE_FEATURE_PERMISSION_PENDING_TTL_MS,
      SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM,
      updateRevokedSiteHostAccess,
      pruneExpiredPendingSiteFeatureToggles,
      schedulePendingSiteFeatureToggleCleanup,
      serializePendingSiteFeatureToggleMutation,
      pendingSiteFeatureEntries,
      serializePendingSiteFeatureEntries,
      commitPendingSiteFeatureTogglesForGrantedOrigins,
      handleGrantedHostPermissions,
      recoverPendingSiteFeatureTogglesAfterWorkerStart
    };
  }
  global.BLBSiteFeaturePermissionLifecycle = { createSiteFeaturePermissionLifecycle };
})(globalThis);
