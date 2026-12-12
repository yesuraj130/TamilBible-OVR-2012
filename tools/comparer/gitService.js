import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_REPO_URL = 'https://github.com/yesuraj130/TamilBible-OVR-2012.git';
export const DEFAULT_VVSERVER_URL = 'https://github.com/yesuraj130/VerseViewServer.git';

export const TMP_REPO_DIR = path.resolve(__dirname, '.tmp-repo');
export const TMP_VVSERVER_DIR = path.resolve(__dirname, '.tmp-vvserver');

// In-memory state to detect Render container restarts / ephemeral disk wipes
const sessionState = {
  gitLocalInitialized: false,
  repoUrl: DEFAULT_REPO_URL,
  baseSha: null,
  branch: 'main',
  clonedAt: null,
  vvServerInitialized: false,
  vvServerClonedAt: null
};

// Serialize concurrent git mutations per workspace to avoid .git/index.lock races
let gitLocalLock = Promise.resolve();
let vvServerLock = Promise.resolve();

function withGitLocalLock(fn) {
  const next = gitLocalLock.then(fn, fn);
  gitLocalLock = next.catch(() => {});
  return next;
}

function withVvServerLock(fn) {
  const next = vvServerLock.then(fn, fn);
  vvServerLock = next.catch(() => {});
  return next;
}

/**
 * Strictly validate a GitHub HTTPS repository URL (prevents SSRF & git flag injection).
 */
export function validateGitHubRepoUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    throw new Error('Repository URL is required.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error('Invalid repository URL.');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Repository URL must be a valid HTTPS GitHub URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS GitHub URLs are permitted.');
  }
  if (parsed.hostname.toLowerCase() !== 'github.com') {
    throw new Error('Only github.com repositories are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Do not include credentials inside the repository URL.');
  }
  if (!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\/?$/.test(parsed.pathname)) {
    throw new Error('Repository URL must follow https://github.com/owner/repo format.');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const canonical = `https://github.com${cleanPath.endsWith('.git') ? cleanPath : `${cleanPath}.git`}`;
  return canonical;
}

function scrubSecret(text, secret) {
  let out = String(text || '');
  if (secret) {
    out = out.split(secret).join('[REDACTED]');
    out = out.split(encodeURIComponent(secret)).join('[REDACTED]');
  }
  // Also redact common GitHub PAT shapes defensively
  out = out.replace(/(gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,})/g, '[REDACTED]');
  return out;
}

/**
 * Safe git invocation via execFile (never invokes a shell).
 */
function runGit(args, options = {}) {
  const { cwd, env = {}, timeoutMs = 120000, secret = '' } = options;
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          ...env
        }
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = scrubSecret(stderr || stdout || err.message, secret).trim();
          const wrapped = new Error(msg || 'Git command failed');
          wrapped.code = err.code;
          return reject(wrapped);
        }
        resolve({
          stdout: scrubSecret(stdout, secret),
          stderr: scrubSecret(stderr, secret)
        });
      }
    );
  });
}

/**
 * Run a git command with an authenticated GitHub PAT via temporary GIT_ASKPASS helper.
 * The token is never written to .git/config or passed in CLI arguments.
 */
async function runGitWithToken(args, { cwd, token, timeoutMs = 120000 }) {
  if (!token || typeof token !== 'string' || !token.trim()) {
    throw new Error('GitHub Personal Access Token is required.');
  }
  const cleanToken = token.trim();
  const helperName = `git-askpass-${crypto.randomBytes(12).toString('hex')}.sh`;
  const helperPath = path.join(os.tmpdir(), helperName);
  const script = [
    '#!/bin/sh',
    'case "$1" in',
    '  *Username*) printf "%s\\n" "x-access-token" ;;',
    '  *) printf "%s\\n" "$VV_GIT_PAT" ;;',
    'esac',
    ''
  ].join('\n');

  fs.writeFileSync(helperPath, script, { mode: 0o700, encoding: 'utf8' });
  try {
    return await runGit(args, {
      cwd,
      timeoutMs,
      secret: cleanToken,
      env: {
        GIT_ASKPASS: helperPath,
        VV_GIT_PAT: cleanToken,
        GCM_INTERACTIVE: 'never'
      }
    });
  } finally {
    try {
      fs.unlinkSync(helperPath);
    } catch {
      // ignore cleanup error
    }
  }
}

