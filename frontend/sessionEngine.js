export const TEST_ACCESSORIES = [
  { id: 'BP-DE12', name: 'Paper drawer (sample)' },
  { id: 'BP-FN15', name: 'Finisher (sample)' },
  { id: 'BP-LC10', name: 'Large-capacity tray (sample)' },
];
const validProduct = (id) => typeof id === 'string' && id.trim().length > 0 && id.length <= 200;
const selectionKey = (productId, userId) => `configuration_selection_v1:${userId}:${productId}`;

// Shared transaction queue for session and feature tracking; no UI dependencies.
// User-scoped: never rewrites historical sessions to a newly logged-in user,
// and never records sessions when no salesperson is active (e.g. Admin or logged out).
export function createSessionTracker({ getDatabase, uuid, now = () => Date.now() }) {
  const TIMEOUT_MS = 10 * 60 * 1000;
  const STATE_KEY = 'usage_session_state_v1';
  const RUN_ID = uuid();
  let activeUser = null; // { user_id, country, subsidiary } | null
  let operationQueue = Promise.resolve();
  let selectedFeature = null;

  function enqueue(action, productId = null, command = null) {
    const observedAt = now();
    const userSnapshot = activeUser ? { ...activeUser } : null;
    const operation = operationQueue.then(() =>
      updateSession(action, observedAt, productId, command, userSnapshot)
    );
    operationQueue = operation.catch(() => {});
    return operation;
  }

  async function updateSession(action, observedAt, productId, command, user) {
    const db = await getDatabase();
    for (let attempt = 0; ; attempt += 1) {
      try {
        let result = null;
        const desired = ['open', 'accessory'].includes(command?.type) ? command.selection
          : ['close', 'end_session'].includes(command?.type) ? null : selectedFeature;

        await db.withExclusiveTransactionAsync(async (tx) => {
          const stored = await tx.getFirstAsync('SELECT value FROM app_settings WHERE key=?', STATE_KEY);
          let state = stored ? JSON.parse(stored.value) : null;
          let session = state ? await tx.getFirstAsync('SELECT * FROM sessions WHERE session_id=?', state.sessionId) : null;
          if (!session || session.ended_at !== null) { state = null; session = null; }

          const at = Math.max(observedAt, state?.lastSeenAt ?? observedAt);
          const iso = new Date(at).toISOString();

          async function closeSession(endedAt) {
            if (!state) return;
            await tx.runAsync(
              `UPDATE sessions SET ended_at=?, revision=revision+1
               WHERE session_id=? AND ended_at IS NULL`,
              new Date(endedAt).toISOString(), state.sessionId
            );
            state = null;
            session = null;
          }

          async function flushRunningFeature(currentState, currentIso) {
            const feature = currentState?.activeFeature;
            const sameProcess = currentState?.runId === RUN_ID;
            const wasForeground = sameProcess && currentState?.backgroundedAt === null;
            if (wasForeground && feature?.running && at > feature.lastAt) {
              await tx.runAsync(
                `INSERT INTO usage_events
                 (event_id,session_id,event_type,feature,product_id,occurred_at,duration_ms,details_json,synced)
                 VALUES(?,?,?,?,?,?,?,?,0)`,
                uuid(), currentState.sessionId, 'feature_duration', feature.feature,
                feature.productId, currentIso, at - feature.lastAt,
                JSON.stringify(feature.hotspotId ? { hotspot_id: feature.hotspotId } : {})
              );
              feature.lastAt = at;
            }
          }

          if (state && state.backgroundedAt !== null && at >= state.backgroundedAt + TIMEOUT_MS) {
            await closeSession(state.backgroundedAt + TIMEOUT_MS);
          }

          // Explicit logout / user-switch close: flush foreground time & feature, then end session.
          if (command?.type === 'end_session') {
            if (state) {
              const sameProcess = state.runId === RUN_ID;
              const wasForeground = sameProcess && state.backgroundedAt === null;
              if (wasForeground && at > state.lastSeenAt) {
                await tx.runAsync(
                  `UPDATE sessions SET foreground_duration_ms=foreground_duration_ms+?,
                   revision=revision+1 WHERE session_id=?`,
                  at - state.lastSeenAt, state.sessionId
                );
              }
              await flushRunningFeature(state, iso);
              await closeSession(at);
            }
            await tx.runAsync(
              `INSERT INTO app_settings(key,value) VALUES(?,?)
               ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
              STATE_KEY, JSON.stringify(null)
            );
            return;
          }

          // If the active user changed, close the previous user's session intact under
          // its original user_id before starting a new session for the current user.
          if (state && session && user && session.user_id !== user.user_id) {
            await flushRunningFeature(state, iso);
            await closeSession(state.lastSeenAt);
          }

          if (action === 'resume' && state && state.backgroundedAt === null && state.runId !== RUN_ID) {
            await closeSession(state.lastSeenAt);
          }

          // Never create a session when no salesperson is signed in.
          if (!user) {
            if (action === 'expire') {
              await tx.runAsync(
                `INSERT INTO app_settings(key,value) VALUES(?,?)
                 ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
                STATE_KEY, JSON.stringify(state)
              );
            }
            return;
          }

          if (action === 'resume' && !state) {
            const device = await tx.getFirstAsync('SELECT value FROM app_settings WHERE key=?', 'device_id');
            const sessionId = uuid();
            await tx.runAsync(
              `INSERT INTO sessions (session_id,user_id,device_id,country,subsidiary,
               started_at,ended_at,foreground_duration_ms,revision,synced_revision)
               VALUES(?,?,?,?,?,?,NULL,0,1,0)`,
              sessionId, user.user_id, device.value, user.country, user.subsidiary, iso
            );
            state = { sessionId, runId: RUN_ID, lastSeenAt: at, backgroundedAt: null, activeFeature: null };
          }

          if (state && action !== 'expire') {
            const sameProcess = state.runId === RUN_ID;
            const wasForeground = sameProcess && state.backgroundedAt === null;
            if (!sameProcess) state.activeFeature = null;

            if (wasForeground && at > state.lastSeenAt) {
              await tx.runAsync(
                `UPDATE sessions SET foreground_duration_ms=foreground_duration_ms+?,
                 revision=revision+1 WHERE session_id=?`,
                at - state.lastSeenAt, state.sessionId
              );
            }

            async function event(type, feature, id, duration = 0, details = {}) {
              await tx.runAsync(
                `INSERT INTO usage_events
                 (event_id,session_id,event_type,feature,product_id,occurred_at,duration_ms,details_json,synced)
                 VALUES(?,?,?,?,?,?,?,?,0)`,
                uuid(), state.sessionId, type, feature, id, iso, duration, JSON.stringify(details)
              );
            }

            if (command?.type === 'accessory' && (!wasForeground
              || state.activeFeature?.feature !== 'configuration'
              || state.activeFeature?.productId !== command.selection.productId)) {
              throw new Error('Open the configuration screen before changing accessories.');
            }

            const feature = state.activeFeature;
            if (wasForeground && feature?.running && at > feature.lastAt) {
              await event(
                'feature_duration', feature.feature, feature.productId, at - feature.lastAt,
                feature.hotspotId ? { hotspot_id: feature.hotspotId } : {}
              );
              feature.lastAt = at;
            }

            if (action === 'resume') {
              const unchanged = feature && desired && feature.feature === desired.feature
                && feature.productId === desired.productId && feature.hotspotId === desired.hotspotId;
              if (!unchanged) {
                state.activeFeature = desired ? { ...desired, running: true, lastAt: at } : null;
                if (desired) {
                  await event(
                    desired.feature === 'hotspot' ? 'hotspot_opened' : 'feature_opened',
                    desired.feature, desired.productId, 0,
                    desired.hotspotId ? { hotspot_id: desired.hotspotId } : {}
                  );
                }
              } else {
                feature.running = true;
                feature.lastAt = at;
              }
              state.runId = RUN_ID;
              state.lastSeenAt = at;
              state.backgroundedAt = null;

              if (productId) await event('product_view', 'product', productId);

              if (command?.type === 'native_ar') {
                // Native Android AR Activity runs outside RN foreground; record the
                // monotonic native elapsed duration once without double-counting.
                const elapsed = Math.max(0, Math.round(command.elapsedMs));
                await event('feature_opened', 'ar', command.productId, 0, {});
                if (elapsed > 0) {
                  await event('feature_duration', 'ar', command.productId, elapsed, {});
                  await tx.runAsync(
                    `UPDATE sessions SET foreground_duration_ms=foreground_duration_ms+?,
                     revision=revision+1 WHERE session_id=?`,
                    elapsed, state.sessionId
                  );
                }
              }

              if (command?.type === 'pdf') {
                const key = `pdf_export_v1:${command.exportId}`;
                const receipt = await tx.getFirstAsync('SELECT value FROM app_settings WHERE key=?', key);
                if (receipt && receipt.value !== command.productId) {
                  throw new Error('Export ID already belongs to another product.');
                }
                if (!receipt) {
                  await event('pdf_exported', 'pdf', command.productId, 0, { export_id: command.exportId });
                  await tx.runAsync('INSERT INTO app_settings(key,value) VALUES(?,?)', key, command.productId);
                }
              }

              if (command?.type === 'accessory') {
                const key = selectionKey(command.selection.productId, user.user_id);
                const storedSelection = await tx.getFirstAsync('SELECT value FROM app_settings WHERE key=?', key);
                const ids = storedSelection ? JSON.parse(storedSelection.value) : [];
                if (!Array.isArray(ids)) throw new Error('Invalid saved accessory selection.');
                const wasSelected = ids.includes(command.accessoryId);
                if (wasSelected !== command.selected) {
                  const updated = command.selected ? [...ids, command.accessoryId]
                    : ids.filter((id) => id !== command.accessoryId);
                  await tx.runAsync(
                    `INSERT INTO app_settings(key,value) VALUES(?,?)
                     ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
                    key, JSON.stringify(updated)
                  );
                  await event(
                    'configuration_changed', 'configuration', command.selection.productId, 0,
                    { accessory_id: command.accessoryId, action: command.selected ? 'add' : 'remove' }
                  );
                }
              }
            } else if (action === 'pause' && wasForeground) {
              state.lastSeenAt = at;
              state.backgroundedAt = at;
              if (state.activeFeature) { state.activeFeature.running = false; state.activeFeature.lastAt = null; }
            } else if (action === 'checkpoint' && wasForeground) {
              state.lastSeenAt = at;
            }
          }

          await tx.runAsync(
            `INSERT INTO app_settings(key,value) VALUES(?,?)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
            STATE_KEY, JSON.stringify(state)
          );
          if (state) {
            const saved = await tx.getFirstAsync('SELECT * FROM sessions WHERE session_id=?', state.sessionId);
            result = {
              sessionId: state.sessionId,
              userId: saved.user_id,
              status: state.backgroundedAt === null ? 'Active' : 'Paused',
              seconds: Math.floor(saved.foreground_duration_ms / 1000),
              activeFeature: state.activeFeature?.feature ?? null,
            };
          }
        });

        if (command) selectedFeature = desired;
        return result;
      } catch (error) {
        if (attempt >= 3 || !/locked|SQLITE_BUSY/i.test(error.message)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
  }

  function setActiveUser(user) {
    if (!user) {
      activeUser = null;
      selectedFeature = null;
      return;
    }
    activeUser = {
      user_id: user.user_id,
      country: user.country,
      subsidiary: user.subsidiary,
    };
  }

  function openFeature(feature, productId = 'BP-51C', hotspotId) {
    if (!validProduct(productId)) return Promise.reject(new Error('A valid product ID is required.'));
    return enqueue('resume', null, { type: 'open', selection: { feature, productId, ...(hotspotId ? { hotspotId } : {}) } });
  }

  async function getFeatureStats(feature) {
    const db = await getDatabase();
    const userId = activeUser?.user_id ?? null;
    if (userId) {
      return db.getFirstAsync(
        `SELECT
          COALESCE(SUM(CASE WHEN e.event_type IN ('feature_opened','hotspot_opened') THEN 1 ELSE 0 END),0) AS opens,
          COALESCE(SUM(CASE WHEN e.event_type='feature_duration' THEN e.duration_ms ELSE 0 END),0) AS durationMs,
          COALESCE(SUM(CASE WHEN e.event_type='configuration_changed' THEN 1 ELSE 0 END),0) AS changes,
          COALESCE(SUM(CASE WHEN e.event_type='pdf_exported' THEN 1 ELSE 0 END),0) AS exports,
          COALESCE(SUM(CASE WHEN e.synced=0 THEN 1 ELSE 0 END),0) AS pendingRecords
         FROM usage_events e JOIN sessions s ON s.session_id = e.session_id
         WHERE e.feature=? AND s.user_id=?`,
        feature, userId
      );
    }
    return { opens: 0, durationMs: 0, changes: 0, exports: 0, pendingRecords: 0 };
  }

  async function getConfigurationSelection(productId = 'BP-51C', userId = activeUser?.user_id) {
    if (!validProduct(productId)) throw new Error('A valid product ID is required.');
    if (!userId) return [];
    const db = await getDatabase();
    const row = await db.getFirstAsync('SELECT value FROM app_settings WHERE key=?', selectionKey(productId, userId));
    return row ? JSON.parse(row.value) : [];
  }

  function setAccessorySelected(accessoryId, selected, productId = 'BP-51C') {
    if (!validProduct(productId) || !validProduct(accessoryId) || typeof selected !== 'boolean') {
      return Promise.reject(new Error('Invalid accessory selection.'));
    }
    return enqueue('resume', null, {
      type: 'accessory',
      selection: { feature: 'configuration', productId },
      accessoryId,
      selected,
    });
  }

  return {
    setActiveUser,
    getActiveUser: () => (activeUser ? { ...activeUser } : null),
    resume: () => enqueue('resume'),
    pause: () => enqueue('pause'),
    checkpoint: () => enqueue('checkpoint'),
    expire: () => enqueue('expire'),
    endSession: () => enqueue('pause', null, { type: 'end_session' }),
    recordProductView: (id) => {
      if (!validProduct(id)) return Promise.reject(new Error('A valid product ID is required.'));
      return enqueue('resume', id);
    },
    open3DView: (id) => openFeature('view_3d', id),
    openConfiguration: (id) => openFeature('configuration', id),
    openHotspot: (productId, hotspotId) => (validProduct(hotspotId)
      ? openFeature('hotspot', productId, hotspotId)
      : Promise.reject(new Error('A valid hotspot ID is required.'))),
    openAR: (id) => openFeature('ar', id),
    recordNativeArSession: (productId, elapsedMs) => {
      if (!validProduct(productId) || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
        return Promise.reject(new Error('Valid product ID and non-negative native AR duration are required.'));
      }
      return enqueue('resume', null, { type: 'native_ar', productId, elapsedMs });
    },
    recordPdfExport: (productId, exportId) => {
      if (!validProduct(productId) || !validProduct(exportId)) {
        return Promise.reject(new Error('Valid product and completed export IDs are required.'));
      }
      return enqueue('resume', null, { type: 'pdf', productId, exportId });
    },
    getHotspotStats: () => getFeatureStats('hotspot'),
    getARStats: () => getFeatureStats('ar'),
    getPdfStats: () => getFeatureStats('pdf'),
    close3DView: () => enqueue('resume', null, { type: 'close' }),
    closeFeature: () => enqueue('resume', null, { type: 'close' }),
    get3DStats: () => getFeatureStats('view_3d'),
    getConfigurationStats: () => getFeatureStats('configuration'),
    getConfigurationSelection,
    setAccessorySelected,
  };
}
