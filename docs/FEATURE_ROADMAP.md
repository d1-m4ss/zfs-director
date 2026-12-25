# ZFS Director — Feature Roadmap (Phase 2)

Date: 2026-12-25. Baseline: `main` at `a96f762` (2026.12.23.2).
Companion document: `docs/IMPROVEMENT_AUDIT.md`.

Selection rule: only confirmed gaps from the audit are considered. UI layout/text changes
require an approved before/after mockup (project rule), so items marked **Needs mockup** are
planned here and were not edited in this session. Stages A–H were selected and implemented: audit retention, pool vdev section labels,
Zvol creation/reviewed resize, filter validation alignment, compatibility report and
sanitized diagnostic bundle, observed scan history, and safe symbolic-link
restore/ZIP after the policy in `docs/SYMLINK_SECURITY.md`; see
`docs/FINAL_ENGINEERING_REPORT.md`. Special files remain intentionally refused.

## 1. Priority matrix

| ID | Priority | Candidate | Confirmed gap | Decision this session | Blocking dependency |
| --- | --- | --- | --- | --- | --- |
| P1-TOP | P1 | Show vdev section labels in pool Status topology | `ZFSMPoolDiagnostics.php` returns `section`; `ZFSMPoolView.js` ignores it; header lines are skipped, flattening log/cache/spare/special/dedup rows. | **Implemented in Stage B** | None remaining; visual verified (`docs/images/pool-status.png`) |
| P1-ZVOL | P1 | Zvol creation and safe resize | No create-volume form/`-V` support; `volsize` not editable; no resize preview/readback. | **Implemented in Stage C** | Real OpenZFS host verification remains `NOT_VERIFIED` |
| P2-AUDIT | P2 | Bounded audit storage (90 days) | `zfsmAuditAppend` wrote daily files forever; no cleanup. | **Implemented in Stage A** | None; validated by unit tests and worker call review |
| P2-HIST | P2 | Observed scrub/resilver history | Only monitor severity transitions are stored (200 max); UI explicitly says not a complete native history. | **Implemented in Stage G** | Real-host observation still pending; bounded observed states only |
| P2-FILTER | P2 | Align snapshot file filter length validation | API accepts 1024 bytes; native helper rejects >255 with a generic error. | **Implemented in Stage D** | None |
| P3-BUNDLE | P3 | Sanitized diagnostic bundle | No export of versions + latest diagnostics + sanitized recent jobs/audit. | **Implemented in Stage F** | Raw errors/settings/secrets excluded; host audit remains separate |
| P3-COMPAT | P3 | Compatibility report (Unraid/OpenZFS/Sanoid versions) | No report screen/endpoint; only Sanoid/Syncoid capability probes exist. | **Implemented in Stage F** | None |
| P3-SYMLINK | P3 | Restore safe symbolic links (special files still refused) | Explicitly refused by design (`make_plan`, `archive_entries`; UI marks unavailable). | **Implemented in Stage H** — relative intra-snapshot links only, never followed; special files remain refused | Threat policy in `docs/SYMLINK_SECURITY.md` and UI mockup recorded |

Items intentionally not implemented and why:

- **Advanced storage analytics, dashboards, or new health center** — current Overview, Pool & Scrub
  and maintenance history already answer the basics; adding a new screen would be speculative
  and needs requirements/mockup.
- **ZnapZend or alternate backend** — deliberately excluded in `docs/TESTING.md`.
- **Pool import/export, replace device, clear error counters** — import/config is owned by Unraid;
  clearing counters does not repair storage and was intentionally not offered. No confirmed user
  need in repository evidence.
- **UI text/layout redesign** — project rules require an approved mockup; no mockup was approved
  in this session.

## 2. Candidate detail

### P1-TOP — Pool Status topology section labels (implemented Stage B)

- **User problem:** On pools with `logs`, `cache`, `spares`, `special` or `dedup` vdevs, the
  structured Status table shows their devices at the same visual levels as data vdevs without a
  group label. Users must open the raw output to know which allocation class a device belongs to.
- **Existing implementation:** `zfsmParsePoolDiagnosticStatus` (`src/include/ZFSMPoolDiagnostics.php`)
  already returns each row with `section` and `depth`; parses `zpool status -p -t`; `ZFSMPoolView.js`
  renders a table with indentation but no `section` use. Devices tab is a flat list from
  `getZFSPoolDevices`.
