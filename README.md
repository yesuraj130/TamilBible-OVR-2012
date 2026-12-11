# TamilBible-OVR-2012

Source text repository and VerseView-compatible SQLite database (`tamil_ovr_2012.db`) builder for the **2012 BSI Tamil Bible (O.V.R.)**, seeded from `tamil_ovr.db` (`VerseViewServer`) so verses can be tracked, proofread, and updated line-by-line against the physical 2012 BSI print edition.

## Folder Structure

```text
src/
  meta.json
  01-ஆதியாகமம்/
    001.txt
    002.txt
    ...
  ...
  66-வெளிப்படுத்தின-விசேஷம்/
    001.txt
    ...
    022.txt
scripts/
  build_db.py
.github/
  workflows/
    build-release.yml
```

- **66 Tamil book folders** inside `src/`, prefixed with `01`–`66` and hyphenated (no spaces).
- **1 file per chapter** (`001.txt`–`150.txt`), **1,189 chapters total**.
- **1 line per verse** (UTF-8, no verse numbers — line 1 is verse 1, line 2 is verse 2, etc.; **31,102 verses total**).
- `src/meta.json` stores the database metadata and official Tamil book names used for the SQLite `configuration` table.

## Build Locally

Requires Python 3 (standard library only, no extra packages):

```bash
python3 scripts/build_db.py --sha256
```

This validates all 66 books, 1,189 chapters, and 31,102 verses and generates:
- `build/tamil_ovr_2012.db`
- `build/tamil_ovr_2012.db.sha256`

To validate without building:

```bash
python3 scripts/build_db.py --validate-only
```

## GitHub Actions & Releases

The `.github/workflows/build-release.yml` workflow automatically:
1. Validates `src/` and compiles `tamil_ovr_2012.db` on every push to `main` and every pull request (uploading it as a workflow artifact).
2. Attaches `tamil_ovr_2012.db` and `tamil_ovr_2012.db.sha256` to GitHub Releases whenever you:
   - Push a version tag like `v1.0.0`,
   - Publish a Release in GitHub, or
   - Run the workflow manually with a `release_tag` input.
