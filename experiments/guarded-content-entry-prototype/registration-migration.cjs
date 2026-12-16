'use strict';

// Test-only migration model. This module is deliberately not imported by
// extension/background.js. It models an idempotent migration for one host's
// existing isolated-world and optional MAIN-world registrations.
function createRuntimeRegistrationMigration({chrome, guardedEntryFiles}) {
  if (!chrome?.scripting || !Array.isArray(guardedEntryFiles) || !guardedEntryFiles.length) {
    throw new TypeError('A scripting API and non-empty guarded entry file list are required');
  }

  async function inspect(ids) {
    return chrome.scripting.getRegisteredContentScripts({ids});
  }

  async function migrate({registrationId}) {
    if (typeof registrationId !== 'string' || !registrationId) {
      return {status:'invalid-registration-id'};
    }
    const mainWorldId = registrationId + '-main-world';
    const ids = [registrationId, mainWorldId];
    let before;
    try {
      before = await inspect(ids);
    } catch (error) {
      return {status:'inspection-failed', error:String(error)};
    }

    const isolated = before.find(item => item.id === registrationId);
    const mainWorld = before.find(item => item.id === mainWorldId);
    if (!isolated && !mainWorld) return {status:'not-registered'};

    if (isolated && isolated.world && isolated.world !== 'ISOLATED') {
      return {status:'unexpected-isolated-world', world:isolated.world};
    }

    // Replace the existing isolated registration in place. This preserves its
    // match scope and avoids creating a second registration that could race
    // with the old full bundle on the same document.
    if (isolated) {
      if (JSON.stringify(isolated.js || []) !== JSON.stringify(guardedEntryFiles)) {
        try {
          await chrome.scripting.updateContentScripts([{
            id:registrationId,
            js:[...guardedEntryFiles]
          }]);
        } catch (error) {
          const afterFailure = await inspect(ids).catch(() => []);
          const current = afterFailure.find(item => item.id === registrationId);
          if (JSON.stringify(current?.js || []) !== JSON.stringify(guardedEntryFiles)) {
            return {status:'isolated-update-pending', error:String(error)};
          }
        }
      }
    } else {
      // Recover a MAIN-only partial/legacy state by installing the guard on
      // the same match scope before attempting to remove the old MAIN script.
      try {
        await chrome.scripting.registerContentScripts([{
          id:registrationId,
          matches:[...(mainWorld.matches || [])],
          js:[...guardedEntryFiles],
          runAt:mainWorld.runAt || 'document_start',
          persistAcrossSessions:mainWorld.persistAcrossSessions !== false,
          world:'ISOLATED'
        }]);
      } catch (error) {
        const afterFailure = await inspect(ids).catch(() => []);
        const current = afterFailure.find(item => item.id === registrationId);
        if (JSON.stringify(current?.js || []) !== JSON.stringify(guardedEntryFiles)) {
          return {status:'isolated-registration-pending', error:String(error)};
        }
      }
    }

    // Never remove the legacy MAIN-world registration until the isolated
    // guarded entry is confirmed present. Cleanup is retried on worker restart.
    let current;
    try {
      current = await inspect(ids);
    } catch (error) {
      return {status:'verification-pending', error:String(error)};
    }
    const guarded = current.find(item => item.id === registrationId);
    if (!guarded || JSON.stringify(guarded.js || []) !== JSON.stringify(guardedEntryFiles)) {
      return {status:'guarded-entry-not-confirmed'};
    }

    if (current.some(item => item.id === mainWorldId)) {
      try {
        await chrome.scripting.unregisterContentScripts({ids:[mainWorldId]});
      } catch (error) {
        const afterFailure = await inspect(ids).catch(() => []);
        if (afterFailure.some(item => item.id === mainWorldId)) {
          return {status:'main-world-cleanup-pending', error:String(error)};
        }
      }
    }

    let finalState;
    try {
      finalState = await inspect(ids);
    } catch (error) {
      return {status:'final-verification-pending', error:String(error)};
    }
    const finalIsolated = finalState.find(item => item.id === registrationId);
    if (!finalIsolated || JSON.stringify(finalIsolated.js || []) !== JSON.stringify(guardedEntryFiles)) {
      return {status:'guarded-entry-verification-failed'};
    }
    if (finalState.some(item => item.id === mainWorldId)) {
      return {status:'main-world-cleanup-pending'};
    }
    return {status:'migrated', registrationId};
  }

  return {migrate};
}

module.exports = {createRuntimeRegistrationMigration};