- **Actual gap:** The structured UI drops the row's `section`, so topology is misleading for
  special allocation classes. Backend inventory is not missing; only presentation is.
- **Proposed solution:** In the Status table, render a section heading row when `row.section`
  changes (e.g. `logs`, `cache`, `spares`, `special`, `dedup`), and/or add a `Group` column for
  non-data rows; keep data rows unlabeled or labeled `data`. Keep the existing raw block and
  Devices tab unchanged. Optionally make the Devices tab a real indented tree with types
  (`mirror`, `raidz`, disk, special class) based on the existing `status`/`information` rows.
- **Backend changes:** None required for the minimal fix; optionally add explicit group rows to
  parser output only if needed for accessibility. Existing parser tests must keep passing.
- **Frontend changes:** `src/frontend/ZFSMPoolView.js` table renderer (and associated CSS/tests).
  Requires mockup approval first.
- **Dependencies:** User approval of mockup. No new native dependency.
- **Storage risks:** None; read-only display.
- **Tests:** Extend parser test to assert `section` (already present in JSON) and add GUI test with
  synthetic `zpool status` containing every section (`logs`, `cache`, `spares`, `special`, `dedup`)
  verifying headings are visible and raw output remains; visual screenshot check at 1440×900,
  1280×800, 390×844.
- **Acceptance criteria:** A device in `special`/`logs`/`cache`/`spares`/`dedup` is visibly grouped
  and labeled in the Status tab; data vdev indentation unchanged; raw output accessible; no DOM
  errors; existing `maintenance-ui.test.mjs` and fixtures pass.
- **Rollback implications:** Pure frontend revert; no state/storage migration.

### P1-ZVOL — Zvol creation and safe resize (implemented Stage C)

- **User problem:** Users can list, snapshot, clone and delete Zvols and see VM/usage evidence,
  but cannot create a Zvol or resize one through Director.
- **Existing implementation:** Inventory includes `volume`; destroy/rollback/clone/promote/hold
  paths work for volumes; usage verifies VM zvol identity; create dialog only creates filesystems.
  Allowed property set excludes `volsize`.
- **Actual gap:** Create workflow lacks volume type, `volsize`, `volblocksize`, sparse option;
  no resize workflow with consumer checks.
- **Proposed solution:** Add volume type and size parameters to creation only for filesystems/pools
  that support volumes; add a resizable preview → confirmation → set → readback workflow. Before
  resize, detect consumers (VM disk paths, `zvol` device in use, iSCSI/other block consumers when
  detectable) and block or warn according to an explicit user confirmation; never shrink without
  explicit warning and consumer check; verify new `volsize` and dataset GUID after ZFS set.
  Destroy remains the existing reviewed dataset deletion path (works for volumes).
- **Backend changes:** `cleanZFSCreateDatasetParams` + `createDataset` `-V` branch and validation;
  `zfsmSpacePropertyScope`-style preview for `volsize`; readback; identity guard; new tests with
  simulated ZFS and real-ZFS native VM.
- **Frontend changes:** Create dialog type selector/fields; property editor action for resize;
  review text and states — requires approved mockup.
- **Dependencies:** Real OpenZFS VM (disposable) to verify create/resize/shrink refusal and
  consumer checks; UI approval.
- **Storage risks:** Size changes affect block devices; consumer detection is not exhaustive
  (iSCSI, snapshots, sparse), so fail-closed behavior and clear confirmation are required;
  resizing a mounted/used volume can require consumer coordination; do not auto-force.
- **Tests:** Unit/PHP-WASM create/resize scope and readback; negative: invalid size, shrink
  blocked/prompted, consumer blocker, stale GUID; native real-ZFS stand: create filesystem vs
  volume, snapshots, resize readback, destroy; GUI mockup states; visual screenshots.
- **Acceptance criteria:** Creating a Zvol with size/blocksize works and readback matches; resize
  preview identifies affected volume and blocks unsafe shrink/use; no existing filesystem flow
  regresses; `test:all` and native suite pass with documented scope.