function isRepoPresent(dir) {
  return fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'src', 'meta.json'));
}

function isVvServerPresent(dir) {
  return fs.existsSync(path.join(dir, '.git')) && fs.existsSync(path.join(dir, 'data', 'version.json'));
}

function assertInsideDir(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Access denied: resolved path escapes workspace boundary.');
  }
  return resolvedTarget;
}

/**
 * Inspect buffer for UTF-8 validity, BOM, and line endings (LF vs CRLF vs CR).
 */
export function inspectTextBuffer(buf) {
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const text = buf.toString('utf8');
  const hasReplacementChar = text.includes('\uFFFD');
  const crlfMatches = text.match(/\r\n/g);
  const crlfCount = crlfMatches ? crlfMatches.length : 0;
  const loneCrCount = (text.replace(/\r\n/g, '').match(/\r/g) || []).length;
  const lfOnlyCount = (text.replace(/\r\n/g, '').match(/\n/g) || []).length;

  let lineEnding = 'LF';
  if (crlfCount > 0 && lfOnlyCount > 0) lineEnding = 'MIXED';
  else if (crlfCount > 0) lineEnding = 'CRLF';
  else if (loneCrCount > 0) lineEnding = 'CR';

  return {
    utf8Valid: !hasReplacementChar,
    hasBom,
    lineEnding,
    crlfCount,
    lfOnlyCount,
    loneCrCount
  };
}

function stripBom(str) {
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

function readChapterLines(filePath) {
  const buf = fs.readFileSync(filePath);
  const info = inspectTextBuffer(buf);
  const text = stripBom(buf.toString('utf8'));
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.endsWith('\n')
    ? normalized.slice(0, -1).split('\n')
    : normalized.split('\n');
  return { lines, info };
}

function readRepoMeta() {
  const metaPath = assertInsideDir(TMP_REPO_DIR, path.join(TMP_REPO_DIR, 'src', 'meta.json'));
  const raw = fs.readFileSync(metaPath, 'utf8');
  const meta = JSON.parse(stripBom(raw));
  if (!Array.isArray(meta.books) || meta.books.length !== 66) {
    throw new Error('Invalid src/meta.json: expected 66 books.');
  }
  return meta;
}

function resolveChapterPath(meta, bookNum, chNum) {
  const bNum = Number(bookNum);
  const cNum = Number(chNum);
  if (!Number.isInteger(bNum) || bNum < 1 || bNum > 66) {
    throw new Error(`Invalid book number: ${bookNum}`);
  }
  if (!Number.isInteger(cNum) || cNum < 1 || cNum > 200) {
    throw new Error(`Invalid chapter number: ${chNum}`);
  }
  const book = meta.books[bNum - 1];
  if (!book || book.bookNum !== bNum) {
    throw new Error(`Book ${bNum} not found in src/meta.json`);
  }
  if (cNum > book.chapters) {
    throw new Error(`Chapter ${cNum} exceeds ${book.name} chapter count (${book.chapters})`);
  }
  const srcDir = assertInsideDir(TMP_REPO_DIR, path.join(TMP_REPO_DIR, 'src'));
  const fileName = `${String(cNum).padStart(3, '0')}.txt`;
  const filePath = assertInsideDir(srcDir, path.join(srcDir, book.folder, fileName));
  return { filePath, book, relPath: `src/${book.folder}/${fileName}` };
}

function ensureGitLocalAvailable(clientExpected = false) {
  if (!isRepoPresent(TMP_REPO_DIR)) {
    if (sessionState.gitLocalInitialized || clientExpected) {
      const err = new Error('Session reset due to server restart — re-cloning repository...');
      err.code = 'REPO_WIPED';
      err.repoUrl = sessionState.repoUrl || DEFAULT_REPO_URL;
      throw err;
    }
    const err = new Error('Git Local repository is not cloned yet.');
    err.code = 'NOT_CLONED';
    err.repoUrl = sessionState.repoUrl || DEFAULT_REPO_URL;
    throw err;
  }
}

async function getHeadSha(dir) {
  const { stdout } = await runGit(['rev-parse', 'HEAD'], { cwd: dir });
  return stdout.trim();
}

async function getRemoteHeadSha(repoUrl, branch = 'main', token = '') {
  const args = ['ls-remote', repoUrl, `refs/heads/${branch}`];
  const res = token
    ? await runGitWithToken(args, { token, timeoutMs: 30000 })
    : await runGit(args, { timeoutMs: 30000 });
  const firstLine = res.stdout.trim().split('\n')[0] || '';
  const sha = firstLine.split(/\s+/)[0] || '';
  return sha || null;
}

async function getDirtyFiles(dir) {
  const { stdout } = await runGit(['status', '--porcelain', '-uall', '--', 'src'], { cwd: dir });
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const status = line.slice(0, 2).trim();
      let relPath = line.slice(3).trim();
      if (relPath.startsWith('"') && relPath.endsWith('"')) {
        // Git octal-escapes non-ASCII paths unless core.quotePath=false; decode via Buffer
        relPath = decodeGitQuotedPath(relPath.slice(1, -1));
      }
      return { status, relPath };
    });
}

