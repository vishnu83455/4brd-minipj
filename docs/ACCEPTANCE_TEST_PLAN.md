# Aero-Engine QA Workstation — final acceptance test plan

**Status: NOT EXECUTED.** This is the handoff from development to validation. No result is recorded as passed or failed until an actual run. This academic prototype supports a cardboard demonstration; it must not be used to certify real aircraft components.

## Test environment and recording

- Use a dedicated disposable data root, not a live or sole copy of user inspection records.
- Record Git commit, operating system, Node/npm versions, browser version, camera model (or no camera), build command, and timestamp.
- Use synthetic/demo accounts, bundled calibration images, and separately labelled cardboard specimens. Never attach sensitive real maintenance records to issue reports.
- Keep a known-good backup before recovery exercises. Deliberately corrupt only a disposable copy.
- For each test record: ID, actual outcome, pass/fail/blocked, screenshots or logs as appropriate, issue/commit reference, and retest outcome. A blocked or unexecuted test is not a pass.
- Only after final development has been approved, execute the stages below in order. Do not silently change expected results to fit observed behavior.

## A. Build and initial setup

| ID | Exercise | Acceptance criterion |
| --- | --- | --- |
| A01 | Fresh clone, Node 22.12+ compatible platform, npm ci | Dependencies resolve; native SQLite installs; record any platform/build prerequisites. |
| A02 | npm run lint | Type-check completes without errors. |
| A03 | npm run test:core | All prepared pure-function tests pass; add regression cases for discovered bugs. |
| A04 | npm run build | Production bundle is emitted; local reference images are copied to dist. |
| A05 | Start with a new data root; claim administrator | Seed demo assets appear; password policy and first-run setup are consistent; second claim rejected. |
| A06 | Restart and reopen | Records persist; no duplicate seeding; only one process may open the data root. |
| A07 | Start production mode, open exact loopback URL | App loads; no remote host or embedded frame accepted in packaged mode. |

## B. Authentication, permissions, and error handling

| ID | Exercise | Acceptance criterion |
| --- | --- | --- |
| B01 | Attempt protected screens and endpoints signed out | No inspection data or archived images disclosed; sign-in prompt or 401. Public sample test and health remain accessible. |
| B02 | Sign in as technician, inspector, administrator separately | Authorized actions match server roles; technician cannot set inspector disposition or manage users. |
| B03 | Incorrect credentials, repeated attempts, deactivate a test user | No credential details leak; configured rate limit works; revoked sessions lose access. |
| B04 | Sign out during data refresh, comparison, or PDF preparation | Protected UI is removed immediately; stale response does not repopulate it; no prepared protected PDF is delivered after unmount. |
| B05 | Session expiry and idle revocation | Shell returns to signed-out state; data is cleared; sign-in can recover. |
| B06 | Stop the local server during a read and a disposable write | Clear offline/error feedback; no silent success; uncertain writes require checking records first. |
| B07 | Malformed JSON, oversized request, unknown API path | Structured 400/413/404 errors; no stack trace or SPA fallback; unexpected error has diagnostic reference. |
| B08 | Requests with non-loopback Host or cross-origin Origin | Rejected; normal same-origin browser requests and camera permission still work. |
| B09 | Keyboard-only navigation and modal | Focus visible; dialog focus and Escape/Cancel work; loading/errors readable. |

## C. Engine, component and maintenance integration

| ID | Exercise | Acceptance criterion |
| --- | --- | --- |
| C01 | Select engine → component → blade slot | 2D/3D context and inspection identity agree; correct reference and valid slot selected. |
| C02 | Register a component, edit and retire it | Admin permissions enforced; retired component cannot receive new inspections. |
| C03 | Install/replace a blade in a slot | Old inspection history retained; removed blade approval does not transfer to replacement. |
| C04 | Transfer an eligible component | Engine association, history, and coverage agree with current location; historical records retain provenance. |
| C05 | Maintenance orders and engine operating hours | Due/overdue statuses and hours/date calculations use recorded values; closure rules enforced. |
| C06 | Refresh data after navigating to studio | Selected component and slot of an active photo set do not reset; changing identity requires clearing photos. |

## D. Acquisition, quality and comparison