- **Rollback implications:** New commands are additive; existing volumes/datasets unaffected;
  strict DIFF must ensure no automatic conversion.

### P2-AUDIT — Bounded audit storage (implemented Stage A)

- **User problem:** Administrative audit JSONL files accumulated on the flash drive indefinitely;
  long-lived installs would grow state and backup size without bound.
- **Existing implementation:** `zfsmAuditAppend` writes `/boot/config/plugins/zfs.master.ui/audit/YYYY-MM-DD.jsonl`;
  no cleanup existed.
- **Actual gap:** Unbounded plugin-owned log growth; no retention policy.
- **Proposed solution (implemented):** Daily retention sweep in the worker `files` lane, at most
  once per 24 h per tmpfs marker; retains files with date name `>= cutoff` (90 days); only deletes
  regular single-link files with valid `YYYY-MM-DD.jsonl` names inside the verified audit
  directory; skips symlinks, invalid names, foreign files; rechecks directory chain and identity
  before unlink; bounded directory scan (4096 entries); ignores failures and never throws into
  worker operation.
- **Backend changes:** `src/include/ZFSMAudit.php` (`zfsmAuditRetentionDays`,
  `zfsmAuditRetentionSweep`, `zfsmAuditRetentionRun`); call in `src/scripts/zfsm-worker.php`
  `files` lane maintenance block.
- **Frontend changes:** None (no screen for audit exists).
- **Dependencies:** None; works with PHP 8.3, existing worker.
- **Storage risks:** Deleting old audit history is intentional and documented in README; errors
  leave files in place; no jobs/settings/datasets touched.
- **Tests:** `tests/audit-retention.test.mjs` (old/boundary/recent/invalid/foreign/symlink,
  missing directory, daily throttling, invalid argument); existing `tests/php.test.mjs` parse; all
  worker/integration tests to be rerun.
- **Acceptance criteria:** Only valid daily files older than 90 days removed; boundary and current
  files retained; symlink target untouched; missing directory not created; marker prevents more
  than one sweep per 24 h; no new boot-flash writes when audit directory absent; worker still
  starts and tests pass.
- **Rollback implications:** Removing the call stops pruning; existing files remain; no schema
  change. Deleted old audit files cannot be recovered (same as any retention cleanup).

### P2-HIST — Observed scrub/resilver history (implemented Stage G)

- **User problem:** Users can see current scrub/resilver progress and a short severity-transition
  log, but not a true history of scans (type, start/end, duration, bytes, errors, pause).
- **Existing implementation:** `zfsmParsePoolScan` parses current scan line; `zfsmRecordMaintenanceTransition`
  stores 200 severity transition entries when `zfsmMonitorTransition` changes fingerprint.
- **Actual gap:** No structured scan history; parse data for current scan not archived.
- **Proposed solution:** Persist one compact record per observed scan state transition (started,
  paused/resumed, finished/canceled, errors) in bounded per-pool JSON (e.g. last 100 scans),
  keyed by pool GUID and native start text; display in Pool & Scrub with explicit source and
  "not available" states when unobserved. No fabricated history.
- **Backend changes:** `ZFSMScrub.php`/`ZFSMMaintenance.php` write bounded records only on observed
  transitions; validation/size caps; tests.
- **Frontend changes:** Pool & Scrub history section — **Needs mockup**.
- **Dependencies:** User mockup approval; decide retention count/size.
- **Storage risks:** Additional small writes on scrub state changes only (not every poll);
  bounded file size; corrupt history preserved/corrupt-suffixed like monitor state.
- **Tests:** Unit parser/history state; monitor write; no change while idle; corrupt history
  handling; GUI states.
- **Acceptance criteria:** A real scrub started/cancelled/finished produces exactly one truthful
  record; no records invented for unknown/unobserved scans; history bounded; flash writes only
  on transitions.
- **Rollback implications:** History display can be removed; file remains harmless; no effect on
  scrub control.

### P2-FILTER — Snapshot file filter length consistency (implemented Stage D)

- **User problem:** Very long file-name filter strings are accepted by the PHP endpoint contract
  and then rejected by the native helper with a generic failure.
- **Existing implementation:** `zfsmExplorerList` permits filter up to 1024 bytes; native
  `filter_page` errors above 255 bytes.
