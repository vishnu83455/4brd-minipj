# Aero-Engine Quality Assurance and Maintenance Assistance System

An offline-first academic demonstration workstation focused on blade visual inspection using a laptop camera or uploaded images, reference comparison, evidence capture, review and local reporting.

> **Safety:** This prototype is not an airworthiness certification system. Visual classifications and geometric simulations are unvalidated advisory results, not calibrated defect measurements or substitutes for approved procedures and qualified inspectors.

## Current source architecture

- React / TypeScript / Vite frontend; Three.js visualization.
- Local Node.js / Express backend with SQLite (`better-sqlite3`).
- Local browser-based image quality, alignment, comparison, region detection and heuristic classification.
- Archived multi-photo evidence, comparison heatmaps, inspector disposition and local PDF generation.

The source includes these development modules, but the integrated implementation has not yet passed acceptance testing. The intended physical demonstration is blade/cardboard intact-versus-damaged comparison; other component sections and simulated data are not validated inspection capabilities.

## Local setup

Use Node.js **22.12 or later** (Node 22.19 is suitable for the declared Node/Vite engine ranges; native dependency installation and runtime compatibility still need validation). Use the same OS, CPU architecture and Node native-module ABI for preparing and running a portable package.

On a development machine with package-registry access:

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. The server binds to loopback only. Claim the first administrator account in the UI. Do not commit local credentials or expose the workstation to external networks. If configuration is needed, copy `.env.example` to `.env`.

## Data layout

```text
project/
  src/                   application and bundled reference assets
  scripts/               offline deployment and maintenance commands
  data/                  default active data directory (not committed)
    aero_qa.db            SQLite database; WAL/SHM may exist while running
    uploads/             archived and other local evidence images
    .workstation.lock     exclusive workstation/maintenance reservation
  dist/                   production frontend, created by the build
```

Set `WORKSTATION_DATA_DIR` to use an alternate data root. When it is set, leave `SQLITE_DB_PATH` unset to use the database inside that root, or explicitly set the SQLite override to the matching database. Do not share the same DB or upload directory between independent workstation instances. PDF exports are downloaded by the browser; the database stores the export registry, not the PDF files. Retain downloaded PDFs separately if required.

## Module 11: Backup, recovery and evidence integrity

### 1. Check storage

Administrators may use **Administration → Storage integrity & recovery → Check Storage Integrity** for a read-only, point-in-time check of SQLite, foreign-key consistency, the audit chain, archived evidence SHA-256/byte sizes, and the upload inventory. New writes or external filesystem changes can occur during an online scan. A clean result is not proof of completeness or physical inspection validity. Legacy image references have no digest; unreferenced uploads are not automatically deleted.

For a stable offline check, stop the workstation using Ctrl+C, wait for shutdown, then run:

```sh
npm run data:maintenance -- check
```

Exit code 0 indicates no inconsistencies found, 2 indicates detected integrity/evidence issues, and 1 indicates a command failure. The check does not repair or delete evidence.

### 2. Create a backup

Stop the workstation before backup. Use a **new** directory outside the active data tree, on a storage device with sufficient free space. Choose a unique date-labelled name.

```sh
npm run data:maintenance -- backup ../aeroqa-backup-2026-12-25
npm run data:maintenance -- verify-backup ../aeroqa-backup-2026-12-25
```

The backup uses SQLite's backup API to include committed WAL content and copies all regular accepted upload files, including files that do not have current inspection references. It removes login sessions from the backup copy (not the active DB). Its manifest enumerates files, sizes and SHA-256 digests. It is staged before publication; unexpected entries stop backup instead of being silently dropped. Existing archive issues are reported, and a database or audit-chain integrity failure stops normal backup. Preserve original files and consult a qualified administrator if this happens.

The backup directory includes the database and uploads, **not** credentials in environment files, application dependencies, bundled source images, or PDFs downloaded to other locations. Keep a matching version of the offline application package and any required downloaded PDFs separately.

Backups contain sensitive inspection records, user password hashes and images. They are not encrypted or digitally signed by the application. Store them on access-controlled/encrypted media, keep an independent copy, and protect the manifest from privileged alteration. Hashes detect accidental changes but cannot prove authenticity against someone who can rewrite all files and manifests.