| ID | Exercise | Acceptance criterion |
| --- | --- | --- |
| D01 | Bundled sample and valid JPEG/PNG/WebP upload | Actual image renders; source metadata and byte/dimension checks are consistent. |
| D02 | Unsupported file, malformed container, oversize image, denied camera | Clear validation/permission error; no invalid image treated as accepted evidence. |
| D03 | Camera start, capture, retake, stop, navigation away | Permission and capture worked on target laptop; stream releases after stop/unmount. |
| D04 | Dark, blurry, glare-heavy, low-resolution samples | Quality failure blocks invalid evidence, warnings require recorded acknowledgment, appropriate retake advice. |
| D05 | Matched intact reference and control capture | Registration and comparison render; recorded candidate/metrics documented, not claimed as automatic approval. |
| D06 | Cardboard with a removed piece, using matching framing | Difference region mapped visibly to both original frames; classification output recorded and reviewed against known label. |
| D07 | Translation, rotation, scale mismatch, background/lighting change | Registration/quality gates handle invalid or ambiguous inputs; no false claim of serviceability. |
| D08 | Additional independent same-angle image, duplicate image, inconsistent result, different angle | Corroboration only for eligible matching views; duplicate/failed/conflicting cases retain retake/referral status; other angles manual-only. |
| D09 | Heatmap and mapped region views | Fixed 0–255 color scale, masked pixels distinguished, polygons correspond to recorded original capture/reference coordinates; changing live threshold does not modify archived result. |

## E. Archiving, review and reporting

| ID | Exercise | Acceptance criterion |
| --- | --- | --- |
| E01 | Save a passing-quality photo set and refresh all workspaces | Single new record appears in evidence, coverage, dashboard, comparison, and review; selected identity matches. |
| E02 | Submit the same submission ID twice in a disposable scenario | No duplicate inspection or evidence set; altered replay rejected. |
| E03 | Archive unresolved multi-view evidence with referral | Record remains reviewable but approval is blocked; inspector may record supported non-approval disposition. |
| E04 | Inspector enters disposition and notes | Authorized identity/timestamp recorded; correct coverage/status summaries; audit and report disambiguate prototype result from human disposition. |
| E05 | Generate PDF for legacy and new evidence, long notes and multiple views | All required pages render legibly; archived photographs, identifiers, mapped polygons, classification, heatmap/legend, history, reviewer and non-certification notice present; no invented signature. |
| E06 | Alter or remove an archived file in disposable copy | Integrity check and report preparation detect mismatch; no claim of complete verified evidence; incomplete legacy evidence explicitly labelled. |
| E07 | Generate report while inspector disposition changes | Stale export is rejected or clearly re-prepared from latest record; registry reflects export event, not possession of PDF. |
| E08 | Audit verification before/after legitimate actions; tamper disposable copy | Chain consistency recognized; known isolated tamper flagged; legacy records and limitations disclosed. |

## F. Offline deployment and recovery

| ID | Exercise | Acceptance criterion |
| --- | --- | --- |
| F01 | Run admin storage integrity scan | SQLite/foreign key/audit/evidence checks produce honest, bounded issue list; no automatic deletion. |
| F02 | Stop server; create backup and verify manifest | Consistent database snapshot and upload bytes; sessions absent from backup; active files unchanged. |
| F03 | Try backup during running server, duplicate destination, altered manifest or image | Lock or integrity validation refuses unsafe operation; existing data untouched. |
| F04 | Restore verified backup to new folder | Original and backup retained; restored database/evidence consistent; sign-in required; counts/statuses/photos match. |
| F05 | Restore corrupted disposable backup | Refused without overwriting current data. |
| F06 | Abnormal shutdown leaves lock | Restart does not bypass it; verified stale-lock recovery follows README, live PID cannot be removed. |
| F07 | Package on matching target platform; move portable folder | Package includes runtime dependencies, built assets and scripts but not active data or secrets; incompatible ABI rejected. |
| F08 | Disconnect network physically or OS-level, start portable package | App starts without contacting a registry or remote service; run camera/upload, compare, archive, review and export end-to-end while offline. Inspect browser network requests for unexpected external connections. |

## G. Cardboard demonstration evaluation

Prepare independent labelled sets of intact and damaged cardboard specimens. Separate threshold-tuning images from held-out evaluation images; repeat captures under defined lighting and matching angles, including deliberate quality failures. Record specimen ID, label, capture ID, result (intact candidate / damaged candidate / inconclusive), registration/quality status, and response time. Report the confusion matrix on conclusive results **and** the inconclusive/rejected-capture rate on all captures. Report false-intact candidates explicitly. Do not drop ambiguous captures or claim calibration, real engine defect accuracy or airworthiness. Define acceptable demonstration metrics with the project team before the held-out evaluation.

## Final release gates

- A–F tests have actual recorded outcomes; blockers and failed critical workflows fixed and retested.
- No data-loss, authentication bypass, unsafe automatic approval, archive-integrity or report-misrepresentation defects remain open.
- G evaluation and raw outcomes documented with limitations; no unsupported accuracy claims.
- Final demonstration runs from the portable installation on the actual target laptop, network disabled.
- Store a verified backup, matching application revision and final test report; document known noncritical limitations.

## Test log template

| ID | Date/time | Actual outcome and evidence | Result (pass/fail/blocked/not run) | Issue / fix / retest |
| --- | --- | --- | --- | --- |
| A01 | | | Not run | |
