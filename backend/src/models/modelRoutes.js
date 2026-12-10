import express from 'express';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// Authoritative mapping of the BP-15C printer series to its four GLB assets.
// Locally served from backend/models/; on AWS Lambda served from private S3
// via short-lived presigned GET URLs (direct downloadUrl + 302 redirect).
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
      {
        key: 'BP-TR12',
        role: 'accessory',
        accessoryId: 'BP-TR12',
        label: 'Exit tray (BP-TR12)',
        filename: 'BP-TR12.glb',
      },
      {
        key: 'BP-TR12-1',
        role: 'accessory',
        accessoryId: 'BP-TR12-1',
        label: 'Compact exit tray (BP-TR12-1)',
        filename: 'BP-TR12 1.glb',
      },
      {
        key: 'BP-UT10',
        role: 'accessory',
        accessoryId: 'BP-UT10',
        label: 'Utility table (BP-UT10)',
        filename: 'BP-UT10.glb',
      },
    ],
  },
};

const DEFAULT_MODELS_DIR = fileURLToPath(new URL('../../models', import.meta.url));
const S3_HEAD_CACHE_TTL_MS = 5 * 60 * 1000;

function resolveSeries(rawId) {
  const id = String(rawId ?? '').trim();
  if (MODEL_SERIES[id]) return MODEL_SERIES[id];
  return Object.values(MODEL_SERIES).find((s) => s.legacyIds?.includes(id)) ?? null;
}

export function createModelRouter({
  modelsDir = DEFAULT_MODELS_DIR,
  s3Client = null,
  s3Bucket = null,
  s3Prefix = 'models',
  presignUrl = null,
  presignExpiresInSeconds = 3600,
} = {}) {
  const router = express.Router();
  const digestCache = new Map(); // local filename -> { mtimeMs, size, sha256 }
  const s3HeadCache = new Map(); // s3Key -> { checkedAt, info }
  const useS3 = Boolean(s3Bucket && s3Client);
  const cleanPrefix = String(s3Prefix ?? 'models').replace(/^\/+|\/+$/g, '');

  function objectKey(seriesId, filename) {
    return cleanPrefix ? `${cleanPrefix}/${seriesId}/${filename}` : `${seriesId}/${filename}`;
  }

  function inspectLocalFile(filename) {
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

  async function inspectS3File(seriesId, filename) {
    const key = objectKey(seriesId, filename);
    const cached = s3HeadCache.get(key);
    if (cached && Date.now() - cached.checkedAt < S3_HEAD_CACHE_TTL_MS) {
      return cached.info;
    }
    try {
      const head = await s3Client.send(new HeadObjectCommand({
        Bucket: s3Bucket,
        Key: key,
      }));
      const size = Number(head.ContentLength ?? 0);
      if (size < 20) {
        s3HeadCache.set(key, { checkedAt: Date.now(), info: null });
        return null;
      }
      const sha256 = head.Metadata?.sha256
        ?? (typeof head.ETag === 'string' ? head.ETag.replace(/"/g, '') : null);
      const info = { key, size, sha256 };
      s3HeadCache.set(key, { checkedAt: Date.now(), info });
      return info;
    } catch (error) {
      const code = error?.name ?? error?.Code;
      const status = error?.$metadata?.httpStatusCode;
      if (code === 'NotFound' || code === 'NoSuchKey' || status === 404) {
        s3HeadCache.set(key, { checkedAt: Date.now(), info: null });
        return null;
      }
      throw error;
    }
  }

  async function buildPresignedUrl(seriesId, filename) {
    const key = objectKey(seriesId, filename);
    if (typeof presignUrl === 'function') {
      return presignUrl({ bucket: s3Bucket, key, expiresIn: presignExpiresInSeconds });
    }
    const command = new GetObjectCommand({
      Bucket: s3Bucket,
      Key: key,
      ResponseContentType: 'model/gltf-binary',
    });
    return getSignedUrl(s3Client, command, { expiresIn: presignExpiresInSeconds });
  }

  // Returns the authoritative manifest (filenames, sizes, digests, download paths,
  // and direct S3 presigned downloadUrl when backed by S3).
  router.get('/:seriesId/manifest', async (req, res) => {
    try {
      const series = resolveSeries(req.params.seriesId);
      if (!series) {
        return res.status(404).json({ status: 'error', code: 'not_found', error: 'Model series not found.' });
      }

      const files = await Promise.all(series.files.map(async (entry) => {
        const downloadPath = `/models/${encodeURIComponent(series.seriesId)}/files/${encodeURIComponent(entry.filename)}`;
        if (useS3) {
          const info = await inspectS3File(series.seriesId, entry.filename);
          const downloadUrl = info ? await buildPresignedUrl(series.seriesId, entry.filename) : null;
          return {
            ...entry,
            available: Boolean(info),
            sizeBytes: info?.size ?? 0,
            sha256: info?.sha256 ?? null,
            downloadPath,
            downloadUrl,
          };
        }
        const info = inspectLocalFile(entry.filename);
        return {
          ...entry,
          available: Boolean(info),
          sizeBytes: info?.size ?? 0,
          sha256: info?.sha256 ?? null,
          downloadPath,
        };
      }));

      const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
      return res.json({
        status: 'ok',
        data: {
          seriesId: series.seriesId,
          name: series.name,
          legacyIds: series.legacyIds,
          storage: useS3 ? 's3' : 'local',
          totalFiles: files.length,
          totalBytes,
          allAvailable: files.every((f) => f.available),
          files,
        },
      });
    } catch (error) {
      console.error('Model manifest error:', error.message);
      return res.status(500).json({ status: 'error', error: 'Failed to load model manifest.' });
    }
  });

  // Serves one verified GLB file: redirects (302) to S3 presigned URL on AWS,
  // or streams from local backend/models/ in local development.
  router.get('/:seriesId/files/:filename', async (req, res) => {
    try {
      const series = resolveSeries(req.params.seriesId);
      if (!series) {
        return res.status(404).json({ status: 'error', code: 'not_found', error: 'Model series not found.' });
      }
      let requestedFilename = String(req.params.filename ?? '');
      try {
        requestedFilename = decodeURIComponent(requestedFilename);
      } catch {
        // Keep raw param if malformed percent-encoding.
      }
      const entry = series.files.find((f) => f.filename === requestedFilename);
      if (!entry) {
        return res.status(404).json({ status: 'error', code: 'not_found', error: 'Model file not found in series.' });
      }

      if (useS3) {
        const info = await inspectS3File(series.seriesId, entry.filename);
        if (!info) {
          return res.status(404).json({ status: 'error', code: 'file_missing', error: 'Model file is missing in S3.' });
        }
        const signed = await buildPresignedUrl(series.seriesId, entry.filename);
        res.set('Cache-Control', 'no-store');
        return res.redirect(302, signed);
      }

      const info = inspectLocalFile(entry.filename);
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
    } catch (error) {
      console.error('Model file error:', error.message);
      if (!res.headersSent) {
        return res.status(500).json({ status: 'error', error: 'Failed to serve model file.' });
      }
    }
  });

  return router;
}