- **Actual gap:** Validation boundary mismatch; not a data-safety issue.
- **Proposed solution:** Normalize the limit to 255 in `zfsmExplorerList` (or raise native to 1024
  if UI input maxlength is set accordingly) and add a test for the boundary; return a clear
  invalid-argument error before spawning Perl.
- **Backend changes:** one validation condition + test; no UI change.
- **Frontend changes:** None unless UI maxlength desired (mockup-free; existing input has no
  dependency).
- **Dependencies:** None.
- **Storage risks:** None.
- **Tests:** PHP-WASM boundary tests at 255/256/1024; existing explorer tests.
- **Acceptance criteria:** Request with too-long filter fails fast with validation error; valid
  filter works; no helper spawn; existing tests pass.
- **Rollback implications:** trivial.

### P3-BUNDLE — Sanitized diagnostic bundle (implemented Stage F)

- **User problem:** Troubleshooting requires collecting versions, pool diagnostics, settings
  (redacted), recent jobs and audit manually from files on the server.
- **Existing implementation:** Individual endpoints (`pooldiagnostics`, `conversionjobs`,
  `protectiondata`, settings) and audit files exist; no bundle export.
- **Actual gap:** No one-click/documented sanitized bundle.
- **Proposed solution:** Add an admin read-only command that returns/serializes a bounded JSON or
  ZIP bundle containing plugin version, `VERSION`, PHP/OpenZFS/Sanoid versions (when probed),
  sanitized latest pool diagnostics, job summaries without raw logs/passphrases/SSH paths, and
  recent sanitized audit entries; exclude secrets and arbitrary file contents. Trigger and format
  need mockup + privacy review.
- **Backend changes:** new read-only command in registry + collector; no lock; rate/size limits;
  redaction reuse; tests.
- **Frontend changes:** button/label/state in Settings/Pool & Scrub — **Needs mockup**.
- **Dependencies:** User mockup approval; security/privacy review; decide whether deep audit
  entries are included.
- **Storage risks:** Read-only on server; download only; no state files.
- **Tests:** unit redaction/include/exclude allowlist; contract test; GUI download test; privacy
  check; no secrets in sample.
- **Acceptance criteria:** Bundle excludes every secret/token/passphrase/private path class tested;
  values sourced only from verified reads; consistent size bound; UI review approved.
- **Rollback implications:** remove command + UI; no stored data.

### P3-COMPAT — Compatibility and version report (implemented Stage F)

- **User problem:** Users cannot see the versions/prerequisites that Director relies on, beyond
  the Sanoid/Syncoid settings card, when diagnosing compatibility.
- **Existing implementation:** Tool probes for Sanoid/Syncoid capabilities and `/etc/os-release`?
  No dedicated version report; PHP/OpenZFS versions available from native commands.
- **Actual gap:** No compatibility report; `NOT_VERIFIED` scope for kernels/OpenZFS versions.
- **Proposed solution:** Read-only report (PHP version, OpenZFS `zfs version`/`zpool version`,
  Unraid version if readable, Sanoid/Syncoid detected versions, kernel release) with explicit
  "Unknown" where command unavailable; display in Settings or Pool & Scrub. Requires mockup.
- **Backend changes:** read-only collector with bounded runs, cached/no storage; tests with
  simulated output and missing tools.
- **Frontend changes:** display block — **Needs mockup**.
- **Dependencies:** user mockup approval; compatible command parsing across system versions.
- **Storage risks:** None (read-only).
- **Tests:** parser mocks; missing executable → Unknown; no secrets; GUI test.
- **Acceptance criteria:** Values come from commands/readable files; no invented version; unknown
  stays Unknown.
- **Rollback implications:** trivial display removal.

### P3-SYMLINK — Restore of symbolic links and special files (implemented Stage H)

- **User problem:** Users cannot restore or download symlinks/special files from snapshots; they
  were shown as unavailable.
- **Existing implementation before Stage H:** `make_plan` rejected links/special; `archive_entries`
  rejected; `directory_entries` marked unavailable; `openat2` used `NO_SYMLINKS` for safety.
