#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = process.cwd();
const SRC_DIR = path.join(ROOT_DIR, 'src');
const META_PATH = path.join(SRC_DIR, 'meta.json');

function parseArgs(argv) {
  const args = {
    output: '',
    validateOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--output' && argv[i + 1]) {
      args.output = argv[++i];
    } else if (argv[i] === '--validate-only') {
      args.validateOnly = true;
    }
  }
  return args;
}

function loadAndValidateSource() {
  if (!fs.existsSync(META_PATH)) {
    throw new Error(`Missing metadata file: ${META_PATH}`);
  }

  const meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
  if (!Array.isArray(meta.books) || meta.books.length !== 66) {
    throw new Error(`src/meta.json must contain exactly 66 books (found ${meta.books?.length ?? 0}).`);
  }

  const verses = [];
  const errors = [];
  let totalChapters = 0;

  for (let i = 0; i < meta.books.length; i++) {
    const book = meta.books[i];
    const expectedBookNum = i + 1;
    if (book.bookNum !== expectedBookNum) {
      errors.push(`Book index ${i} has bookNum=${book.bookNum}, expected ${expectedBookNum}.`);
      continue;
    }

    const bookDir = path.join(SRC_DIR, book.folder);
    if (!fs.existsSync(bookDir) || !fs.statSync(bookDir).isDirectory()) {
      errors.push(`Missing book folder: src/${book.folder}`);
      continue;
    }

    const chapterFiles = fs
      .readdirSync(bookDir)
      .filter((f) => f.endsWith('.txt'))
      .sort((a, b) => a.localeCompare(b, 'en'));

    if (chapterFiles.length === 0) {
      errors.push(`No chapter .txt files found in src/${book.folder}`);
      continue;
    }

    const seenChapters = new Set();
    for (const fileName of chapterFiles) {
      const match = /^(\d+)\.txt$/.exec(fileName);
      if (!match) {
        errors.push(`Invalid chapter filename: src/${book.folder}/${fileName}`);
        continue;
      }

      const chNum = Number.parseInt(match[1], 10);
      if (!Number.isInteger(chNum) || chNum <= 0) {
        errors.push(`Invalid chapter number in src/${book.folder}/${fileName}`);
        continue;
      }
      if (seenChapters.has(chNum)) {
        errors.push(`Duplicate chapter ${chNum} in src/${book.folder}`);
        continue;
      }
      seenChapters.add(chNum);
      totalChapters++;

      const filePath = path.join(bookDir, fileName);
      const raw = fs.readFileSync(filePath, 'utf8');
      const lines = raw.replace(/\r\n/g, '\n').split('\n');

      // Remove single trailing empty line if present
      if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
      }

      if (lines.length === 0) {
        errors.push(`Empty chapter file: src/${book.folder}/${fileName}`);
        continue;
      }

      const seenVerses = new Set();
      let prevVerseNum = 0;

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const line = lines[lineIdx];
        const tabIdx = line.indexOf('\t');
        if (tabIdx === -1) {
          errors.push(
            `Missing tab separator at src/${book.folder}/${fileName}:${lineIdx + 1}`
          );
          continue;
        }

        const verseNumStr = line.slice(0, tabIdx);
        const text = line.slice(tabIdx + 1);

        if (!/^\d+$/.test(verseNumStr)) {
          errors.push(
            `Invalid verse number "${verseNumStr}" at src/${book.folder}/${fileName}:${lineIdx + 1}`
          );
          continue;
        }

        const verseNum = Number.parseInt(verseNumStr, 10);
        if (verseNum <= 0) {
          errors.push(
            `Verse number must be positive at src/${book.folder}/${fileName}:${lineIdx + 1}`
          );
          continue;
        }
        if (seenVerses.has(verseNum)) {
          errors.push(
            `Duplicate verse ${verseNum} at src/${book.folder}/${fileName}:${lineIdx + 1}`
          );
          continue;
        }
        if (verseNum <= prevVerseNum) {
          errors.push(
            `Out-of-order verse ${verseNum} (after ${prevVerseNum}) at src/${book.folder}/${fileName}:${lineIdx + 1}`
          );
          continue;
        }
        if (text.trim().length === 0) {
          errors.push(
            `Empty verse text for verse ${verseNum} at src/${book.folder}/${fileName}:${lineIdx + 1}`
          );
          continue;
        }

        seenVerses.add(verseNum);
        prevVerseNum = verseNum;
        verses.push({
          bookNum: expectedBookNum,
          chNum,
          verseNum,
          word: text,
        });
      }
    }
  }

  if (errors.length > 0) {
    const preview = errors.slice(0, 25).join('\n  - ');
    const more = errors.length > 25 ? `\n  ...and ${errors.length - 25} more error(s)` : '';
    throw new Error(`Validation failed with ${errors.length} error(s):\n  - ${preview}${more}`);
  }

  return { meta, verses, totalChapters };
}