function decodeGitQuotedPath(quoted) {
  const bytes = [];
  for (let i = 0; i < quoted.length; i++) {
    if (quoted[i] === '\\' && i + 1 < quoted.length) {
      const next = quoted[i + 1];
      if (/[0-7]/.test(next) && i + 3 < quoted.length) {
        const oct = quoted.slice(i + 1, i + 4);
        if (/^[0-7]{3}$/.test(oct)) {
          bytes.push(parseInt(oct, 8));
          i += 3;
          continue;
        }
      }
      const escMap = { n: 10, r: 13, t: 9, '\\': 92, '"': 34 };
      if (escMap[next] !== undefined) {
        bytes.push(escMap[next]);
        i += 1;
        continue;
      }
    }
    const chBuf = Buffer.from(quoted[i], 'utf8');
    for (const b of chBuf) bytes.push(b);
  }
  return Buffer.from(bytes).toString('utf8');
}

// =============================================================================
// Git Local Operations (tools/comparer/.tmp-repo)
// =============================================================================

export async function getGitLocalStatus(clientExpected = false) {
  const present = isRepoPresent(TMP_REPO_DIR);
  if (!present) {
    const wiped = sessionState.gitLocalInitialized || clientExpected;
    return {
      cloned: false,
      wiped,
      message: wiped ? 'Session reset due to server restart — re-cloning repository...' : '',
      repoUrl: sessionState.repoUrl || DEFAULT_REPO_URL,
      baseSha: null,
      dirtyCount: 0
    };
  }

  let baseSha = sessionState.baseSha;
  if (!baseSha) {
    baseSha = await getHeadSha(TMP_REPO_DIR);
    sessionState.baseSha = baseSha;
  }
  // Ensure unquoted UTF-8 paths in git status/diff
  await runGit(['config', 'core.quotePath', 'false'], { cwd: TMP_REPO_DIR }).catch(() => {});

  const dirtyFiles = await getDirtyFiles(TMP_REPO_DIR);
  return {
    cloned: true,
    wiped: false,
    repoUrl: sessionState.repoUrl || DEFAULT_REPO_URL,
    branch: sessionState.branch,
    baseSha,
    shortSha: baseSha.slice(0, 7),
    clonedAt: sessionState.clonedAt,
    dirtyCount: dirtyFiles.length,
    dirtyFiles: dirtyFiles.map((f) => f.relPath)
  };
}