### 3. Restore without overwriting live data

First verify the backup. Restoration requires a new, nonexistent directory distinct from the active data directory and backup. It does not replace either. With the workstation stopped:

```sh
npm run data:maintenance -- restore ../aeroqa-backup-2026-12-25 ../aeroqa-restored
```

The CLI verifies the manifest, copies into a temporary directory, checks copied bytes and SQLite/audit/evidence integrity, invalidates sessions, then publishes the restored directory only if checks pass. A backup containing missing or altered evidence will not be activated by the restore command. Preserve the original backup and use matching bundled assets; investigate any inconsistent records before a supervised salvage operation.

After successful restore, update the installation's private `.env`:

```dotenv
WORKSTATION_DATA_DIR="../aeroqa-restored"
# Remove any old SQLITE_DB_PATH override, or set it to the restored aero_qa.db.
```

Reopen the workstation and sign in with an account in the restored database. Keep the old data directory unchanged until the restored workflow has been independently validated. Never manually delete WAL/SHM files or copy a running database file by itself.

If an abnormal termination leaves a lock, verify that **all** workstation and maintenance processes have stopped, and that the lock belongs to this machine. Only then use:

```sh
npm run data:maintenance -- unlock --confirm-stopped
```

The command refuses to remove a lock whose recorded PID is still running. A malformed lock or PID reuse requires manual investigation. Never use network-shared data directories or bypass the lock while the system is active.

## Portable offline deployment

Prepare the application on an internet-connected machine with the same target OS, CPU architecture, Node native-module ABI and compatible system libraries. Install dependencies first; `npm ci` may require a native compiler/toolchain for SQLite. The packaging command performs the production build when explicitly run:

```sh
npm ci
npm run package:offline -- ../aeroqa-offline
```

Copy the resulting **whole** portable folder to the target laptop. It contains the built frontend, server source, bundled assets, dependency tree and deployment tooling, but no active data, `.env`, repository history or personal backups. The Node.js runtime itself is **not** included. Install a matching Node runtime on the target ahead of time, using an approved offline installer if required.

From the portable folder, create your private `.env` if needed and start:

```sh
npm run start:offline
```

Open `http://localhost:3000` in a local browser. No registry access or online build is required by this startup command. It checks package platform, architecture, native-module ABI and the presence of the built frontend. A copied native dependency may still need compatible OS libraries. Restore data separately as described above; initialize a new local data folder on first run if no restore is required.

The app is intended for local offline operation. Cross-platform packaging, startup without network, data recovery, camera access, and report export will be validated in the final testing phase; do not treat the source implementation as a verified installation.

## Development and safety

- No UI status, difference mask, classification or simulated geometry proves component serviceability.
- Preserve unresolved or contradictory evidence; make no automated approval.
- Inspector disposition is recorded electronic metadata, not a cryptographic signature.
- The database, backups and archived evidence are local; no external inspection APIs are intended.
- Development precedes the final integrated validation phase. Run a fresh build and verify offline behavior, seeded and real sample workflows, permissions, backup and restore, and PDF rendering before demonstration.

## Module 12: Integration handoff

The workstation now includes a shared same-origin API client, request timeout and error handling, authenticated data gating, session-expiry/revocation handling, workspace recovery UI, consistent password requirements and navigation identity protection. Loopback host restrictions apply to development and production; the production server also applies restrictive browser resource and framing policies. Use the direct local URL rather than an externally hosted preview. A failed sign-out network request may leave the server session valid until expiration or revocation; local protected UI is cleared immediately. Workspace recovery or failed data reload may discard unsaved draft captures.

**Final validation is still pending.** The prepared core tests and [acceptance test plan](docs/ACCEPTANCE_TEST_PLAN.md) are not execution results. After approval to begin testing, run the documented sequence with a disposable data root:

```sh
npm run lint
npm run test:core
npm run build
```

Then perform the manual, security, offline, recovery and cardboard evaluation cases in the acceptance plan. Neither source implementation nor a passing unit suite constitutes certification or evidence of real-engine inspection performance.

## License

No license has been specified. Reuse and distribution remain subject to the repository owner's decision.
