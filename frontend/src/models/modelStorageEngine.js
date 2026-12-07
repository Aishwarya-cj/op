// Platform-independent model storage & foreground-only download engine.
// File system, fetch, and network checks are injected so all offline/online,
// cancellation, partial-resume, 3D-fallback, and AR-local-only behaviors can be
// verified cleanly in automated tests.

export function createModelStorageEngine({
  fs,
  getApiUrl,
  fetchRequest = (...args) => fetch(...args),
  getProduct,
}) {
  const activeDownloads = new Map(); // seriesId -> Promise

  const seriesDir = (seriesId) => `${fs.documentDirectory}sharp-models/${seriesId}/`;
  const filePath = (seriesId, filename) => `${seriesDir(seriesId)}${filename}`;
  const partPath = (seriesId, filename) => `${seriesDir(seriesId)}${filename}.part`;
  const manifestPath = (seriesId) => `${seriesDir(seriesId)}manifest.json`;

  async function readSavedManifest(seriesId) {
    try {
      const info = await fs.getInfoAsync(manifestPath(seriesId));
      if (!info?.exists) return null;
      const raw = await fs.readAsStringAsync(manifestPath(seriesId));
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  async function writeSavedManifest(seriesId, manifest) {
    await fs.makeDirectoryAsync(seriesDir(seriesId), { intermediates: true });
    await fs.writeAsStringAsync(manifestPath(seriesId), JSON.stringify(manifest));
  }

  async function isFileValid(uri, expectedSize = null) {
    try {
      const info = await fs.getInfoAsync(uri);
      if (!info?.exists || info.isDirectory) return false;
      const size = Number(info.size ?? 0);
      if (size < 20) return false;
      if (Number.isFinite(expectedSize) && expectedSize > 0 && size !== expectedSize) return false;
      return true;
    } catch {
      return false;
    }
  }

  // Always rechecks actual files on disk before reporting Ready offline.
  async function getSeriesOfflineStatus(seriesId) {
    const product = getProduct(seriesId);
    if (!product?.modelFiles?.length) {
      return {
        seriesId,
        readyOffline: false,
        verifiedCount: 0,
        totalFiles: 0,
        files: {},
      };
    }

    const saved = await readSavedManifest(product.id);
    const savedByFilename = new Map((saved?.files ?? []).map((f) => [f.filename, f]));
    const files = {};
    let verifiedCount = 0;

    for (const entry of product.modelFiles) {
      const uri = filePath(product.id, entry.filename);
      const expectedSize = savedByFilename.get(entry.filename)?.sizeBytes ?? null;
      const valid = await isFileValid(uri, expectedSize);
      if (valid) verifiedCount += 1;
      files[entry.key] = {
        ...entry,
        uri,
        valid,
        sizeBytes: expectedSize,
      };
    }

    return {
      seriesId: product.id,
      readyOffline: verifiedCount === product.modelFiles.length && product.modelFiles.length > 0,
      verifiedCount,
      totalFiles: product.modelFiles.length,
      files,
    };
  }

  // Foreground-only download of ALL files in the series into persistent storage.
  // - Cancels the active transfer immediately if signal aborts (Back, navigation,
  //   screen lock, or app switch).
  // - Discards incomplete .part files while preserving already-completed files.
  // - Prevents duplicate concurrent downloads for the same series.
  function downloadSeriesForeground(seriesId, { onProgress = () => {}, signal = null } = {}) {
    const product = getProduct(seriesId);
    if (!product?.modelFiles?.length) {
      return Promise.reject(new Error('Unknown printer series.'));
    }
    const key = product.id;
    if (activeDownloads.has(key)) {
      return activeDownloads.get(key);
    }

    const task = (async () => {
      if (signal?.aborted) {
        const err = new Error('Download cancelled.');
        err.code = 'cancelled';
        throw err;
      }

      const apiBase = getApiUrl().replace(/\/+$/, '');
      const manifestAbort = new AbortController();
      const onOuterAbort = () => manifestAbort.abort();
      if (signal) signal.addEventListener('abort', onOuterAbort, { once: true });

      let serverManifest;
      try {
        const res = await fetchRequest(`${apiBase}/models/${encodeURIComponent(key)}/manifest`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: manifestAbort.signal,
        });
        const json = await res.json();
        if (!res.ok || json?.status !== 'ok' || !Array.isArray(json?.data?.files)) {
          throw new Error(json?.error || 'Could not load model list from server.');
        }
        serverManifest = json.data;
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') {
          const err = new Error('Download cancelled.');
          err.code = 'cancelled';
          throw err;
        }
        throw new Error('Could not reach the server. Check your internet connection and try again.');
      } finally {
        if (signal) signal.removeEventListener('abort', onOuterAbort);
      }

      await fs.makeDirectoryAsync(seriesDir(key), { intermediates: true });
      const savedManifest = (await readSavedManifest(key)) ?? { seriesId: key, files: [] };
      const savedMap = new Map(savedManifest.files.map((f) => [f.filename, f]));

      const totalFiles = serverManifest.files.length;
      let completedCount = 0;

      // Count already-valid files first so progress reflects true state.
      const plan = [];
      for (const remote of serverManifest.files) {
        const destUri = filePath(key, remote.filename);
        const alreadyValid = await isFileValid(destUri, remote.sizeBytes);
        if (alreadyValid) {
          completedCount += 1;
          savedMap.set(remote.filename, {
            key: remote.key,
            filename: remote.filename,
            sizeBytes: remote.sizeBytes,
            sha256: remote.sha256,
          });
        } else {
          plan.push(remote);
        }
      }

      onProgress({
        completedFiles: completedCount,
        totalFiles,
        currentFileFraction: 0,
        label: `Downloading ${key} · ${completedCount} of ${totalFiles} files complete.`,
      });

      for (const remote of plan) {
        if (signal?.aborted) {
          const err = new Error('Download cancelled.');
          err.code = 'cancelled';
          throw err;
        }
        const tempUri = partPath(key, remote.filename);
        const destUri = filePath(key, remote.filename);
        await fs.deleteAsync(tempUri, { idempotent: true }).catch(() => {});

        const remoteUrl = remote.downloadUrl || `${apiBase}${remote.downloadPath}`;
        let activeResumable = null;
        const cancelTransfer = () => {
          if (activeResumable) {
            Promise.resolve(
              typeof activeResumable.cancelAsync === 'function'
                ? activeResumable.cancelAsync()
                : activeResumable.pauseAsync?.()
            ).catch(() => {});
          }
        };
        if (signal) signal.addEventListener('abort', cancelTransfer, { once: true });

        try {
          activeResumable = fs.createDownloadResumable(
            remoteUrl,
            tempUri,
            {},
            (progress) => {
              if (signal?.aborted) return;
              const expected = progress?.totalBytesExpectedToWrite > 0
                ? progress.totalBytesExpectedToWrite
                : remote.sizeBytes;
              const fraction = expected > 0
                ? Math.min(1, Math.max(0, (progress?.totalBytesWritten ?? 0) / expected))
                : 0;
              onProgress({
                completedFiles: completedCount,
                totalFiles,
                currentFileFraction: fraction,
                label: `Downloading ${key} · ${completedCount} of ${totalFiles} files complete.`,
              });
            }
          );

          const result = await activeResumable.downloadAsync();
          if (signal?.aborted || !result?.uri) {
            await fs.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
            const err = new Error('Download cancelled.');
            err.code = 'cancelled';
            throw err;
          }

          const valid = await isFileValid(tempUri, remote.sizeBytes);
          if (!valid) {
            await fs.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
            throw new Error(`Downloaded file ${remote.filename} was incomplete. Tap Download to retry.`);
          }

          await fs.deleteAsync(destUri, { idempotent: true }).catch(() => {});
          await fs.moveAsync({ from: tempUri, to: destUri });

          savedMap.set(remote.filename, {
            key: remote.key,
            filename: remote.filename,
            sizeBytes: remote.sizeBytes,
            sha256: remote.sha256,
          });
          await writeSavedManifest(key, {
            seriesId: key,
            updatedAt: new Date().toISOString(),
            files: [...savedMap.values()],
          });

          completedCount += 1;
          onProgress({
            completedFiles: completedCount,
            totalFiles,
            currentFileFraction: 0,
            label: `Downloading ${key} · ${completedCount} of ${totalFiles} files complete.`,
          });
        } catch (error) {
          await fs.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
          if (signal?.aborted || error?.code === 'cancelled') {
            const err = new Error('Download cancelled.');
            err.code = 'cancelled';
            throw err;
          }
          if (/ENOSPC|no space|storage|disk/i.test(error?.message || '')) {
            throw new Error('Not enough storage space on this phone. Free up space and try again.');
          }
          throw new Error(error?.message || 'Download interrupted. Check your connection and try again.');
        } finally {
          if (signal) signal.removeEventListener('abort', cancelTransfer);
          activeResumable = null;
        }
      }

      return getSeriesOfflineStatus(key);
    })().finally(() => {
      activeDownloads.delete(key);
    });

    activeDownloads.set(key, task);
    return task;
  }

  function requiredModelEntries(product, selectedAccessoryIds = []) {
    const selectedSet = new Set(selectedAccessoryIds);
    return product.modelFiles.filter(
      (entry) => entry.role === 'base' || selectedSet.has(entry.accessoryId)
    );
  }

  // 3D View resolution:
  // - Checks persistent local storage FIRST for the base printer and each selected accessory.
  // - If any required file is missing and online, fetches ONLY that missing file from the
  //   backend into a non-persistent preview source (never marks the series Ready offline).
  // - If missing and offline, returns a clear offline error.
  async function resolveModelsFor3D(seriesId, selectedAccessoryIds = [], { isOnline = true, signal = null } = {}) {
    const product = getProduct(seriesId);
    if (!product?.modelFiles?.length) {
      return { ok: false, code: 'unknown_series', message: '3D model definitions not found.' };
    }
    const status = await getSeriesOfflineStatus(product.id);
    const required = requiredModelEntries(product, selectedAccessoryIds);
    const apiBase = getApiUrl().replace(/\/+$/, '');
    const resolved = [];
    const missing = [];

    for (const entry of required) {
      const local = status.files[entry.key];
      if (local?.valid) {
        resolved.push({
          key: entry.key,
          filename: entry.filename,
          label: entry.label,
          source: 'local',
          uri: local.uri,
        });
      } else {
        missing.push(entry);
      }
    }

    if (missing.length > 0 && !isOnline) {
      return {
        ok: false,
        code: 'offline_missing',
        missingFiles: missing.map((m) => m.filename),
        message: `Offline: download the ${product.id} series while online to view this configuration in 3D.`,
      };
    }

    for (const entry of missing) {
      if (signal?.aborted) {
        return { ok: false, code: 'cancelled', message: '3D model load cancelled.' };
      }
      const remoteUrl = `${apiBase}/models/${encodeURIComponent(product.id)}/files/${encodeURIComponent(entry.filename)}`;
      resolved.push({
        key: entry.key,
        filename: entry.filename,
        label: entry.label,
        source: 'remote',
        uri: remoteUrl,
      });
    }

    return {
      ok: true,
      seriesId: product.id,
      models: resolved,
      usedRemote: missing.length > 0,
      readyOffline: status.readyOffline,
    };
  }

  // AR resolution:
  // - Uses persistent LOCAL files ONLY, even when the phone is online.
  // - Makes ZERO network requests.
  // - If base or any selected accessory file is missing, stays on catalogue with exact message.
  async function resolveModelsForAR(seriesId, selectedAccessoryIds = []) {
    const product = getProduct(seriesId);
    if (!product?.modelFiles?.length) {
      return {
        ok: false,
        code: 'unknown_series',
        message: 'AR model definitions not found.',
      };
    }
    const status = await getSeriesOfflineStatus(product.id);
    const required = requiredModelEntries(product, selectedAccessoryIds);
    const missing = required.filter((entry) => !status.files[entry.key]?.valid);

    if (missing.length > 0) {
      return {
        ok: false,
        code: 'download_required',
        missingFiles: missing.map((m) => m.filename),
        message: `Please download the ${product.id} series before opening AR.`,
      };
    }

    return {
      ok: true,
      seriesId: product.id,
      fileUris: required.map((entry) => status.files[entry.key].uri),
    };
  }

  // Deletes all locally downloaded GLB files, partial transfers, and manifest for a series.
  // Never touches usage analytics, quotes, or accessory selections.
  async function deleteSeriesModels(seriesId) {
    const product = getProduct(seriesId);
    const key = product?.id ?? seriesId;
    if (activeDownloads.has(key)) {
      throw new Error('Cancel the active download before deleting local models.');
    }
    if (product?.modelFiles) {
      for (const entry of product.modelFiles) {
        await fs.deleteAsync(filePath(key, entry.filename), { idempotent: true }).catch(() => {});
        await fs.deleteAsync(partPath(key, entry.filename), { idempotent: true }).catch(() => {});
      }
    }
    await fs.deleteAsync(manifestPath(key), { idempotent: true }).catch(() => {});
    await fs.deleteAsync(seriesDir(key), { idempotent: true }).catch(() => {});
    return getSeriesOfflineStatus(key);
  }

  return {
    getSeriesOfflineStatus,
    downloadSeriesForeground,
    deleteSeriesModels,
    resolveModelsFor3D,
    resolveModelsForAR,
    isDownloading: (seriesId) => activeDownloads.has(getProduct(seriesId)?.id ?? seriesId),
  };
}