export async function cloneGitLocal(rawRepoUrl, { reset = false } = {}) {
  const repoUrl = validateGitHubRepoUrl(rawRepoUrl || sessionState.repoUrl || DEFAULT_REPO_URL);
  return withGitLocalLock(async () => {
    const exists = isRepoPresent(TMP_REPO_DIR);
    if (exists && !reset && sessionState.repoUrl === repoUrl) {
      sessionState.gitLocalInitialized = true;
      return getGitLocalStatus(false);
    }

    fs.rmSync(TMP_REPO_DIR, { recursive: true, force: true });
    await runGit(['clone', '--depth', '1', '--branch', 'main', '--single-branch', repoUrl, TMP_REPO_DIR]);
    await runGit(['config', 'core.quotePath', 'false'], { cwd: TMP_REPO_DIR });
    // Enforce clean LF handling
    await runGit(['config', 'core.autocrlf', 'false'], { cwd: TMP_REPO_DIR });

    const sha = await getHeadSha(TMP_REPO_DIR);
    sessionState.gitLocalInitialized = true;
    sessionState.repoUrl = repoUrl;
    sessionState.baseSha = sha;
    sessionState.branch = 'main';
    sessionState.clonedAt = new Date().toISOString();

    return getGitLocalStatus(false);
  });
}

export async function loadGitLocalBible(clientExpected = false) {
  ensureGitLocalAvailable(clientExpected);
  const meta = readRepoMeta();
  const verses = [];
  const bookNames = meta.books.map((b) => b.name);
  let totalBytes = 0;

  for (const book of meta.books) {
    const srcDir = assertInsideDir(TMP_REPO_DIR, path.join(TMP_REPO_DIR, 'src'));
    const bookDir = assertInsideDir(srcDir, path.join(srcDir, book.folder));
    for (let ch = 1; ch <= book.chapters; ch++) {
      const chPath = assertInsideDir(bookDir, path.join(bookDir, `${String(ch).padStart(3, '0')}.txt`));
      const stat = fs.statSync(chPath);
      totalBytes += stat.size;
      const { lines } = readChapterLines(chPath);
      for (let v = 0; v < lines.length; v++) {
        verses.push([book.bookNum, ch, v + 1, lines[v]]);
      }
    }
  }

  const status = await getGitLocalStatus(false);
  return {
    name: `${meta.title || 'Tamil (OVR 2012)'} [Git Local]`,
    title: meta.title || 'Tamil (OVR 2012)',
    copyright: meta.copyrights || '',
    repoUrl: status.repoUrl,
    baseSha: status.baseSha,
    shortSha: status.shortSha,
    dirtyCount: status.dirtyCount,
    dirtyFiles: status.dirtyFiles,
    size: totalBytes,
    bookNames,
    verses
  };
}

/**
 * Update one or multiple verses in tools/comparer/.tmp-repo/src/
 * Strictly validates single-line UTF-8 content and preserves LF line endings & exact verse count.
 */
export async function updateGitLocalVerses(updates, clientExpected = false) {
  if (!Array.isArray(updates) || updates.length === 0) {
    throw new Error('No verse updates provided.');
  }
  if (updates.length > 5000) {
    throw new Error('Batch too large (max 5000 verses per request).');
  }

  return withGitLocalLock(async () => {
    ensureGitLocalAvailable(clientExpected);
    const meta = readRepoMeta();

    // Group updates by chapter file so each chapter is read & written atomically once
    const byChapter = new Map();
    for (const u of updates) {
      const bookNum = Number(u.bookNum);
      const chNum = Number(u.chNum);
      const verseNum = Number(u.verseNum);
      if (!Number.isInteger(verseNum) || verseNum < 1) {
        throw new Error(`Invalid verse number: ${u.verseNum}`);
      }
      if (typeof u.text !== 'string') {
        throw new Error(`Verse ${bookNum}:${chNum}:${verseNum} text must be a string.`);
      }
      if (u.text.includes('\n') || u.text.includes('\r')) {
        throw new Error(`Verse ${bookNum}:${chNum}:${verseNum} cannot contain line breaks (each line is one verse).`);
      }
      const cleaned = u.text.trim();
      if (!cleaned) {
        throw new Error(`Verse ${bookNum}:${chNum}:${verseNum} cannot be empty.`);
      }
      if (cleaned.includes('\uFFFD')) {
        throw new Error(`Verse ${bookNum}:${chNum}:${verseNum} contains invalid UTF-8 replacement characters.`);
      }

      const resolved = resolveChapterPath(meta, bookNum, chNum);
      const key = `${bookNum}:${chNum}`;
      if (!byChapter.has(key)) {
        byChapter.set(key, { ...resolved, items: [] });
      }
      byChapter.get(key).items.push({ bookNum, chNum, verseNum, text: cleaned });
    }

    const updatedRefs = [];
    for (const entry of byChapter.values()) {
      const { lines } = readChapterLines(entry.filePath);
      const originalCount = lines.length;
      const nextLines = lines.slice();

      for (const item of entry.items) {
        if (item.verseNum > originalCount) {
          throw new Error(
            `${entry.relPath}: verse ${item.verseNum} exceeds chapter verse count (${originalCount}).`
          );
        }
        nextLines[item.verseNum - 1] = item.text;
        updatedRefs.push({
          key: `${item.bookNum}:${item.chNum}:${item.verseNum}`,
          bookNum: item.bookNum,
          chNum: item.chNum,
          verseNum: item.verseNum,
          text: item.text
        });
      }

      // Strict UTF-8 (no BOM) + LF (\n) + single trailing newline
      const outContent = nextLines.join('\n') + '\n';
      const outBuf = Buffer.from(outContent, 'utf8');
      const check = inspectTextBuffer(outBuf);
      if (!check.utf8Valid || check.hasBom || check.lineEnding !== 'LF') {
        throw new Error(`Encoding check failed before writing ${entry.relPath}`);
      }
      fs.writeFileSync(entry.filePath, outBuf);
    }

    const status = await getGitLocalStatus(false);
    return {
      updatedCount: updatedRefs.length,
      updatedRefs,
      status
    };
  });
}

