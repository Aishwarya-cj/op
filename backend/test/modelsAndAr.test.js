import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { applyCoreSchema, applyAuthSchema } from '../src/db/schema.js';
import { createModelStorageEngine } from '../../frontend/src/models/modelStorageEngine.js';
import { getProductById } from '../../frontend/src/data/catalogue.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startModelTestServer() {
  const db = new DatabaseSync(':memory:');
  applyCoreSchema(db);
  applyAuthSchema(db);
  const app = createApp({ db, config: loadConfig(), modelsDir: path.join(__dirname, '..', 'models') });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

// In-memory persistent filesystem adapter matching expo-file-system/legacy API used by modelStorageEngine.
function createMemoryFs({ onDownloadStart } = {}) {
  const files = new Map(); // uri -> Buffer
  const downloadCalls = [];

  return {
    files,
    downloadCalls,
    documentDirectory: 'file:///app-docs/',
    async getInfoAsync(uri) {
      if (!files.has(uri)) return { exists: false, size: 0 };
      const buf = files.get(uri);
      return { exists: true, size: buf.length };
    },
    async makeDirectoryAsync() {},
    async readAsStringAsync(uri) {
      if (!files.has(uri)) throw new Error(`File not found: ${uri}`);
      return files.get(uri).toString('utf8');
    },
    async writeAsStringAsync(uri, content) {
      files.set(uri, Buffer.from(content, 'utf8'));
    },
    async moveAsync({ from, to }) {
      if (!files.has(from)) throw new Error(`Source not found: ${from}`);
      files.set(to, files.get(from));
      files.delete(from);
    },
    async deleteAsync(uri, opts = {}) {
      if (!files.has(uri) && !opts.idempotent) throw new Error(`Not found: ${uri}`);
      files.delete(uri);
    },
    createDownloadResumable(url, fileUri) {
      let aborted = false;
      const controller = new AbortController();
      return {
        async downloadAsync() {
          downloadCalls.push({ url, fileUri });
          if (onDownloadStart) {
            await onDownloadStart({ url, fileUri, files });
          }
          // Write a partial buffer before fetching to verify .part cleanup on cancellation.
          files.set(fileUri, Buffer.from('partial-glb-bytes'));
          if (aborted) {
            const err = new Error('Cancelled');
            err.name = 'AbortError';
            throw err;
          }
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) return { status: res.status, uri: fileUri };
          const buf = Buffer.from(await res.arrayBuffer());
          if (aborted) {
            const err = new Error('Cancelled');
            err.name = 'AbortError';
            throw err;
          }
          files.set(fileUri, buf);
          return { status: res.status, uri: fileUri };
        },
        async cancelAsync() {
          aborted = true;
          controller.abort();
        },
      };
    },
  };
}

test('Backend serves BP-15C manifest (plus BP-51C alias) and streams all four real GLB files', async () => {
  const srv = await startModelTestServer();
  try {
    const manifestRes = await fetch(`${srv.baseUrl}/models/BP-15C/manifest`);
    assert.equal(manifestRes.status, 200);
    const { data: manifest } = await manifestRes.json();
    assert.equal(manifest.seriesId, 'BP-15C');
    assert.equal(manifest.files.length, 4);

    const filenames = manifest.files.map((f) => f.filename);
    assert.deepEqual(filenames, [
      'Base-Model-TU11.glb',
      'TRAY-DE12.glb',
      'Finisher-FN15.glb',
      'Large-Capacitor-LC10.glb',
    ]);

    for (const file of manifest.files) {
      assert.ok(file.sizeBytes > 100000, `${file.filename} should have real GLB size`);
      assert.match(file.sha256, /^[a-f0-9]{64}$/);
      const fileRes = await fetch(`${srv.baseUrl}${file.downloadPath}`);
      assert.equal(fileRes.status, 200);
      assert.equal(fileRes.headers.get('content-type'), 'model/gltf-binary');
      const buf = Buffer.from(await fileRes.arrayBuffer());
      assert.equal(buf.length, file.sizeBytes);
      // glTF binary magic header "glTF"
      assert.equal(buf.readUInt32LE(0), 0x46546c67);
    }

    // Legacy BP-51C alias resolves cleanly to BP-15C manifest
    const aliasRes = await fetch(`${srv.baseUrl}/models/BP-51C/manifest`);
    assert.equal(aliasRes.status, 200);
    const { data: aliasManifest } = await aliasRes.json();
    assert.equal(aliasManifest.seriesId, 'BP-15C');

    // Unknown file is rejected
    const badRes = await fetch(`${srv.baseUrl}/models/BP-15C/files/not-in-manifest.glb`);
    assert.equal(badRes.status, 404);
  } finally {
    await srv.close();
  }
});

