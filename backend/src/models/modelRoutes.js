import express from 'express';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Authoritative mapping of the BP-15C printer series to its four GLB assets in
// backend/models/. All four files share one real-world meter coordinate space
// with embedded accessory mounting positions.
export const MODEL_SERIES = {
  'BP-15C': {
    seriesId: 'BP-15C',
    name: 'Sharp BP-15C',
    legacyIds: ['BP-51C'],
    files: [
      {
        key: 'base',
        role: 'base',
        accessoryId: null,
        label: 'Base printer (TU11)',
        filename: 'Base-Model-TU11.glb',
      },
      {
        key: 'BP-DE12',
        role: 'accessory',
        accessoryId: 'BP-DE12',
        label: 'Paper drawer (BP-DE12)',
        filename: 'TRAY-DE12.glb',
      },
      {
        key: 'BP-FN15',
        role: 'accessory',
        accessoryId: 'BP-FN15',
        label: 'Finisher (BP-FN15)',
        filename: 'Finisher-FN15.glb',
      },
      {
        key: 'BP-LC10',
        role: 'accessory',
        accessoryId: 'BP-LC10',
        label: 'Large-capacity tray (BP-LC10)',
        filename: 'Large-Capacitor-LC10.glb',
      },
    ],
  },
};

const DEFAULT_MODELS_DIR = fileURLToPath(new URL('../../models', import.meta.url));

function resolveSeries(rawId) {
  const id = String(rawId ?? '').trim();
  if (MODEL_SERIES[id]) return MODEL_SERIES[id];
  return Object.values(MODEL_SERIES).find((s) => s.legacyIds?.includes(id)) ?? null;
}

export function createModelRouter({ modelsDir = DEFAULT_MODELS_DIR } = {}) {
  const router = express.Router();
  const digestCache = new Map(); // filename -> { mtimeMs, size, sha256 }

  function inspectFile(filename) {
    const filePath = join(modelsDir, filename);
    if (!existsSync(filePath)) return null;
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size < 20) return null;

    const cached = digestCache.get(filename);
    if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
      return { filePath, size: stats.size, sha256: cached.sha256 };
    }
    const sha256 = createHash('sha256').update(readFileSync(filePath)).digest('hex');
    digestCache.set(filename, { mtimeMs: stats.mtimeMs, size: stats.size, sha256 });
    return { filePath, size: stats.size, sha256 };
  }

  // Returns the authoritative manifest (filenames, sizes, SHA-256 digests, download paths)
  // for a printer series so the mobile app can verify downloads and reuse valid local files.
  router.get('/:seriesId/manifest', (req, res) => {
    const series = resolveSeries(req.params.seriesId);
    if (!series) {
      return res.status(404).json({ status: 'error', code: 'not_found', error: 'Model series not found.' });
    }
    const files = series.files.map((entry) => {
      const info = inspectFile(entry.filename);
      return {
        ...entry,
        available: Boolean(info),
        sizeBytes: info?.size ?? 0,
        sha256: info?.sha256 ?? null,
        downloadPath: `/models/${encodeURIComponent(series.seriesId)}/files/${encodeURIComponent(entry.filename)}`,
      };
    });
    const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    return res.json({
      status: 'ok',
      data: {
        seriesId: series.seriesId,
        name: series.name,
        legacyIds: series.legacyIds,
        totalFiles: files.length,
        totalBytes,
        allAvailable: files.every((f) => f.available),
        files,
      },
    });
  });

  // Streams one verified GLB file from backend/models/ (allowlisted by series manifest).
  router.get('/:seriesId/files/:filename', (req, res) => {
    const series = resolveSeries(req.params.seriesId);
    if (!series) {
      return res.status(404).json({ status: 'error', code: 'not_found', error: 'Model series not found.' });
    }
    const entry = series.files.find((f) => f.filename === req.params.filename);
    if (!entry) {
      return res.status(404).json({ status: 'error', code: 'not_found', error: 'Model file not found in series.' });
    }
    const info = inspectFile(entry.filename);
    if (!info) {
      return res.status(404).json({ status: 'error', code: 'file_missing', error: 'Model file is missing on server.' });
    }
    res.set({
      'Content-Type': 'model/gltf-binary',
      'Content-Length': String(info.size),
      'Cache-Control': 'public, max-age=3600',
      'X-Model-Sha256': info.sha256,
    });
    const stream = createReadStream(info.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ status: 'error', error: 'Failed to stream model file.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  return router;
}