/**
 * Revert one or more specific verses back to HEAD in .tmp-repo without discarding other edits.
 */
export async function revertGitLocalVerses(refs, clientExpected = false) {
  ensureGitLocalAvailable(clientExpected);
  if (!Array.isArray(refs) || refs.length === 0) {
    throw new Error('No verse references provided to revert.');
  }
  if (refs.length > 500) {
    throw new Error('Revert batch exceeds limit of 500 verses.');
  }

  return withGitLocalLock(async () => {
    ensureGitLocalAvailable(clientExpected);
    const meta = readRepoMeta();
    const bookMap = new Map();
    for (const b of meta.books) {
      bookMap.set(Number(b.bookNum), b);
    }

    const byChapter = new Map();
    for (const r of refs) {
      const bookNum = Number(r?.bookNum);
      const chNum = Number(r?.chNum);
      const verseNum = Number(r?.verseNum);
      if (!Number.isInteger(bookNum) || !bookMap.has(bookNum)) {
        throw new Error(`Invalid bookNum: ${r?.bookNum}`);
      }
      if (!Number.isInteger(chNum) || chNum < 1 || chNum > 200) {
        throw new Error(`Invalid chNum: ${r?.chNum}`);
      }
      if (!Number.isInteger(verseNum) || verseNum < 1 || verseNum > 250) {
        throw new Error(`Invalid verseNum: ${r?.verseNum}`);
      }
      const chKey = `${bookNum}:${chNum}`;
      if (!byChapter.has(chKey)) {
        byChapter.set(chKey, { bookMeta: bookMap.get(bookNum), chNum, verseNums: new Set() });
      }
      byChapter.get(chKey).verseNums.add(verseNum);
    }

    const revertedRefs = [];
    for (const { bookMeta, chNum, verseNums } of byChapter.values()) {
      const relPath = `src/${bookMeta.folder}/${String(chNum).padStart(3, '0')}.txt`;
      const absPath = assertInsideDir(TMP_REPO_DIR, path.join(TMP_REPO_DIR, relPath));
      if (!fs.existsSync(absPath)) {
        throw new Error(`Chapter file not found: ${relPath}`);
      }

      const { stdout } = await runGit(['show', `HEAD:${relPath}`], { cwd: TMP_REPO_DIR });
      const normHead = stripBom(stdout).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const headLines = normHead.endsWith('\n') ? normHead.slice(0, -1).split('\n') : normHead.split('\n');

      const { lines } = readChapterLines(absPath);
      for (const verseNum of verseNums) {
        const idx = verseNum - 1;
        if (idx < 0 || idx >= lines.length || idx >= headLines.length) {
          throw new Error(`Verse ${bookMeta.bookNum}:${chNum}:${verseNum} is out of range.`);
        }
        lines[idx] = headLines[idx];
        revertedRefs.push({
          key: `${bookMeta.bookNum}:${chNum}:${verseNum}`,
          bookNum: bookMeta.bookNum,
          chNum,
          verseNum,
          text: headLines[idx]
        });
      }
      writeChapterLines(absPath, lines);
    }

    const status = await getGitLocalStatus(false);
    return {
      revertedCount: revertedRefs.length,
      revertedRefs,
      status
    };
  });
}

