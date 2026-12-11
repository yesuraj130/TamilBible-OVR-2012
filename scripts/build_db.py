#!/usr/bin/env python3
"""
Compile TamilBible-OVR-2012 text files in src/ into a VerseView-compatible
SQLite database (tamil_ovr_2012.db).

Schema matches VerseViewServer Bible databases:
  - words (wordId INTEGER PRIMARY KEY AUTOINCREMENT, word TEXT, bookNum INTEGER, chNum INTEGER, verseNum INTEGER)
  - configuration (revision, fonts, booknames, title, description, copyrights, sizefactor)
  - idx_words_bcv ON words (bookNum, chNum, verseNum)
"""

import argparse
import hashlib
import json
import sqlite3
import sys
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SRC_DIR = ROOT_DIR / "src"
DEFAULT_OUT_DIR = ROOT_DIR / "build"


def load_and_validate_source(src_dir: Path):
    meta_path = src_dir / "meta.json"
    if not meta_path.is_file():
        raise FileNotFoundError(f"Missing metadata file: {meta_path}")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    books = meta.get("books")
    if not isinstance(books, list) or len(books) != 66:
        raise ValueError(f"meta.json must define exactly 66 books (found {len(books) if isinstance(books, list) else 0})")

    errors = []
    verses = []
    total_chapters = 0

    for idx, book in enumerate(books, start=1):
        book_num = book.get("bookNum")
        book_name = book.get("name", "")
        folder_name = book.get("folder", "")
        expected_chapters = book.get("chapters")

        if book_num != idx:
            errors.append(f"Book index {idx} has unexpected bookNum={book_num}")
            continue

        book_dir = src_dir / folder_name
        if not book_dir.is_dir():
            errors.append(f"Missing book folder: {book_dir}")
            continue

        chapter_files = sorted(book_dir.glob("*.txt"))
        if not chapter_files:
            errors.append(f"No chapter .txt files found in {book_dir}")
            continue

        if expected_chapters is not None and len(chapter_files) != expected_chapters:
            errors.append(
                f"{folder_name}: expected {expected_chapters} chapter files, found {len(chapter_files)}"
            )

        for expected_ch, ch_file in enumerate(chapter_files, start=1):
            stem = ch_file.stem
            if not stem.isdigit() or int(stem) != expected_ch:
                errors.append(
                    f"{folder_name}/{ch_file.name}: expected sequential chapter {expected_ch:03d}.txt"
                )
                continue

            raw_text = ch_file.read_text(encoding="utf-8")
            # Split lines cleanly (ignore single trailing newline at EOF)
            lines = raw_text.splitlines()
            if not lines:
                errors.append(f"{folder_name}/{ch_file.name}: chapter file is empty")
                continue

            total_chapters += 1
            for verse_num, line in enumerate(lines, start=1):
                if line.strip() == "":
                    errors.append(
                        f"{folder_name}/{ch_file.name}:{verse_num}: blank verse line is not allowed"
                    )
                    continue
                verses.append((line, book_num, expected_ch, verse_num))

    if errors:
        preview = "\n  - ".join(errors[:25])
        more = f"\n  ... and {len(errors) - 25} more error(s)" if len(errors) > 25 else ""
        raise ValueError(f"Source validation failed with {len(errors)} error(s):\n  - {preview}{more}")

    return meta, verses, total_chapters


def build_sqlite_db(meta: dict, verses: list, out_path: Path):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if out_path.exists():
        out_path.unlink()

    con = sqlite3.connect(str(out_path))
    try:
        cur = con.cursor()
        cur.execute("PRAGMA journal_mode = DELETE;")
        cur.execute("PRAGMA synchronous = OFF;")

        cur.execute(
            "CREATE TABLE words ("
            "wordId INTEGER PRIMARY KEY AUTOINCREMENT, "
            "word TEXT, "
            "bookNum INTEGER, "
            "chNum INTEGER, "
            "verseNum INTEGER )"
        )

        cur.execute(
            'CREATE TABLE "configuration" (\n'
            '    "revision" INTEGER,\n'
            '    "fonts" TEXT,\n'
            '    "booknames" TEXT,\n'
            '    "title" TEXT,\n'
            '    "description" TEXT,\n'
            '    "copyrights" TEXT,\n'
            '    "sizefactor" INTEGER\n'
            "  )"
        )

        booknames_csv = ",".join(f"'{b['name']}'" for b in meta["books"])
        cur.execute(
            "INSERT INTO configuration "
            "(revision, fonts, booknames, title, description, copyrights, sizefactor) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                int(meta.get("revision", 1)),
                str(meta.get("fonts", "Baloo Thambi,Arial,Helvetica,sans-serif,Calibri")),
                booknames_csv,
                str(meta.get("title", "Tamil (OVR 2012)")),
                str(meta.get("description", "Tamil Bible O.V.R. 2012 (BSI)")),
                str(meta.get("copyrights", "Bible Society of India")),
                int(meta.get("sizefactor", 1)),
            ),
        )

        cur.executemany(
            "INSERT INTO words (word, bookNum, chNum, verseNum) VALUES (?, ?, ?, ?)",
            verses,
        )

        cur.execute("CREATE INDEX idx_words_bcv ON words (bookNum, chNum, verseNum)")
        con.commit()
        cur.execute("VACUUM;")
    finally:
        con.close()


def write_sha256(file_path: Path) -> Path:
    digest = hashlib.sha256(file_path.read_bytes()).hexdigest()
    sha_path = file_path.with_suffix(file_path.suffix + ".sha256")
    sha_path.write_text(f"{digest}  {file_path.name}\n", encoding="utf-8", newline="\n")
    return sha_path


def main():
    parser = argparse.ArgumentParser(description="Build VerseView SQLite database from src/")
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC_DIR, help="Path to src directory")
    parser.add_argument("--out", type=Path, default=None, help="Output .db file path")
    parser.add_argument("--validate-only", action="store_true", help="Only validate src/ without writing .db")
    parser.add_argument("--sha256", action="store_true", help="Also write a .sha256 checksum file")
    args = parser.parse_args()

    meta, verses, total_chapters = load_and_validate_source(args.src)
    print(
        f"Validated src/: {len(meta['books'])} books, {total_chapters} chapters, {len(verses)} verses."
    )

    if args.validate_only:
        return

    db_filename = meta.get("dbFileName", "tamil_ovr_2012.db")
    out_path = args.out if args.out is not None else (DEFAULT_OUT_DIR / db_filename)

    build_sqlite_db(meta, verses, out_path)
    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"Built {out_path} ({size_mb:.2f} MB)")

    if args.sha256:
        sha_path = write_sha256(out_path)
        print(f"Wrote checksum {sha_path}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