function buildDatabase(meta, verses, outputPath) {
  const outDir = path.dirname(outputPath);
  fs.mkdirSync(outDir, { recursive: true });
  if (fs.existsSync(outputPath)) {
    fs.unlinkSync(outputPath);
  }

  const db = new DatabaseSync(outputPath);
  try {
    db.exec(`
      CREATE TABLE words (wordId INTEGER PRIMARY KEY AUTOINCREMENT, word TEXT, bookNum INTEGER, chNum INTEGER, verseNum INTEGER );
      CREATE TABLE "configuration" (
        "revision" INTEGER,
        "fonts" TEXT,
        "booknames" TEXT,
        "title" TEXT,
        "description" TEXT,
        "copyrights" TEXT,
        "sizefactor" INTEGER
      );
      CREATE INDEX idx_words_bcv ON words (bookNum, chNum, verseNum);
    `);

    const formattedBookNames = meta.books
      .map((b) => `'${String(b.name).replace(/'/g, "''")}'`)
      .join(',');

    db.prepare(
      `INSERT INTO "configuration" ("revision", "fonts", "booknames", "title", "description", "copyrights", "sizefactor")
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      Number(meta.revision) || 1,
      String(meta.fonts || 'Baloo Thambi,Arial,Helvetica,sans-serif,Calibri'),
      formattedBookNames,
      String(meta.title || 'Tamil (OVR 2012)'),
      String(meta.description || 'Tamil Bible O.V.R. (2012 BSI)'),
      String(meta.copyrights || 'Bible Society of India (BSI)'),
      Number(meta.sizefactor) || 1
    );

    const insertVerse = db.prepare(
      'INSERT INTO words (word, bookNum, chNum, verseNum) VALUES (?, ?, ?, ?)'
    );

    db.exec('BEGIN TRANSACTION');
    try {
      for (const v of verses) {
        insertVerse.run(v.word, v.bookNum, v.chNum, v.verseNum);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    db.exec('ANALYZE; VACUUM;');
  } finally {
    db.close();
  }
}

function main() {
  const startedAt = Date.now();
  const { output, validateOnly } = parseArgs(process.argv.slice(2));
  const { meta, verses, totalChapters } = loadAndValidateSource();

  if (validateOnly) {
    console.log(
      `Validation passed: ${meta.books.length} books, ${totalChapters} chapters, ${verses.length} verses (${Date.now() - startedAt}ms).`
    );
    return;
  }

  const fileName = meta.outputFile || 'tamil_ovr_2012.db';
  const outputPath = path.resolve(output || path.join(ROOT_DIR, 'build', fileName));
  buildDatabase(meta, verses, outputPath);

  const fileBuf = fs.readFileSync(outputPath);
  const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
  const shaPath = `${outputPath}.sha256`;
  fs.writeFileSync(shaPath, `${sha256}  ${path.basename(outputPath)}\n`, 'utf8');

  const sizeMB = (fileBuf.byteLength / (1024 * 1024)).toFixed(2);
  console.log(
    `Built ${path.relative(ROOT_DIR, outputPath)} (${sizeMB} MB) — ${meta.books.length} books, ${totalChapters} chapters, ${verses.length} verses in ${Date.now() - startedAt}ms.`
  );
  console.log(`SHA256: ${sha256}`);
}

main();