export async function discardGitLocalChanges(clientExpected = false) {
  return withGitLocalLock(async () => {
    ensureGitLocalAvailable(clientExpected);
    await runGit(['checkout', '--', '.'], { cwd: TMP_REPO_DIR });
    await runGit(['clean', '-fd'], { cwd: TMP_REPO_DIR });
    return getGitLocalStatus(false);
  });
}

/**
 * Inspect modified chapter files in .tmp-repo, produce verse-by-verse diffs,
 * examine UTF-8 + LF/CRLF line endings, and check if remote origin/main moved ahead.
 */
export async function getGitLocalCommitPreview(clientExpected = false, token = '', skipRemote = false) {
  ensureGitLocalAvailable(clientExpected);
  const meta = readRepoMeta();
  const status = await getGitLocalStatus(false);
  const dirtyFiles = await getDirtyFiles(TMP_REPO_DIR);

  const folderToBook = new Map();
  for (const b of meta.books) {
    folderToBook.set(b.folder, b);
  }

  const fileDiffs = [];
  let totalChangedVerses = 0;
  let allUtf8Valid = true;
  let allLfOnly = true;
  let anyBom = false;

  for (const item of dirtyFiles) {
    const absPath = assertInsideDir(TMP_REPO_DIR, path.join(TMP_REPO_DIR, item.relPath));
    const buf = fs.readFileSync(absPath);
    const enc = inspectTextBuffer(buf);
    if (!enc.utf8Valid) allUtf8Valid = false;
    if (enc.lineEnding !== 'LF') allLfOnly = false;
    if (enc.hasBom) anyBom = true;

    let headLines = [];
    try {
      const { stdout } = await runGit(['show', `HEAD:${item.relPath}`], { cwd: TMP_REPO_DIR });
      const normHead = stripBom(stdout).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      headLines = normHead.endsWith('\n') ? normHead.slice(0, -1).split('\n') : normHead.split('\n');
    } catch {
      headLines = [];
    }

    const { lines: curLines } = readChapterLines(absPath);

    // Parse book & chapter from src/<folder>/<CCC>.txt
    const parts = item.relPath.split('/');
    const bookMeta = parts.length === 3 ? folderToBook.get(parts[1]) : null;
    const chNum = parts.length === 3 ? parseInt(parts[2].replace(/\.txt$/i, ''), 10) : null;

    const verseChanges = [];
    const maxLen = Math.max(headLines.length, curLines.length);
    for (let i = 0; i < maxLen; i++) {
      const before = headLines[i] ?? '';
      const after = curLines[i] ?? '';
      if (before !== after) {
        verseChanges.push({
          verseNum: i + 1,
          key: bookMeta && chNum ? `${bookMeta.bookNum}:${chNum}:${i + 1}` : null,
          before,
          after
        });
      }
    }

    totalChangedVerses += verseChanges.length;
    fileDiffs.push({
      relPath: item.relPath,
      bookNum: bookMeta ? bookMeta.bookNum : null,
      bookName: bookMeta ? bookMeta.name : item.relPath,
      chNum,
      lineCountBefore: headLines.length,
      lineCountAfter: curLines.length,
      encoding: enc,
      verseChanges
    });
  }

  // Check remote origin/main to prevent overwriting newer remote commits
  let remoteCheck = {
    checked: false,
    remoteSha: null,
    upToDate: true,
    error: null
  };
  if (!skipRemote) {
    try {
      const remoteSha = await getRemoteHeadSha(status.repoUrl, status.branch || 'main', token);
      remoteCheck = {
        checked: true,
        remoteSha,
        shortRemoteSha: remoteSha ? remoteSha.slice(0, 7) : null,
        upToDate: Boolean(remoteSha && remoteSha === status.baseSha),
        error: null
      };
    } catch (err) {
      remoteCheck = {
        checked: false,
        remoteSha: null,
        upToDate: false,
        error: err.message
      };
    }
  }

  return {
    repoUrl: status.repoUrl,
    branch: status.branch || 'main',
    baseSha: status.baseSha,
    shortBaseSha: status.shortSha,
    totalFiles: fileDiffs.length,
    totalChangedVerses,
    encodingSummary: {
      allUtf8Valid,
      allLfOnly,
      anyBom
    },
    remoteCheck,
    fileDiffs
  };
}

