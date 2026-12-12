import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  DEFAULT_REPO_URL,
  cloneGitLocal,
  commitAndPushGitLocal,
  discardGitLocalChanges,
  getGitLocalCommitPreview,
  getGitLocalStatus,
  getVvServerStatus,
  getVvServerVersions,
  loadGitLocalBible,
  resolveVvServerDbPath,
  revertGitLocalVerses,
  syncVvServer,
  updateGitLocalVerses
} from './gitService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, 'public');

// Ephemeral in-memory AES-256-GCM key to encrypt the GitHub PAT stored in the HttpOnly cookie
const COOKIE_NAME = 'vv_gh_pat';
const COOKIE_SECRET_KEY = crypto.randomBytes(32);

function encryptToken(plainToken) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', COOKIE_SECRET_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plainToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function decryptToken(encoded) {
  if (!encoded || typeof encoded !== 'string') return '';
  try {
    const raw = Buffer.from(encoded, 'base64url');
    if (raw.length < 29) return '';
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const data = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', COOKIE_SECRET_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    map[key] = decodeURIComponent(val);
  }
  return map;
}

function getTokenFromCookie(req) {
  const cookies = parseCookies(req);
  return decryptToken(cookies[COOKIE_NAME]);
}

function isHttpsRequest(req) {
  return Boolean(req.secure || String(req.get('x-forwarded-proto') || '').split(',')[0].trim() === 'https');
}

function setTokenCookie(req, res, token) {
  const encrypted = encryptToken(token);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(encrypted)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=28800'
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearTokenCookie(req, res) {
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0'
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

/**
 * CSRF guard for cookie-authenticated and mutating API routes.
 */
function requireSameOriginAndHeader(req, res, next) {
  if (req.get('x-requested-with') !== 'TamilBibleComparer') {
    return res.status(403).json({ error: 'Missing required X-Requested-With header.' });
  }
  const origin = req.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
      if (expectedHost && originHost !== expectedHost) {
        return res.status(403).json({ error: 'Cross-origin request rejected.' });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid Origin header.' });
    }
  }
  next();
}

function handleError(res, err) {
  if (err?.code === 'REPO_WIPED') {
    return res.status(409).json({
      code: 'REPO_WIPED',
      error: err.message,
      repoUrl: err.repoUrl || DEFAULT_REPO_URL
    });
  }
  if (err?.code === 'NOT_CLONED') {
    return res.status(404).json({
      code: 'NOT_CLONED',
      error: err.message,
      repoUrl: err.repoUrl || DEFAULT_REPO_URL
    });
  }
  if (err?.code === 'REMOTE_CONFLICT') {
    return res.status(409).json({
      code: 'REMOTE_CONFLICT',
      error: err.message,
      remoteSha: err.remoteSha,
      baseSha: err.baseSha
    });
  }
  if (err?.code === 'VVSERVER_WIPED' || err?.code === 'VVSERVER_NOT_CLONED') {
    return res.status(409).json({
      code: err.code,
      error: err.message
    });
  }
  const status = /Invalid|required|cannot|exceeds|No local|permitted|Access denied|must /i.test(err?.message || '')
    ? 400
    : 500;
  return res.status(status).json({ error: err?.message || 'Unexpected server error.' });
}

export function createComparerRouter() {
  const router = express.Router();

  router.use(express.json({ limit: '5mb' }));

  // ---------------------------------------------------------------------------
  // Auth Token Cookie Routes (HttpOnly; Secure; SameSite=Strict)
  // ---------------------------------------------------------------------------
  router.get('/api/auth/status', (req, res) => {
    const token = getTokenFromCookie(req);
    res.json({ hasToken: Boolean(token) });
  });

  router.post('/api/auth/token', requireSameOriginAndHeader, (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      return res.status(400).json({ error: 'GitHub Personal Access Token is required.' });
    }
    setTokenCookie(req, res, token);
    res.json({ ok: true, hasToken: true });
  });

  router.delete('/api/auth/token', requireSameOriginAndHeader, (req, res) => {
    clearTokenCookie(req, res);
    res.json({ ok: true, hasToken: false });
  });

  // ---------------------------------------------------------------------------
  // VerseViewServer Reference Clone Routes (.tmp-vvserver)
  // ---------------------------------------------------------------------------
  router.get('/api/vvserver/status', (req, res) => {
    res.json(getVvServerStatus());
  });

  router.get('/api/vvserver/versions', (req, res) => {
    try {
      res.json(getVvServerVersions());
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/api/vvserver/sync', requireSameOriginAndHeader, async (req, res) => {
    try {
      const reset = Boolean(req.body?.reset);
      const data = await syncVvServer({ reset });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/api/vvserver/db/:file', (req, res) => {
    try {
      const dbPath = resolveVvServerDbPath(req.params.file);
      const stat = fs.statSync(dbPath);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(dbPath).pipe(res);
    } catch (err) {
      handleError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Git Local Repository Routes (.tmp-repo)
  // ---------------------------------------------------------------------------
  router.get('/api/git-local/status', async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const status = await getGitLocalStatus(expected);
      res.json(status);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/api/git-local/clone', requireSameOriginAndHeader, async (req, res) => {
    try {
      const repoUrl = req.body?.repoUrl || DEFAULT_REPO_URL;
      const reset = Boolean(req.body?.reset);
      const status = await cloneGitLocal(repoUrl, { reset });
      res.json(status);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/api/git-local/bible', async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const bible = await loadGitLocalBible(expected);
      res.setHeader('Cache-Control', 'no-store');
      res.json(bible);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/api/git-local/verses', requireSameOriginAndHeader, async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
      const result = await updateGitLocalVerses(updates, expected);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/api/git-local/revert', requireSameOriginAndHeader, async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const refs = Array.isArray(req.body?.refs) ? req.body.refs : [];
      const result = await revertGitLocalVerses(refs, expected);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/api/git-local/discard', requireSameOriginAndHeader, async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const status = await discardGitLocalChanges(expected);
      res.json(status);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/api/git-local/diff', async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const skipRemote = req.query?.skipRemote === '1';
      const cookieToken = getTokenFromCookie(req);
      const preview = await getGitLocalCommitPreview(expected, cookieToken, skipRemote);
      res.setHeader('Cache-Control', 'no-store');
      res.json(preview);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/api/git-local/push', requireSameOriginAndHeader, async (req, res) => {
    try {
      const expected = req.get('x-git-session-expected') === '1';
      const bodyToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const cookieToken = getTokenFromCookie(req);
      const token = bodyToken || cookieToken;
      if (!token) {
        return res.status(401).json({ error: 'Please provide a GitHub Personal Access Token.' });
      }
      if (bodyToken && req.body?.rememberToken !== false) {
        setTokenCookie(req, res, bodyToken);
      }

      const result = await commitAndPushGitLocal(
        {
          repoUrl: req.body?.repoUrl,
          commitMessage: req.body?.commitMessage,
          token,
          authorName: req.body?.authorName,
          authorEmail: req.body?.authorEmail
        },
        expected
      );
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Static Frontend (tools/comparer/public/)
  // ---------------------------------------------------------------------------
  router.use('/comparer', express.static(PUBLIC_DIR));
  router.use('/', express.static(PUBLIC_DIR));

  router.get(['/', '/comparer', '/comparer/'], (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  return router;
}