- **Actual gap:** Genuine functional limitation, deliberately chosen for the confinement boundary.
- **Implemented policy (approved in `docs/SYMLINK_SECURITY.md`):** Restore only symbolic links
  whose target is relative, stays inside the snapshot root (including existing in-snapshot
  link chains up to 40 hops) and avoids reserved metadata paths. Absolute, escaping and cyclic
  links, invalid targets, destination type mismatches, and all special files (FIFOs, sockets,
  device nodes) remain explicitly refused. Links are never followed during listing, planning,
  copying, verification, publication, backup or ZIP preparation.
- **Backend changes:** `src/scripts/zfsm-files.pl` adds `read_link_child`, `link_target_at`,
  `safe_link_target`, symlink fields in `directory_entries`/`make_plan`/`content_identity`,
  staged symlink verification, `renameat2(RENAME_NOREPLACE)` publication of links and backup of
  replaced links without touching targets, and Info-ZIP Unix symlink entries (`S_IFLNK`) in
  archives. PHP adds `zfsmValidateLinkTargetPath`/`zfsmValidateRestorePlan` and returns `links`
  in signed previews; restore jobs record optional `symlinks` counts. Older manifests without
  `links` are normalized as empty during execution.
- **Frontend changes:** Safe symlinks are selectable with badge
  `Symbolic link · restored as a link, not followed`; unsafe links stay disabled with badge
  `Symbolic link · not selectable (absolute, escaping or unsupported target)`; restore hint,
  selection counts (`symlink`/`symbolic links`) and review block
  `Symbolic links (restored as links; targets are not followed)` with `<path> → <target>` items
  are recorded in `docs/UI_MOCKUPS.md`.
- **Dependencies:** Policy/threat model, mockup, and disposable native tests (openat2/renameat2).
- **Storage risks:** High if symlink targets were followed; enforcement keeps `NOFOLLOW`/
  `NO_SYMLINKS`, never chmods/chowns through links, and rejects unsafe targets. Residual risk:
  a relative internal link can later resolve through a different pre-existing destination symlink;
  review discloses targets and new-folder restore avoids this.
- **Tests:** `tests/native-linux/run.py` (`symlink_policy`: safe restore/ZIP/overwrite, absolute,
  escape, chain, cycle, FIFO, folder refusal, ZIP external attributes, changed destination and
  type mismatch); `tests/symlink-policy.test.mjs` (PHP validation); `tests/explorer.test.mjs` (UI
  selection/review/bad preview); integration scenario with actual endpoint and screenshot;
  `tests/real-zfs/scenarios.php` (8/8 PASS on real OpenZFS 2.3.9 in a disposable nested OrbStack
  VM: safe restore, unsafe refusal, overwrite retention, ZIP symlink entries).
- **Acceptance criteria:** Only approved link semantics; no traversal; existing restore paths
  unchanged; explicit review required. Met locally and on disposable real OpenZFS; special files
  stay refused by design. Real Unraid hardware/OpenZFS 2.4.4 and full fixture recapture remain
  pending.
- **Rollback implications:** removing support restores explicit refusal; no migration.

## 3. Order of implementation

1. **Stage A (done):** audit retention (`P2-AUDIT`).
2. **Stage B (done):** topology labels (`P1-TOP`) with mockup and visual capture.
3. **Stage C (done):** Zvol creation/resize (`P1-ZVOL`) with reviewed preview, consumer checks, readback, UI tests and actual-endpoint integration; real OpenZFS host run remains pending.
4. **Stage D–G (done):** filter validation (`P2-FILTER`), compatibility report (`P3-COMPAT`), sanitized diagnostic bundle (`P3-BUNDLE`), observed scan history (`P2-HIST`).
5. **Stage H (done):** safe symbolic-link restore/ZIP (`P3-SYMLINK`) with policy in
   `docs/SYMLINK_SECURITY.md`, UI mockup, native + PHP + JS + integration tests and
   disposable real-ZFS scenario verification; special files remain refused.
6. **Remaining pending:** real Unraid/OpenZFS 2.4.4 host verification for Zvol/scan
   history, full visual acceptance states, and a fresh real-ZFS full fixture recapture
   (nested TCG timing prevented capture/protection-ssh from finishing even though all
   scenarios passed).

Stages A–H are complete and committed locally. No release, push, or CHANGELOG version
section was produced; see `docs/FINAL_ENGINEERING_REPORT.md`.