export async function commitAndPushGitLocal({ repoUrl, commitMessage, token, authorName, authorEmail }, clientExpected = false) {
  const cleanMessage = typeof commitMessage === 'string' ? commitMessage.trim() : '';
  if (!cleanMessage) {
    throw new Error('Commit message is required.');
  }
  if (cleanMessage.length > 500) {
    throw new Error('Commit message must be under 500 characters.');
  }
  const targetUrl = validateGitHubRepoUrl(repoUrl || sessionState.repoUrl || DEFAULT_REPO_URL);

  return withGitLocalLock(async () => {
    ensureGitLocalAvailable(clientExpected);

    const preview = await getGitLocalCommitPreview(false, token);
    if (preview.totalFiles === 0) {
      throw new Error('No local changes to commit.');
    }
    if (!preview.encodingSummary.allUtf8Valid) {
      throw new Error('Commit aborted: invalid UTF-8 detected in one or more changed files.');
    }
    if (!preview.encodingSummary.allLfOnly || preview.encodingSummary.anyBom) {
      throw new Error('Commit aborted: non-LF line endings or UTF-8 BOM detected.');
    }
    for (const f of preview.fileDiffs) {
      if (f.lineCountBefore > 0 && f.lineCountBefore !== f.lineCountAfter) {
        throw new Error(
          `Commit aborted: line count changed in ${f.relPath} (${f.lineCountBefore} -> ${f.lineCountAfter}).`
        );
      }
    }

    // Strict check against remote origin/main so we NEVER overwrite newer commits
    const remoteSha = await getRemoteHeadSha(targetUrl, 'main', token);
    if (!remoteSha) {
      throw new Error('Could not verify remote origin/main HEAD commit.');
    }
    if (remoteSha !== sessionState.baseSha) {
      const err = new Error(
        `Remote main has moved ahead (${remoteSha.slice(0, 7)} vs your base ${String(sessionState.baseSha || '').slice(0, 7)}). Push blocked to avoid overwriting remote commits.`
      );
      err.code = 'REMOTE_CONFLICT';
      err.remoteSha = remoteSha;
      err.baseSha = sessionState.baseSha;
      throw err;
    }

    // Configure commit author
    const safeName = (typeof authorName === 'string' && authorName.trim()) ? authorName.trim().slice(0, 80) : 'TamilBible Comparer';
    const safeEmail = (typeof authorEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail.trim()))
      ? authorEmail.trim()
      : 'comparer@users.noreply.github.com';

    await runGit(['config', 'user.name', safeName], { cwd: TMP_REPO_DIR });
    await runGit(['config', 'user.email', safeEmail], { cwd: TMP_REPO_DIR });
    await runGit(['remote', 'set-url', 'origin', targetUrl], { cwd: TMP_REPO_DIR });

    // Stage only src/ changes
    await runGit(['add', '--', 'src'], { cwd: TMP_REPO_DIR });

    // Commit locally
    await runGit(['commit', '-m', cleanMessage], { cwd: TMP_REPO_DIR });

    // Push to remote main using temporary GIT_ASKPASS helper (never force-push!)
    try {
      await runGitWithToken(['push', 'origin', 'HEAD:main'], {
        cwd: TMP_REPO_DIR,
        token
      });
    } catch (pushErr) {
      // Roll back the local commit (keeping working tree edits intact!) so user can retry safely
      await runGit(['reset', '--soft', 'HEAD~1'], { cwd: TMP_REPO_DIR }).catch(() => {});
      await runGit(['reset', 'HEAD', '--', 'src'], { cwd: TMP_REPO_DIR }).catch(() => {});
      throw pushErr;
    }

    const newSha = await getHeadSha(TMP_REPO_DIR);
    sessionState.repoUrl = targetUrl;
    sessionState.baseSha = newSha;

    return {
      ok: true,
      commitSha: newSha,
      shortSha: newSha.slice(0, 7),
      repoUrl: targetUrl,
      pushedFiles: preview.totalFiles,
      pushedVerses: preview.totalChangedVerses
    };
  });
}