test('Model storage engine covers all 6 download, 3D, offline AR, cancel/resume, and selection scenarios', async () => {
  const srv = await startModelTestServer();
  try {
    // Legacy ID preservation check
    assert.equal(getProductById('BP-51C')?.id, 'BP-15C');
    assert.equal(getProductById('BP-15C')?.modelFiles.length, 4);

    // --- Scenario 1: Fresh install online ---
    const memFs = createMemoryFs();
    let fetchCount = 0;
    const trackedFetch = (...args) => {
      fetchCount += 1;
      return fetch(...args);
    };

    const engine = createModelStorageEngine({
      fs: memFs,
      getApiUrl: () => srv.baseUrl,
      fetchRequest: trackedFetch,
      getProduct: getProductById,
    });

    const initialStatus = await engine.getSeriesOfflineStatus('BP-15C');
    assert.equal(initialStatus.readyOffline, false);
    assert.equal(initialStatus.verifiedCount, 0);

    // Online 3D view fetches base remotely without marking series Ready offline
    const fresh3d = await engine.resolveModelsFor3D('BP-15C', [], { isOnline: true });
    assert.equal(fresh3d.ok, true);
    assert.equal(fresh3d.usedRemote, true);
    assert.equal(fresh3d.models.length, 1);
    assert.equal(fresh3d.models[0].filename, 'Base-Model-TU11.glb');
    assert.equal(fresh3d.models[0].source, 'remote');
    assert.equal((await engine.getSeriesOfflineStatus('BP-15C')).readyOffline, false);

    // Opening AR on fresh install makes ZERO network calls and returns the required message
    const fetchCountBeforeAr = fetchCount;
    const downloadCountBeforeAr = memFs.downloadCalls.length;
    const freshAr = await engine.resolveModelsForAR('BP-15C', []);
    assert.equal(freshAr.ok, false);
    assert.equal(freshAr.code, 'download_required');
    assert.equal(freshAr.message, 'Please download the BP-15C series before opening AR.');
    assert.equal(fetchCount, fetchCountBeforeAr);
    assert.equal(memFs.downloadCalls.length, downloadCountBeforeAr);

    // --- Scenario 2: One-tap download (plus duplicate-tap protection) ---
    const progressLabels = [];
    const firstDownload = engine.downloadSeriesForeground('BP-15C', {
      onProgress: (p) => progressLabels.push(p.label),
    });
    const duplicateDownload = engine.downloadSeriesForeground('BP-15C');
    assert.equal(firstDownload, duplicateDownload, 'Concurrent download taps must share the same in-flight task');

    const dlStatus = await firstDownload;
    assert.equal(dlStatus.readyOffline, true);
    assert.equal(dlStatus.verifiedCount, 4);
    assert.ok(progressLabels.includes('Downloading BP-15C · 1 of 4 files complete.'));
    assert.ok(progressLabels.includes('Downloading BP-15C · 2 of 4 files complete.'));
    assert.ok(progressLabels.includes('Downloading BP-15C · 3 of 4 files complete.'));
    assert.ok(progressLabels.includes('Downloading BP-15C · 4 of 4 files complete.'));

    // --- Scenario 4: Offline after app restart ---
    const restartedEngine = createModelStorageEngine({
      fs: memFs,
      getApiUrl: () => srv.baseUrl,
      fetchRequest: () => {
        throw new Error('Network should not be called while offline');
      },
      getProduct: getProductById,
    });

    const restartedStatus = await restartedEngine.getSeriesOfflineStatus('BP-15C');
    assert.equal(restartedStatus.readyOffline, true);
    assert.equal(restartedStatus.verifiedCount, 4);

    // --- Scenario 6: Selection accuracy (offline 3D + AR with 1 accessory selected) ---
    const offline3d = await restartedEngine.resolveModelsFor3D('BP-15C', ['BP-DE12'], { isOnline: false });
    assert.equal(offline3d.ok, true);
    assert.equal(offline3d.usedRemote, false);
    assert.deepEqual(
      offline3d.models.map((m) => m.filename),
      ['Base-Model-TU11.glb', 'TRAY-DE12.glb']
    );

    const offlineAr = await restartedEngine.resolveModelsForAR('BP-15C', ['BP-DE12']);
    assert.equal(offlineAr.ok, true);
    assert.equal(offlineAr.fileUris.length, 2);
    assert.ok(offlineAr.fileUris[0].endsWith('/Base-Model-TU11.glb'));
    assert.ok(offlineAr.fileUris[1].endsWith('/TRAY-DE12.glb'));
    assert.ok(offlineAr.fileUris.every((u) => u.startsWith('file://')));
    // Unselected accessories remain saved on disk
    assert.equal(memFs.files.has('file:///app-docs/sharp-models/BP-15C/Finisher-FN15.glb'), true);
    assert.equal(memFs.files.has('file:///app-docs/sharp-models/BP-15C/Large-Capacitor-LC10.glb'), true);

    // --- Scenario 5: One required accessory file missing ---
    await memFs.deleteAsync('file:///app-docs/sharp-models/BP-15C/TRAY-DE12.glb');
    const partialStatus = await engine.getSeriesOfflineStatus('BP-15C');
    assert.equal(partialStatus.readyOffline, false);
    assert.equal(partialStatus.verifiedCount, 3);

    // Online 3D uses local base + fetches ONLY missing accessory from backend
    const mixed3d = await engine.resolveModelsFor3D('BP-15C', ['BP-DE12'], { isOnline: true });
    assert.equal(mixed3d.ok, true);
    assert.equal(mixed3d.usedRemote, true);
    assert.equal(mixed3d.models[0].filename, 'Base-Model-TU11.glb');
    assert.equal(mixed3d.models[0].source, 'local');
    assert.equal(mixed3d.models[1].filename, 'TRAY-DE12.glb');
    assert.equal(mixed3d.models[1].source, 'remote');
    // Still NOT marked Ready offline
    assert.equal((await engine.getSeriesOfflineStatus('BP-15C')).readyOffline, false);

    // AR still blocks with zero network requests
    const fetchBeforePartialAr = fetchCount;
    const partialAr = await engine.resolveModelsForAR('BP-15C', ['BP-DE12']);
    assert.equal(partialAr.ok, false);
    assert.equal(partialAr.code, 'download_required');
    assert.equal(partialAr.message, 'Please download the BP-15C series before opening AR.');
    assert.equal(fetchCount, fetchBeforePartialAr);

    // --- Scenario 3: Back or app switch midway (cancel after 2 files, discard .part, resume only 2) ---
    const cancelController = new AbortController();
    let seenDownloads = 0;
    const cancelFs = createMemoryFs({
      onDownloadStart: async () => {
        seenDownloads += 1;
        if (seenDownloads === 3) {
          cancelController.abort();
        }
      },
    });
    const cancelEngine = createModelStorageEngine({
      fs: cancelFs,
      getApiUrl: () => srv.baseUrl,
      fetchRequest: fetch,
      getProduct: getProductById,
    });

    await assert.rejects(
      () => cancelEngine.downloadSeriesForeground('BP-15C', { signal: cancelController.signal }),
      (err) => err?.code === 'cancelled'
    );
    const afterCancelStatus = await cancelEngine.getSeriesOfflineStatus('BP-15C');
    assert.equal(afterCancelStatus.readyOffline, false);
    assert.equal(afterCancelStatus.verifiedCount, 2);
    // Incomplete .part file was discarded
    const leftoverParts = [...cancelFs.files.keys()].filter((k) => k.endsWith('.part'));
    assert.deepEqual(leftoverParts, []);

    // Resume downloads ONLY the 2 missing files
    const callsBeforeResume = cancelFs.downloadCalls.length;
    const resumedStatus = await cancelEngine.downloadSeriesForeground('BP-15C');
    assert.equal(resumedStatus.readyOffline, true);
    assert.equal(resumedStatus.verifiedCount, 4);
    assert.equal(cancelFs.downloadCalls.length - callsBeforeResume, 2);

    // Delete downloaded models clears disk storage and blocks AR again
    const deletedStatus = await cancelEngine.deleteSeriesModels('BP-15C');
    assert.equal(deletedStatus.readyOffline, false);
    assert.equal(deletedStatus.verifiedCount, 0);
    const arAfterDelete = await cancelEngine.resolveModelsForAR('BP-15C', ['BP-DE12']);
    assert.equal(arAfterDelete.ok, false);
    assert.equal(arAfterDelete.code, 'download_required');
  } finally {
    await srv.close();
  }
});
