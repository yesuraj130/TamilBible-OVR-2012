#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = process.cwd();
const SRC_DIR = path.join(ROOT_DIR, 'src');

function parseArgs(argv) {
  const args = { input: '', seedSource: 'tamil_ovr.db' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) {
      args.input = argv[++i];
    } else if (argv[i] === '--seed-source' && argv[i + 1]) {
      args.seedSource = argv[++i];
    }
  }
  if (!args.input) {
    throw new Error('Usage: node scripts/extract-from-db.mjs --input <path-to-verseview.db>');
  }
  return args;
}

function parseBookNames(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map((s) => String(s).trim());
    } catch {
      // fall through
    }
  }
  return trimmed
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean);
}

function toFolderName(bookNum, tamilName) {
  const num = String(bookNum).padStart(2, '0');
  const slug = String(tamilName).trim().replace(/\s+/g, '-');
  return `${num}-${slug}`;
}

function main() {
  const { input, seedSource } = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(input);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input database not found: ${inputPath}`);
  }

  const db = new DatabaseSync(inputPath, { readOnly: true });
  try {
    const cfg = db.prepare('SELECT * FROM configuration LIMIT 1').get();
    const bookNames = parseBookNames(cfg?.booknames || '');
    if (bookNames.length !== 66) {
      throw new Error(`Expected 66 book names in configuration table, found ${bookNames.length}`);
    }

    const rows = db
      .prepare('SELECT bookNum, chNum, verseNum, word FROM words ORDER BY bookNum, chNum, verseNum')
      .all();

    if (rows.length === 0) {
      throw new Error('No verses found in words table.');
    }

    // Group verses by bookNum -> chNum -> lines[]
    const byBook = new Map();
    for (const row of rows) {
      const b = Number(row.bookNum);
      const c = Number(row.chNum);
      const v = Number(row.verseNum);
      const text = String(row.word ?? '');
      if (text.includes('\t') || text.includes('\n') || text.includes('\r')) {
        throw new Error(`Verse ${b}:${c}:${v} contains tab or newline characters.`);
      }
      if (!byBook.has(b)) byBook.set(b, new Map());
      const byChapter = byBook.get(b);
      if (!byChapter.has(c)) byChapter.set(c, []);
      byChapter.get(c).push(`${v}\t${text}`);
    }

    if (byBook.size !== 66) {
      throw new Error(`Expected 66 books in words table, found ${byBook.size}`);
    }

    fs.mkdirSync(SRC_DIR, { recursive: true });

    const booksMeta = [];
    let totalChapters = 0;
    let totalVerses = 0;

    for (let bookNum = 1; bookNum <= 66; bookNum++) {
      const name = bookNames[bookNum - 1];
      const folder = toFolderName(bookNum, name);
      const bookDir = path.join(SRC_DIR, folder);

      // Clean any existing chapter files in this book folder before writing
      fs.mkdirSync(bookDir, { recursive: true });
      for (const existing of fs.readdirSync(bookDir)) {
        if (existing.endsWith('.txt')) {
          fs.unlinkSync(path.join(bookDir, existing));
        }
      }

      const chapters = byBook.get(bookNum);
      if (!chapters || chapters.size === 0) {
        throw new Error(`Book ${bookNum} (${name}) has no chapters.`);
      }

      const chapterNums = Array.from(chapters.keys()).sort((a, b) => a - b);
      for (const chNum of chapterNums) {
        const lines = chapters.get(chNum);
        const chFile = `${String(chNum).padStart(3, '0')}.txt`;
        fs.writeFileSync(path.join(bookDir, chFile), `${lines.join('\n')}\n`, 'utf8');
        totalChapters++;
        totalVerses += lines.length;
      }

      booksMeta.push({
        bookNum,
        name,
        folder,
        chapters: chapterNums.length,
      });
    }

    const meta = {
      name: 'TamilBible-OVR-2012',
      outputFile: 'tamil_ovr_2012.db',
      title: 'Tamil (OVR 2012)',
      description: 'Tamil Bible O.V.R. (2012 BSI)',
      copyrights: 'Bible Society of India (BSI)',
      revision: 1,
      fonts: 'Baloo Thambi,Arial,Helvetica,sans-serif,Calibri',
      sizefactor: Number(cfg?.sizefactor) || 1,
      seedSource,
      books: booksMeta,
    };

    fs.writeFileSync(
      path.join(SRC_DIR, 'meta.json'),
      `${JSON.stringify(meta, null, 2)}\n`,
      'utf8'
    );

    console.log(
      `Extracted ${booksMeta.length} books, ${totalChapters} chapters, ${totalVerses} verses into src/.`
    );
  } finally {
    db.close();
  }
}

main();