// =============================================================================
// VerseViewServer Reference Clone Operations (tools/comparer/.tmp-vvserver)
// =============================================================================

export function getVvServerStatus() {
  const present = isVvServerPresent(TMP_VVSERVER_DIR);
  return {
    cloned: present,
    wiped: !present && sessionState.vvServerInitialized,
    repoUrl: DEFAULT_VVSERVER_URL,
    clonedAt: sessionState.vvServerClonedAt
  };
}

export async function syncVvServer({ reset = false } = {}) {
  return withVvServerLock(async () => {
    const present = isVvServerPresent(TMP_VVSERVER_DIR);
    if (present && !reset) {
      sessionState.vvServerInitialized = true;
      return getVvServerVersions();
    }

    fs.rmSync(TMP_VVSERVER_DIR, { recursive: true, force: true });
    await runGit([
      'clone',
      '--depth',
      '1',
      '--branch',
      'main',
      '--single-branch',
      DEFAULT_VVSERVER_URL,
      TMP_VVSERVER_DIR
    ]);
    sessionState.vvServerInitialized = true;
    sessionState.vvServerClonedAt = new Date().toISOString();
    return getVvServerVersions();
  });
}

export function getVvServerVersions() {
  if (!isVvServerPresent(TMP_VVSERVER_DIR)) {
    return {
      cloned: false,
      wiped: sessionState.vvServerInitialized,
      versions: []
    };
  }
  const dataDir = assertInsideDir(TMP_VVSERVER_DIR, path.join(TMP_VVSERVER_DIR, 'data'));
  const verFile = assertInsideDir(dataDir, path.join(dataDir, 'version.json'));
  const parsed = JSON.parse(fs.readFileSync(verFile, 'utf8'));
  const rawList = Array.isArray(parsed.version) ? parsed.version : [];

  const versions = rawList.map((v) => {
    const file = String(v.file || '');
    const safeName = /^[A-Za-z0-9_.-]+\.db$/.test(file) ? file : '';
    const fullPath = safeName ? path.join(dataDir, safeName) : '';
    const available = Boolean(safeName && fs.existsSync(fullPath));
    const size = available ? fs.statSync(fullPath).size : 0;
    return {
      id: safeName.replace(/\.db$/i, ''),
      name: v.name || safeName,
      file: safeName,
      copyright: v.copyright || '',
      selectedfont: v.selectedfont || '',
      booknames: Array.isArray(v.booknames) ? v.booknames : [],
      available,
      size
    };
  });

  return {
    cloned: true,
    wiped: false,
    clonedAt: sessionState.vvServerClonedAt,
    versions
  };
}

export function resolveVvServerDbPath(fileName) {
  if (!isVvServerPresent(TMP_VVSERVER_DIR)) {
    const err = new Error(
      sessionState.vvServerInitialized
        ? 'VerseViewServer cache was cleared after restart — please re-sync.'
        : 'VerseViewServer reference repo is not cloned yet.'
    );
    err.code = sessionState.vvServerInitialized ? 'VVSERVER_WIPED' : 'VVSERVER_NOT_CLONED';
    throw err;
  }
  if (typeof fileName !== 'string' || !/^[A-Za-z0-9_.-]+\.db$/.test(fileName)) {
    throw new Error('Invalid database file name.');
  }
  const dataDir = assertInsideDir(TMP_VVSERVER_DIR, path.join(TMP_VVSERVER_DIR, 'data'));
  const dbPath = assertInsideDir(dataDir, path.join(dataDir, fileName));
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file not found: ${fileName}`);
  }
  return dbPath;
}
