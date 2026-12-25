# ZFS Director — Final Engineering Report (2026-12-25, Stages A–H + post-acceptance audit)

Scope: Phase 0–9 work following the requested program and roadmap. Baseline:
`main` at `a96f762` (2026.12.23.2), clean working tree. No push, release, tag,
Unraid host access or CHANGELOG version bump was performed.

## 1. Initial repository state

- Branch `main`, baseline `a96f76205be5f64e74414b1c3d14d47468038682`,
  `VERSION` = `2026.12.23.2`, clean working tree.
- Existing test/evidence: unit/PHP-WASM suite (756 tests baseline), installer tests,
  Node 24.24.0 (`/opt/homebrew/opt/node@24/bin`), system Chrome 159.0.8154.113
  (`ZFSM_CHROME`), `docs/images/` synthetic manifest (17 screenshots), `docs/TESTING.md`.
- Initial reconnaissance produced `docs/IMPROVEMENT_AUDIT.md` and
  `docs/FEATURE_ROADMAP.md`.

## 2. Implemented improvements

| Stage | Improvement | Summary / key files |
| --- | --- | --- |
| A | Bounded audit storage | `zfsmAuditRetentionDays()` = 90 days, `zfsmAuditRetentionSweep/Run` in `src/include/ZFSMAudit.php`; files worker lane calls it once per 24 h via tmpfs marker; deletes only regular single-link `YYYY-MM-DD.jsonl` inside verified audit dir; symlinks/foreign/invalid files preserved; worker `src/scripts/zfsm-worker.php`; tests `tests/audit-retention.test.mjs` (3). |
| B | Pool Status vdev section labels | `src/frontend/ZFSMPoolView.js` inserts `colgroup` rows for `logs`, `cache`, `spares`, `special`, `dedup` (and `data` on return) from backend `section`; existing indentation/raw output unchanged; CSS in `ZFSMWorkspace.css`; tests `tests/ui.test.mjs`; screenshot `docs/images/pool-status.png`; demo data/capture updated. |
| C | Zvol creation + reviewed resize | `src/include/ZFSMHelpers.php` volume validation + size/BLOCK helpers; `createDataset` supports `-V` / optional `-b` / `-s` and verifies type, volsize, volblocksize, GUID readback; `zfsmVolumeGeometry/SizeScope/Commit` in `ZFSMQuotas.php`, `previewspaceproperty`/`editdatasetproperty` dispatch in `ZFSMAdmin.php`; frontend `ZFSMForms.js` adds Type select, volume-only fields, Properties `Volume size` preview/confirmation/shrink danger; backend blocks shrink unless Destructive Mode enabled; consumer checks for VM disks (including partitions and symlinks), `/dev/zvol`, `/dev/zdN`, `/dev/*` symlinks, `/sys/block/*/holders` and `/proc/swaps`; unknown VM/mount blocks shrink and warns growth; tests `tests/volume-management.test.mjs` (4) + integration scenario; added `volsize` column/normalization. |
| D | Filter validation alignment | `src/include/ZFSMExplorer.php` validates filter length ≤255 before ZFS context/helper, matching `src/scripts/zfsm-files.pl`; tests in `tests/acceptance-explorer-filter.test.mjs`. |
| E/F | Compatibility report + sanitized diagnostic bundle | New `src/include/ZFSMCompatibility.php` (`zfsmCompatibilityReport`, `zfsmDiagnosticBundle`), read-only commands `compatreport` and `diagnosticsbundle` in `ZFSMCommands.php`/`ZFSMAdmin.php`/fixture; `ZFSMProtection.js` Settings `Compatibility & diagnostics` card with `Check compatibility` and `Download diagnostic bundle`; bundle includes parsed pool diagnostics (no raw text), job summaries (no raw errors), redacted audit entries; tests `tests/diagnostics-bundle.test.mjs` + integration scenario. |
| G | Observed scan history | `ZFSMMaintenance.php` `zfsmScanHistoryEntry/RecordScanHistory/ReadScanHistory` (max 100 entries, changed non-idle observed states only, bounded text, corrupt→Unknown), `ZFSMMonitor.php` records after each poll inside try/catch, diagnostics returns `scan_history`, `ZFSMPoolView.js` `Observed scan history` details block; tests `tests/scan-history.test.mjs`. |
| H | Safe symbolic-link restore/ZIP (`P3-SYMLINK`) | Policy `docs/SYMLINK_SECURITY.md`: relative intra-snapshot links only (chains up to 40 hops, no absolute/escape/cycles/reserved paths), targets never followed (`openat2 NO_SYMLINKS`, `lstat`/`readlink`, `renameat2 RENAME_NOREPLACE`), special files refused. `src/scripts/zfsm-files.pl` listing/plan/content identity/verified copy/publish/replaced-link backup/ZIP Unix symlink entries; PHP `zfsmValidateLinkTargetPath`/`zfsmValidateRestorePlan` + signed preview `links`; UI badges, selection labels, restore hint and explicit link review block (mockup `docs/UI_MOCKUPS.md`); tests native `symlink_policy`, `tests/symlink-policy.test.mjs`, `tests/explorer.test.mjs`, integration scenario, real-ZFS scenarios 8/8 PASS in disposable nested OrbStack VM (OpenZFS 2.3.9). |

## 3. Features intentionally not implemented

| Feature | Reason |
| --- | --- |
| Special files (FIFOs, sockets, device nodes) restore/ZIP | Stage H deliberately supports only symbolic links under `docs/SYMLINK_SECURITY.md`; special files remain explicit refusal. |
| Full Phase 6 screenshot coverage of every state (Properties tab, diagnostics/capacity/devices, all dialogs/loading/error/recovery, 1280×800) | Existing synthetic capture covers 18 screenshots (`docs/images/`) plus 2 Zvol integration captures and the inspected `symlink-restore-review.png`; missing states remain NOT_RUN, not claimed as visually accepted. |
| Real Unraid 7.3.3 / OpenZFS 2.4.4 / physical HDD verification | No production host access (`NOT_RUN`). Real OpenZFS 2.3.9 nested-VM checks now cover Stage C Zvol create/resize/consumer checks and Stage H symlink restore/ZIP (`scenarios.php` 11/11 PASS); Unraid 2.4.4 hardware remains unverified. |
| CHANGELOG version bump / release | No next version assigned; draft notes below, not applied. |
| Pool import/export/device replace, scrub pause/stop, error-counter clear, SMB SID quotas, raw-key encryption | Existing deliberate boundaries/gaps; no evidence-based request to change in this session. |

## 4. Changed files (cumulative)

- Stage A: `src/include/ZFSMAudit.php`, `src/scripts/zfsm-worker.php`, `tests/audit-retention.test.mjs`, `README.md`, `README.ru.md`.
- Stage B: `src/frontend/ZFSMPoolView.js`, `src/frontend/ZFSMWorkspace.css`, `docs/preview/data.mjs`, `docs/preview/capture.mjs`, `docs/images/pool-status.png`, `docs/images/manifest.json`, `tests/ui.test.mjs`, `docs/UI_MOCKUPS.md`.
- Stage C: `src/include/ZFSMHelpers.php`, `src/include/ZFSMQuotas.php`, `src/backend/ZFSMOperations.php`, `src/backend/ZFSMAdmin.php`, `src/frontend/ZFSMForms.js`, `tests/volume-management.test.mjs`, `tests/gui/mock-server.mjs`, `tests/integration/run.mjs`, `tests/integration/system.php`.
- Stage D–G: `src/include/ZFSMCompatibility.php` (new), `src/include/ZFSMCommands.php`, `src/backend/ZFSMAdmin.php`, `src/backend/ZFSMOperations.php`, `src/include/ZFSMExplorer.php`, `src/include/ZFSMMaintenance.php`, `src/include/ZFSMMonitor.php`, `src/frontend/ZFSMPoolView.js`, `src/frontend/ZFSMProtection.js`, `tests/acceptance-explorer-filter.test.mjs`, `tests/diagnostics-bundle.test.mjs`, `tests/scan-history.test.mjs`, `tests/fixtures/command-matrix.json`, `tests/gui/mock-server.mjs`, `tests/integration/run.mjs`.
- Stage H: `src/scripts/zfsm-files.pl`, `src/include/ZFSMExplorer.php`, `src/include/ZFSMRestore.php`, `src/frontend/ZFSMExplorer.js`, `src/frontend/ZFSMWorkspace.css`, `tests/native-linux/run.py`, `tests/explorer.test.mjs`, `tests/symlink-policy.test.mjs` (new), `tests/integration/run.mjs`, `tests/integration/system.php`, `tests/integration/server.mjs`, `tests/real-zfs/scenarios.php`, `docs/SYMLINK_SECURITY.md` (new).
- Post-acceptance audit fixes: `src/scripts/zfsm-files.pl` (Zip Slip path validation, target backslash/drive/special rejection, chain-link syntax validation at every hop), `src/include/ZFSMHelpers.php` (separate stderr capture), `src/include/ZFSMProtection.php` + `src/include/ZFSMSyncoid.php` (SSH probes separate stderr), `src/include/ZFSMExplorer.php` (PHP target validation alignment), `tests/symlink-policy.test.mjs`, `tests/native-linux/run.py` (adversarial symlink tests + separate-process regression), `tests/real-zfs/scenarios.php` (real Zvol + hardened symlink checks), docs (`SYMLINK_SECURITY.md`, `TESTING.md`, this report).
- Docs/evidence: `docs/IMPROVEMENT_AUDIT.md`, `docs/FEATURE_ROADMAP.md`, `docs/UI_MOCKUPS.md`, `docs/SYMLINK_SECURITY.md`, `docs/TESTING.md`, `docs/FINAL_ENGINEERING_REPORT.md`, `README.md`, `README.ru.md`, `docs/images/*` (18 screenshots + manifest).
- Local ignored visual evidence: `artifacts/visual/2026-12-25/` (18 demo PNGs + manifest), `artifacts/visual/2026-12-25-zvol/screenshots/` (`volume-properties.png`, `volume-resize-review.png` and integration captures), and `symlink-restore-review.png` from integration.

No changes to `VERSION`, `CHANGELOG.md`, `plugin/*.plg`, `zfs-director.xml`, release tooling, installer scripts, settings schema, job/audit record schemas or existing user state.

## 5. Architecture changes

- No migration/schema break. New `ZFSMCompatibility.php` include loaded by `ZFSMOperations.php`.
- New read-only endpoint commands `compatreport` and `diagnosticsbundle` (registry kind read, lock none).
- Zvol create/resize reuses the existing operation/config lock, GUID identity guard, signed preview mechanism (`previewspaceproperty` → `editdatasetproperty`) and readback pattern; shrink requires Destructive Mode.
- Scan history is a bounded per-pool JSON file under the existing monitor state directory (`scan-history-<pool>.json`), written only by the monitor on changed non-idle observed scan states, read-only from diagnostics; corrupt/unreadable returns Unknown without touching current diagnostics.
- Frontend additions reuse existing dialog/card/button styles; no new CSS framework; mock/evidence updated to match.
- Post-acceptance hardening: ZIP entry names are validated separately (`safe_zip_path`) from Linux restore names; symbolic-link targets are syntax-checked at every chain hop and target special files are refused; remote SSH probes capture stderr separately from stdout via a bounded concurrent pipe (64 MiB stdout cap, 64 KiB stderr cap, EINTR-safe, bounded post-exit drain, no temp file) while retaining stderr in output on failure. No new feature surface was added.
- Stage H keeps symlink handling inside the existing helper/plan/signed-preview/journal pipeline: symlinks are recorded as `link_target` entries, previews carry `links`/`symlinks`, restore journals optionally record `symlinks`, and publication moves links themselves through `renameat2`; ZIP uses standard Info-ZIP symlink attributes. No schema migration; old manifests without `links` are normalized as empty.

## 6. Stage acceptance

| Stage | Gates | Result |
| --- | --- | --- |
| A | Unit tests, worker review, privacy, native suite (run before B–G) | Accepted (backend hardening); documented 90-day policy. |
| B | Mockup recorded (`docs/UI_MOCKUPS.md`), unit/GUI tests, integration run, screenshot inspection | Accepted; `tests/ui.test.mjs` section/plain/hostile/return-to-data cases pass; `docs/images/pool-status.png` inspected. |
| C | Backend/UI tests, integration scenario, independent reviewer, screenshot inspection | Accepted after review fixes; `tests/volume-management.test.mjs` 4 pass; integration 30 scenarios pass; `volume-resize-review.png` inspected. |
| D | PHP-WASM validation test; no UI change | Accepted; 255 allowed to lookup, 256/1024/1025 rejected with zero ZFS/helper calls. |
| E/F | PHP tests, integration scenario, UI card, screenshots | Accepted; Settings card inspected; compatibility/bundle endpoint tested; `tests/diagnostics-bundle.test.mjs` pass. |
| F/G | PHP tests, JSDOM render test, unit suite, monitor integration untouched/checked | Accepted; `tests/scan-history.test.mjs` pass; corrupt history Unknown. |
| H | Policy + mockup recorded; native helper tests, PHP validation tests, JSDOM UI tests, integration scenario + screenshot, real-ZFS scenario | Accepted; native symlink tests PASS, `tests/symlink-policy.test.mjs` PASS, explorer safe-link tests PASS, integration 31/31 PASS. |
| H audit | Independent adversarial security review; new negative tests; real-ZFS hardening tests; visual acceptance artifacts | **PASS after fixes** — see §7.3, §8, §9, §10; all BLOCKER/HIGH findings fixed; real OpenZFS 2.3.9 `scenarios.php` 11/11 PASS; 68 synthetic screenshots at 1440×900/1280×800/390×844 inspected with manifest. |
| Full acceptance | `npm run test:all` final audit run | **PASS** — see §8 for exact final counts after the audit. |

## 7. Independent review findings and resolutions

Reviewer model: `pi/opencode-go/deepseek-v4.1-flash` (per user instruction); Stage B+C review completed and returned findings. Stage D–G review launched on the same model; see §7.1.

### 7.1 Stage B+C reviewer findings (all addressed)

1. **Medium — shrink not gated by Destructive Mode.** Fixed in backend
   `zfsmCommitVolumeSize` (defaults to 0 when config absent, returns failure
   `Destructive Mode is disabled ... shrinking a volume requires it`) and frontend
   `reviewMutation` (refuses to open confirmation while `destructive_mode != 1`).
   Tests: `shrinkDisabled`/`shrinkAllowed` PHP cases and disabled-mode UI test.
2. **Medium — mounted-consumer detection incomplete/fail-open.** Fixed in
   `zfsmVolumeSizeScope`: uses IO `realpath` abstraction, detects `/dev/zvol/<name>`,
   canonical `/dev/zdN` and partition aliases `/dev/zdNpM`; treats unreadable/malformed
   mount table or unknown device identity as unknown consumer state, blocking shrink
   and warning growth. Added mounted-partition and unknown-mount tests.
3. **Low — unreachable `Blocked:` UI branch.** Removed dead rendering; blocked preview
   is refused with `Volume size preview failed: <blocker>` before confirmation; docs
   `UI_MOCKUPS.md` corrected.
4. **Low — non-string `volblocksize` silently dropped.** Now throws
   `Volume block size must be a string.` for non-strings in `cleanZFSCreateDatasetParams`;
   test rejection count covers it.
5. **Low — missing negative coverage.** Added readback rejections (type/guid/block-size
   mismatch and failed command), destructive-mode disabled/allowed shrink commit,
   replay consumption, mounted partition, mount-table unknown, blocked UI preview,
   destructive-mode-off UI, and topology return-to-data tests.
6. **Docs/evidence findings.** Manifest recaptured after all frontend changes (privacy
   pass); audit/roadmap/UI_MOCKUPS contradictions fixed; this report updated.

### 7.2 Stage D–G independent review (`pi/opencode-go/deepseek-v4.1-flash`)

Reviewer returned 2 findings, both fixed before commit:
1. **Low — plugin version path wrong.** `src/VERSION` does not exist in the source
   tree or the runtime package layout. Fixed `zfsmCompatPluginVersion()` to read the
   packaged plugin root `release.json` (`dirname(__DIR__).'/release.json'`) and fall
   back to repository `VERSION` (`dirname(__DIR__,2).'/VERSION'`); test writes
   `/app/src/release.json` and asserts the reported version.
2. **Medium — bundle embedded nested raw native fields.** `status`/`information`/`scan`/
   `trim`/`capacity`/`maintenance` previously passed through raw, including `text`
   fields from `ZFSMPoolDiagnostics.php`. Fixed `zfsmDiagnosticBundle` to allowlist
   `status` fields (`state`, `rows`, `errors`) and `information` fields (`columns`,
   `rows`) and recursively sanitize values while dropping `text`/`raw`/`output` keys
   (300-char string cap, 500-item array cap, depth 8). Added regression test with an
   unparsed raw path marker and raw scan text in a pool fixture; both absent from the
   bundle while structure/health remains.

Scanner result: no remaining blocking/high finding after these fixes; own review of
the same diff found no other actionable defect.

### 7.3 Independent Stage H + full-diff adversarial review

The post-acceptance audit used an independent read-only delegated reviewer
(`pi/opencode-go/deepseek-v4.1-flash`, thinking max) on the full diff from baseline
`7bef951^` plus the uncommitted audit changes. The reviewer did not edit files and
returned findings; all BLOCKER/HIGH findings were fixed and covered by tests:

1. **HIGH — Windows-normalized Zip Slip names (`safe_zip_path`, `link_target_syntax`).**
   Linux names like `.. ` (two dots plus trailing space), `trail.`, `CON`, `colon:stream`
   passed backslash/drive checks and could normalize to `../` or device/ADS names on
   Windows extractors. Fixed with `safe_component_name`: rejects control characters,
   `< > : " | ? *`, components ending in dot/space, and reserved device names for both
   ZIP paths and symlink targets at every hop; PHP validator mirrors target rules.
   Native tests (`symlink_adversarial`), PHP tests and real-ZFS scenario fixtures cover
   these names; no archive or link is emitted for them.
2. **MEDIUM — separate-stderr temp file was unbounded/leak-prone.** Replaced the
   temporary stderr file with a concurrently drained pipe: stdout capped 64 MiB, stderr
   capped 64 KiB, both read via nonblocking `stream_select`, no temp file. Native
   `separate_process_error` now also checks a 200 KB stderr failure is truncated to
   65536 bytes and still returns exit code; real `protection-ssh` 3/3 passes.
3. **MEDIUM — Zvol container/other-namespace consumers not visible.** Accepted as a
   documented residual safety limitation (§15): libvirt definitions and host mountinfo
   are checked, but container-local device mounts/raw opens outside the host namespace
   remain unknown; shrink still requires Destructive Mode and explicit review. No new
   feature was added.
4. **LOW — symlink chain limit off by one (41 links accepted).** Fixed by counting the
   selected link as hop 1; policy is now at most 40 total resolutions including the
   initial link. Native tests: 40-link chain allowed, 41-link chain refused; PHP/manifest
   docs aligned.
5. **LOW — test/doc gaps.** Removed silently skipped `up-link` root assertion (it is
   asserted under `folder/subdir`); corrected report wording that PHP wrapper negative
   creation is not a direct native `zfs create`; added coverage for Windows-normalized
   names and huge stderr bound.

Reviewer also verified the Stage C create/resize core, signed preview/shrink gate,
toctou/publication/archive checks, special-target refusal and SSH stderr fix with no
other blocking defect. Final reviewer state: no unresolved BLOCKER/HIGH; MEDIUM residual
risk documented; LOW fixes re-tested by native/PHP suites and real-ZFS scenarios.

### 7.4 Pre-close branch check after `63d813a`

The user-requested pre-close audit found and fixed:

1. **HIGH — Windows filter leaked into local Linux restore (BH-26).** `63d813a`
   applied `safe_component_name` to `safe_link_target` and mirrored it in PHP
   `zfsmValidateLinkTargetPath`, so valid Linux symlink targets containing `:`,
   trailing dot/space, `< >`, reserved Windows names or literal backslash were
   unavailable/refused during local restore (e.g. `2026-12-25T15:00:00.log`, `trail.`,
   `conn:stream`, `back\slash.txt`). Fixed by splitting policies:
   - local Linux restore keeps POSIX/path-safety only (`safe_link_target`,
     `link_target_syntax`, PHP validator): NUL/invalid UTF-8, length, absolute,
     root escape, cycle, 40-total-resolution limit, reserved metadata paths, special
     targets and destination type mismatches remain refused;
   - ZIP adds Windows rules separately (`safe_zip_path` for entry names and
     `safe_zip_link_target` for symlink target strings); local restore never calls them.
   Native `symlink_adversarial` now restores colon/trailing-dot/backslash targets
   locally and then proves the same links fail ZIP preparation; real OpenZFS
   `scenarios.php` does the same on real ZFS (`colon-target`, `trailing-target`,
   `backslash-target`). PHP tests assert the local validator accepts those POSIX
   names while still refusing absolute/escape/reserved targets.
2. **MEDIUM/LOW — concurrent pipe-reader checks (BH-27).** `runProcess(...,
   separateError=true)` already drained stderr beyond the 64 KiB cap without stopping
   reads (no deadlock) and threw on stdout beyond 64 MiB instead of returning truncated
   success. Error handling was made explicit: non-inventory overflow returns
   `code=1004, output='Process stdout exceeded the supported size; output rejected'`;
   inventory overflow throws `ZFS inventory output exceeds the supported size; output
   rejected`. Native `separate_process_error` now proves a child writing 300 KB stderr
   plus valid stdout completes with exit 0 and full stdout, a 64 MiB+1024 byte stdout
   child returns the explicit error (not partial stdout), and the same overflow under
   an inventory deadline throws the explicit truncation error.
3. **STALE VM rerun closed.** After the split/pipe fixes, the nested OrbStack
   real-ZFS VM was recreated and rerun: `scenarios.php` 11/11 PASS, `protection.php`
   8/8 PASS, `protection-ssh.php` 3/3 PASS (evidence
   `artifacts/real-zfs-branch-2026-12-25/`). `protection.php` is no longer taken from
   a pre-`63d813a` run.

### 7.5 Gemini Neon full-branch review, Bug Hunter, and re-check (post-`202f687`)

An independent full-branch review, an independent adversarial Bug Hunter pass, and a
verification re-check were run on `antigravity/gemini-4-neon` (high effort, read-only)
over `a96f762..working-tree`. All confirmed BLOCKER/HIGH/MEDIUM/LOW findings were
fixed and covered by regression tests:

1. **HIGH — Active scan history wrote to `/boot` flash every 60 s and evicted history (BH-28).**
   `zfsmRecordScanHistory` previously fingerprinted full multi-line `$scan['text']`,
   which changes byte/rate/ETA counters on every 60-second monitor poll. Fixed in
   `src/include/ZFSMMaintenance.php` by fingerprinting active states
   (`running`/`paused`/`resilvering`) on the stable header line using `zfsmParsePoolScan`
   precedence (`resilver > error scrub > scrub`), validating stored entries (including
   `kind`/`repaired`/`percent` keys, finite `0..100` percent rejecting `"1e309"` → `INF`,
   control bytes, UTF-8-safe `zfsmAlertTextCut`, dangling symlink refusal).
2. **HIGH — Confirmed VM consumers dropped on Zvol grow & shrink blocked by file-backed VMs (BH-29).**
   `zfsmVolumeSizeScope` previously read `$vm['entries']` only when `$vm['status'] === 'known'`,
   silently dropping matched VM blockers on grow whenever any unrelated disk made status
   `unknown`; `zfsmUsageZvolReference` also missed Zvol partitions and symlinks outside `/dev/`,
   and counted ordinary `.img`/`.iso` regular files as unresolved. Fixed in
   `src/include/ZFSMQuotas.php`, `src/include/ZFSMUsage.php`, and
   `src/include/ZFSMUsageOwnership.php`: confirmed VM entries always block grow/shrink,
   Zvol partitions (`-partN`/`zdNpM`) and symlinks to `/dev/zvol/...` match as block devices,
   regular files outside `/dev/` return definite non-match (`false`), and unmatched `/dev/*`
   devices remain `null` (preserving `tests/usage-ownership.php`).
3. **HIGH — Diagnostic bundle leaked private paths & raw CLI output (BH-30).**
   `zfsmDiagnosticBundle` previously passed `zfsmAuditPage` entries verbatim (exposing
   `fields.directory`/`newname`/`succeeded[]`/`failed[]` paths), raw `zpool` failure messages,
   `Permanent errors` file lists, `was /mnt/...` file-vdev notes, and `altroot` paths, and
   unset its 12 s deadline before the pool loop. Fixed in `src/include/ZFSMCompatibility.php`:
   structural audit summary projection (`succeeded_count`/`failed_count`, no paths),
   path/CLI redaction including paths with spaces in `altroot` and `was /mnt/...`, computed
   `capacity`, and shared 12 s deadline wrapping the entire pool loop.
4. **MEDIUM — Mount/holder/swap consumer gaps & create confirmation UI (BH-31/BH-32).**
   `zfsmVolumeSizeScope` now resolves `realpath($source)` for any `/dev/*` mount source,
   uses strict `-part[0-9]+`/`p[0-9]+` regexes (preventing `vol-party` false positives),
   checks `/sys/block/<zdN>/holders` (+ partition holders) and `/proc/swaps`, and checks
   `can_proceed` + `destructive_mode` before consuming the one-use preview token; create
   validation enforces `volsize % volblocksize === 0`; `ZFSMForms.js` skips `control.disabled`
   so hidden fields of the inactive type no longer appear in the create confirmation `<dl>`.
5. **MEDIUM — Symlink regular-file intermediate & concurrent pipe-reader hardening (BH-33/BH-34).**
   `safe_link_target` tracks `$non_dir_depth` so symlinks through regular files (`notes.txt/sub`)
   do not throw misleading `Destination contains a link or non-folder` errors while preserving
   escape/reserved/special/chain checks. `runProcess(..., true)` closes empty stdin before
   `stream_select`, retries `EINTR`, adds `+2.5 s` grace over `/usr/bin/timeout`, preserves
   real exit code & stderr on early `EPIPE`, uses bounded `stream_select` post-exit drain, and
   guards `isset($pipes[1])` after stdout EOF (verified under PHP warning-to-exception handler).

## 8. Test results

Commands run 2026-12-25 with Node 24.24.0, Python 3, PHP-WASM 8.3, Chrome 159.0.8154.113.
Status vocabulary below is exact: `PASS`, `FAIL`, `BLOCKED`, `NOT_RUN`.

| Command | Status | Result |
| --- | --- | --- |
| `npm test` (post-review final rerun) | PASS | **774 / 774** (80.1 s; includes audit 3, ui 20, volume 4, diagnostics 4, scan 2, symlink policy, filter tests, all existing) |
| `npm run test:all` (full suite after review/BH fixes) | PASS | **46 passed, 0 known failures, 0 unexpected failures**, 421.9 s; unit 774/774, integration 31/31, installer 24 tests OK, release-script 5 OK |
| `node tests/integration/run.mjs` (post-recheck rerun) | PASS | **31 / 31 scenarios**, 0 page errors |
| `npm run test:gui-policy` (post-recheck rerun) | PASS | **1 / 1** |
| `npm run test:analysis` (post-recheck rerun) | PASS | **8 checks, 0 failures** |
| `node --test tests/symlink-policy.test.mjs` | PASS | 1 / 1 (3 PHP checks: local POSIX policy accepts colon/backslash/trailing-dot targets, rejects escapes/absolute/reserved) |
| `node --test tests/explorer.test.mjs` | PASS | 26 / 26 |
| `node --test tests/volume-management.test.mjs` | PASS | 4 / 4 (includes mixed-VM, partition-VM, file-VM, `/dev/block/*`, DM holders, swap, prefix non-match, disabled confirm fields) |
| `node --test tests/diagnostics-bundle.test.mjs` | PASS | 4 / 4 (includes audit path stripping, `altroot`/space path redaction, `capacity`) |
| `node --test tests/scan-history.test.mjs` | PASS | 2 / 2 (includes progress dedup, `resilver > scrub` precedence, `"1e309"`/`INF`, missing `kind`, UTF-8, dangling symlink) |
| `node --test tests/acceptance-explorer-filter.test.mjs` | PASS | 2 / 2 |
| `python3 -B tests/installer.test.py` | PASS | **24 tests OK** |
| `npm run test:native` (post-recheck final rerun) | PASS | **29 / 29 top-level PASS**, `failed: 0` (includes regular-file symlink intermediate, immediate EOF, early `EPIPE`, strict warning-to-exception post-exit drain) |
| `python3 tools/check-release.py` | PASS | **435 files, 0 violations** |
| `python3 tools/release.py --check-version` | PASS | Version literals match `2026.12.23.2` |
| Real OpenZFS 2.3.9 nested OrbStack VM — `scenarios.php` / `protection.php` / `protection-ssh.php` | PASS (pre-§7.5, NOT_RERUN after §7.5) | **11/11**, **8/8**, **3/3 PASS** at `9020b58` (`artifacts/real-zfs-branch-2026-12-25/`); not re-run in disposable VM after §7.5 PHP hardening |
| Full `tests/real-zfs/setup.sh` in nested TCG VM | FAIL | Nested QEMU terminated under 4-CPU/4GB TCG during 10k-snapshot `capture` (`Connection closed by remote host`); see §9.1/§15. Environment failure, not hidden. |
| Real Unraid 7.3.3 / OpenZFS 2.4.4 host | NOT_RUN | No production server access; independent real hardware validation remains required. |

## 9. Native integration results

Post-audit run in disposable `zfsm-native-tests:arm64` container: **29/29 top-level PASS**
(`failed: 0`), environment PHP 8.3.6, Perl v5.38.2, rsync 3.2.8, Linux 7.2.12-orbstack
aarch64. Existing coverage includes openat2 traversal/symlink refusal, ZIP integrity/
streaming, restore selection/root drift/ENOSPC/read-only/concurrent publication,
80-process flock, audit pagination, worker kill/restart/stop, protection locks,
operation-lock owner, pipe limits and settings lock. Added in the audit:
- `symlink_policy`: safe internal/dangling links restored, ZIP Unix symlink entries,
  absolute/escape/chain/cycle/FIFO refusal, overwrite retention, changed-destination
  and type-mismatch refusal.
- `symlink_adversarial`: Zip Slip names (`back\slash.txt`, `C:/evil.txt`) and
  Windows-normalized names (`.. /evil.txt`, `trail.`, `CON`, `colon:stream`), symlink
  to FIFO, 40 total symlink resolutions allowed vs 41 refused (initial link counted),
  chained backslash target, trailing-dot/colon targets, symlink path traversal refusal
  (`fileinfo`/`download`/`list`), `up-link` assertion under `folder/subdir`, source
  mutation after signed plan, source mutation while archive paused at `compressing`
  (no ZIP published), kill after first symlink publication (retained old link, retry
  refused), ZIP ENOSPC with a symlink entry (partial cache only, cleanup works).
- `separate_process_error`: successful command with shell warning on stderr keeps pure
  stdout; failing command returns stdout+stderr and nonzero code; a 200 KB stderr
  failure is truncated to the 64 KiB cap with exit code preserved; 300 KB stderr plus
  valid stdout drains without deadlock and returns full stdout; 64 MiB+ stdout returns
  explicit overflow error (not truncated success); inventory-deadline overflow throws
  explicit truncation rejection.
Two pre-existing directory-stand skips (device-node/SGID fixture) remain reported.

### 9.1 Post-audit real-ZFS verification (nested OrbStack VM)

Environment: OrbStack machine `zfsm-real-zfs` (Ubuntu 26.04 arm64, no host ZFS module/KVM)
ran a nested QEMU TCG Debian 13 arm64 VM (kernel `6.12.122+deb13-arm64`, OpenZFS
`zfs-2.3.9` / `zfs-kmod-2.3.9`, PHP 8.4.29, rsync 3.5.0, libvirt/QEMU installed for real
consumer metadata, marker `/etc/zfsm-disposable-vm`). Production Unraid server was not
contacted.

**Real Zvol tests added to `tests/real-zfs/scenarios.php` and run against real ZFS**
(`artifacts/real-zfs-audit-2026-12-25/scenarios.json` and final post-split rerun
`artifacts/real-zfs-branch-2026-12-25/scenarios.json`, **11/11 PASS**):
- Create sparse Zvol with `-V 32M -b 16K -s`, assert native `type=volume`,
  `volsize=33554432`, `volblocksize=16384`, `refreservation=0`, compression `lz4`,
  GUID/geometry readback via `zfsmVolumeGeometry`; create thick `-V 16M`, assert
  `volsize=16777216` and native `refreservation=18874368` (ZFS overhead, not equal-size).
- Reject invalid volume options before native create (`1K/16K`, zero, bad block size,
  non-string block size, plugin wrapper call with 1024/16384) and assert no dataset is
  created; native `zfs create` itself is not reached for invalid options.
- Grow 32M → 64M through `previewspaceproperty` scope + preview + `zfsmCommitVolumeSize`
  and assert real native `volsize=67108864` and replay refusal.
- Real mounted consumer: `mkfs.ext4 /dev/zvol/...`, `mount`; scope blocked with
  `Mounted block device: /dev/zd32 at .../zvol-mount`.
- Real VM consumer: `virsh define` inactive libvirt domain with block disk source
  `/dev/zvol/...`; scope blocked with `VM disk uses this volume: zfsm-zvol-consumer`;
  domain undefined in `finally`.
- Shrink 64M → 32M: with `destructive_mode=0` backend returns exact Destructive Mode
  refusal and native size stays 64M; with `destructive_mode=1` succeeds and native
  `volsize=33554432`; replay refused.

**Real symlink tests** (same `scenarios.php` run): safe link restore, safe chain
(`chain-safe-link -> internal-link`), dangling link, refusing absolute/escape/chain/
cycle/special-target links (`link-to-fifo`, `backslash-target`, `cycle-a`), ZIP Unix
symlink entries, overwrite retention of old symlink, Zip Slip paths refused, hard-linked
folder deletion path unchanged. Final post-split nested-VM rerun:
`protection.php` **8/8 PASS**, `protection-ssh.php` **3/3 PASS**, `scenarios.php`
**11/11 PASS** (`artifacts/real-zfs-branch-2026-12-25/vm-run.log`); the earlier
`protection.php` 8/8 was pre-`63d813a` and is superseded by this rerun.

**Full `tests/real-zfs/setup.sh` in the nested TCG environment: FAIL (environment/runtime
limit, recorded in `artifacts/real-zfs-audit-2026-12-25/setup-final-failure.log`).**
The first 2-vCPU run completed `protection.php` (8/8) and `scenarios.php` (8/8 then; now
11/11), while `real-zfs-capture.php` failed the fixed 45s inventory budget on 10k
snapshots and `protection-ssh.php` failed before the stderr fix. After the fix on the
4-vCPU/4GB nested VM, `scenarios.php` passed 11/11 and `protection-ssh.php` passed 3/3;
the final full `setup.sh` run died during `capture` when the nested QEMU process was
killed by the host/orbstack resource limit (`Connection closed by remote host`), so the
full setup exit status is `FAIL` (not claimed PASS). Existing OpenZFS 2.4.1/2.2.2 fixture
JSONs were not regenerated.

### 9.2 `protection-ssh` readback failure root cause

Evidence saved in `artifacts/real-zfs-audit-2026-12-25/protection-ssh-root-cause.md`.
Root cause: old `runProcess()` redirected stderr to stdout (`2 => redirect 1`). In the
nested VM every non-interactive bash prints `bash: warning: setlocale: LC_ALL: cannot
change locale (en_US.UTF-8)` on stderr even when `ssh ... zfs list ...` exits 0. The
merged output began with that one-column line; `zfsmSyncoidInventory()` requires five
tab-separated columns and threw `Malformed replication inventory.`; `zfsmSyncoidExecute()`
caught it and reported `outcome=unknown, verified=false, reason="Process ended, but
receiver readback failed..."`. Exact captured split: stdout had valid ZFS rows, stderr
had the warning line. This was a real robustness defect (not a Stage H regression):
fixed by bounded concurrent pipe stderr capture in `runProcess(..., true)` used by
remote SSH probes in `zfsmSyncoidCall()`: stdout cap 64 MiB, stderr cap 64 KiB, no
temp file; stderr discarded on success and appended (bounded) on nonzero exit.
Regression test `separate_process_error` PASS (including 200 KB stderr cap); real VM
`protection-ssh.php` 3/3 PASS after final pipe rewrite.

## 10. Headless screenshot coverage

- `docs/images/`: **18 screenshots + manifest** after recapture; source hashes match
  current frontend. Audit restored `theme-gray.png` to its baseline bytes (removing a
  nondeterministic 2-byte recapture diff) and kept only intentional updates:
  `pool-status.png` added, `settings.png` and `restore-review.png` recaptured for new UI,
  `manifest.json` updated. No images were deleted or unrelated files touched.
- **Phase 6 audit artifacts:** `artifacts/visual/stage-h-audit/` contains **68 PNG
  screenshots**, `manifest.json` (schema, synthetic provenance, source commit/dirty,
  frontend source hashes, Playwright Chromium version, per-image route/viewport/theme/
  state/captured_at/sha256/bytes/overflow flag), `capture.mjs`, and contact sheets
  (`sheets/sheet-01..12.jpg`). Captured viewports: desktop **1440×900**, compact
  **1280×800**, mobile **390×844**; themes dark/gray/light/azure/auto; zero browser
  errors and zero horizontal document overflow (`overflow:false` on every record).
  Screens: Overview, Pool Status (with vdev sections), Dataset Overview, Properties,
  Snapshots, File Manager, Restore review, Policies, Replication, Jobs, Settings across
  all three viewports. Dialogs: Create dataset, Create Zvol, Destroy dataset preview,
  Replication wizard, Snapshot policy editor, Rollback snapshot across viewports.
  States: loading workspace, loading jobs, empty File Manager, symlink policy
  (safe/unsupported/special) desktop+mobile, Settings not installed, compatibility
  error, pool warning, pool error, Jobs active/running, needs-attention (failed +
  interrupted/recovery required), completed (incl. completed with warnings), mobile Jobs.
- **Visual inspection performed:** all 12 contact sheets inspected plus full-resolution
  key images (`59-state-symlink-listing.png`, `62-state-pool-warning.png`,
  `63-state-pool-error.png`, `64/65/66` Jobs states, `28-pool-status.png` mobile,
  `68-state-symlink-listing-mobile.png`, `13` light theme, `56/57` loading states, `60/61`
  Settings states) via image viewer. No clipping/overlap/critical defect found; mobile
  Pool Status uses intended horizontal scroll within `.zfsm-table-wrap` (min-width
  560px) without page overflow. Screenshots are synthetic demo/intercepted-state evidence,
  not real Unraid screens.
- Earlier `artifacts/visual/2026-12-25/` (18 demo PNGs + manifest) and
  `artifacts/visual/2026-12-25-zvol/screenshots/` (41 integration captures incl.
  `volume-properties.png`, `volume-resize-review.png`) remain; `symlink-restore-review.png`
  is in `artifacts/visual/2026-12-25-symlink/screenshots/`.
- **Visual acceptance status:** `PASS` for the captured synthetic acceptance matrix in
  `artifacts/visual/stage-h-audit/`; real-Unraid visual review remains `NOT_RUN` because
  no production server access was used.

## 11. Visual analysis and scores

Audit captures at 1440×900 / 1280×800 / 390×844 were inspected as contact sheets and
full-resolution key images (listed in §10). Layout, theme contrast, tables, dialogs,
mobile full-screen dialogs, loading/empty/error/warning states, pool vdev groups,
symlink badges, job state cards and Settings compatibility card are readable and
aligned. No critical visual defect was found; all 68 captures have `overflow:false`
and zero console errors.

| Criterion | Score (audit captures) | Notes |
|---|---:|---|
| Layout correctness | 4/5 | Cards/tables/dialogs align cleanly at desktop/compact/mobile; no overlap/clipping. |
| Consistency | 4/5 | New buttons/cards/table rows reuse existing tokens; badges consistent across themes. |
| Readability | 4/5 | Technical values and paths readable; mobile Pool Status requires horizontal scroll inside table wrapper (intended, page does not overflow). |
| Responsive behavior | 4/5 | All three required viewports captured; mobile dialogs fit/scroll; page overflow false. |
| Interaction clarity | 4/5 | Review/confirmation states and disabled/destructive actions clearly labelled; rollback/create/delete dialogs inspected. |
| Technical information accuracy | 5/5 | Values come from demo/intercepted fixtures or real backend responses; Unknown states shown explicitly; no fabricated progress/health. |

Residual UX observations are non-critical: mobile nav shows a subset of sections at
once (existing design); long ZFS reason text wraps inside status banners; synthetic
data intentionally has a fixed date/time.

## 12. Final full-branch review

- Full diff from baseline `7bef951^` (a96f762) through this audit was re-read, including
  `bb91532` (Stage C Zvol), `da2ec88` (Stage H symlinks), and the uncommitted audit
  fixes/added tests. `git diff --stat 7bef951^..HEAD` after final commits is recorded in
  §18 (48+ files at Stage H; audit adds hardening/test/doc lines).
- Architecture preserved: no duplicate restore/ZIP/Syncoid implementations; no dead
  code introduced; helper boundaries remain PHP preview/validation -> Perl confined
  helper -> worker/journal. New audit code is limited to existing files and one
  regression test/doc.
- Security/data-integrity findings from this audit are tracked as BH-16…BH-22 below
  and fixed with negative tests; no BLOCKER/HIGH remains open in the reviewed diff.
- Process deviations found and recorded (not hidden): Stage E (compatibility report)
  was implemented together with Stage F (diagnostic bundle) under Stage E/F; commit
  `e9cfd43` merged D–G (filter validation, compatibility, bundle, scan history) in one
  commit, violating the rule against combining unrelated stages. History was not
  rewritten (local-only repo, no push); mapping is documented in §13.1.
- Remaining deferred scope: special files (FIFOs/sockets/devices) intentionally refused;
  real Unraid 7.3.3/OpenZFS 2.4.4 host verification and full real-ZFS fixture recapture
  pending (`NOT_RUN`/nested capture failed under TCG).

## 13. Bug Hunter findings (adversarial pass)

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| BH-1 | MEDIUM | Volume shrink bypassed Destructive Mode | Fixed backend+frontend+tests. |
| BH-2 | MEDIUM | Mount consumer detection missed partitions and treated unreadable mountinfo as empty | Fixed with `/dev/zdNpM` alias matching and unknown-blocking; tests added. |
| BH-3 | LOW | Dead Blocked UI rendering / doc mismatch | Removed and docs aligned. |
| BH-4 | LOW | Non-string `volblocksize` silently ignored | Rejected explicitly; test added. |
| BH-5 | LOW | Negative coverage gaps (readback variants, blocked/stale preview, mount consumer, shrink mode, topology return-to-data) | Added tests. |
| BH-6 | INFO | Unbounded audit logs | Fixed Stage A (90-day retention). |
| BH-7 | INFO | Symlink restore was explicit refusal | Implemented Stage H for safe relative links only; special files remain refused (`docs/SYMLINK_SECURITY.md`). |
| BH-8 | INFO | Audit retention policy fixed at 90 days; worker must run; no UI setting | Documented limitation. |
| BH-9 | INFO | `zfsmScanHistory` observed only at monitor 60 s polls; short scans may appear only as finished | UI explicitly says observation times, not complete native history. |
| BH-10 | INFO | Compatibility report relies on `zfs version`, `/etc/unraid-version`; unavailable → Unknown | Fail-closed Unknown verified in tests. |
| BH-11 | LOW | Plugin version read `src/VERSION` which does not exist in package/repo | Fixed to `release.json` + repo `VERSION` fallback; test added. |
| BH-12 | MEDIUM | Bundle included raw nested native `status`/`information`/`scan` data and raw `text` fields | Fixed allowlist + recursive sanitize rejecting `text`/`raw`/`output`; regression test added. |
| BH-13 | INFO | Symlink policy allows relative internal targets; pre-existing destination links can be resolved later by OS | Explicitly documented residual risk; review lists targets, publication never follows links, new-folder restore avoids it. |
| BH-14 | LOW | Older restore manifests without `links` would fail freshness compare | Normalized missing `links` to `[]` in `restore()`; native suite passes. |
| BH-15 | INFO | Special files still not restorable/ZIP'd | Deliberate refusal maintained; no silent skip in selected folders. |
| BH-16 | HIGH | Remote SSH ZFS readback merged shell stderr warnings into stdout; `bash: warning: setlocale...` line caused `Malformed replication inventory`, all remote replication runs ended unknown/readback failed despite exit 0 | Fixed with separate stderr capture for SSH probes (`runProcess(...,true)`, `zfsmProtectionProbe(...,true)`, `zfsmSyncoidCall`); regression `separate_process_error` PASS; real VM `protection-ssh.php` 3/3 PASS. Root cause/evidence §9.2. |
| BH-17 | HIGH | ZIP entry names could contain Windows backslash separators or drive prefixes on Linux filenames, enabling Zip Slip on Windows extractors (e.g. file `back\slash.txt`, dir `C:`/`evil.txt`) | Fixed `safe_zip_path` in `zfsm-files.pl` before archive traversal/write; native `symlink_adversarial` verifies archive rejection with no ZIP; real ZFS scenario refuses both names. |
| BH-18 | MEDIUM | Symlink target validation initially accepted backslash/drive-prefix/Windows-normalized/device/colon names and only checked initial target; first fix then overblocked those valid Linux names during local restore (BH-26) | Final split: local POSIX safety in `safe_link_target`/`link_target_syntax`/PHP for every chain hop; ZIP-only Windows checks in `safe_zip_path`/`safe_zip_link_target`; native/PHP/real-ZFS tests prove local restore accepts valid Linux target names and ZIP refuses them. |
| BH-19 | MEDIUM | Symlink whose resolved target is a special file (FIFO/socket/device) was considered selectable | Fixed `safe_link_target` rejects special target at every resolution step; native (`link-special`) and real ZFS (`link-to-fifo`) refusal tests pass. |
| BH-20 | INFO | 40-hop allowed/41-hop refused boundary was implicit and off by one (initial link not counted); TOCTOU/interruption paths lacked dedicated symlink tests | Fixed initial link counted (40 total allowed, 41 refused); added native tests 40 allowed/41 refused, source mutation after plan and during archive, kill after first symlink publish, ZIP ENOSPC; all PASS. |
| BH-21 | MEDIUM | Stage C Zvol had only unit/WASM simulation tests; plan requires real OpenZFS acceptance | Added real Zvol checks to `tests/real-zfs/scenarios.php` (create `-V/-b/-s`, readback, invalid options, grow, replay refusal, mounted `/dev/zvol` consumer, real libvirt domain consumer, Destructive Mode shrink gate, allowed shrink/readback); ran on OpenZFS 2.3.9 nested VM 11/11 PASS. |
| BH-22 | MEDIUM | Full real-ZFS stand in OrbStack nested TCG is not fully certifiable: first run capture timeout (10k snapshots >45 s) and protection-ssh failed; final 4-vCPU run QEMU was terminated during capture | `protection-ssh` was a real code defect fixed (BH-16) and passes 3/3; `capture` remains failed environment run recorded in `artifacts/real-zfs-audit-2026-12-25/setup-final-failure.log`; existing 2.2.2/2.4.1 fixtures untouched; full setup overall FAIL not claimed PASS. |
| BH-23 | LOW | Stage E was not separately committed and e9cfd43 combined D–G unrelated stages; docs/images/theme-gray.png had unintended 2-byte recapture diff | History not rewritten (local only); process deviation documented §12/§13.1; theme-gray.png restored to baseline bytes and manifest entry updated; docs/images audit shows no unrelated deletion. |
| BH-24 | MEDIUM | Separate-stderr implementation used unbounded temp file in /tmp (tmpfs) and could leak on proc_open throw | Replaced with bounded concurrent pipe capture (stdout 64 MiB, stderr 64 KiB, no temp file); native `separate_process_error` checks 200 KB stderr truncates to 65536 bytes; real protection-ssh 3/3 PASS. |
| BH-25 | LOW | `up-link` assertion was silently skipped at root; report called plugin wrapper negative creation a direct native create | Fixed assertion under `folder/subdir`; report wording corrected; invalid plugin wrapper covers pre-create rejection. |
| BH-26 | HIGH | `63d813a` applied Windows/ZIP component rules to `safe_link_target` and PHP restore validation, blocking valid Linux and local Linux restore targets (`:` ISO timestamps, trailing dot/space, literal backslash, reserved names) | Split local POSIX safety vs ZIP Windows validation; native/PHP/real-ZFS tests verify local restore succeeds and same links fail ZIP; `safe_zip_link_target` added. |
| BH-27 | LOW | Stdout-overflow returned generic transport error and pipe-reader limits lacked explicit regression tests for >64 KiB stderr and >64 MiB stdout | Explicit `Process stdout exceeded...` code 1004 and inventory truncation throw; native tests prove 300 KB stderr drained + valid stdout returned, 64 MiB+ stdout rejected, deadline overflow throws. |
| BH-28 | HIGH | `zfsmRecordScanHistory` fingerprinted live progress text on every 60 s monitor poll (boot-flash wear + 100-entry eviction), lacked `kind`/`repaired`/`percent` validation (`"1e309"` → `INF`), used byte `substr`, and ignored dangling symlinks | Fixed header-only active fingerprint (`resilver > error scrub > scrub`), strict entry validator, UTF-8 `zfsmAlertTextCut`, dangling symlink refusal; regression tests in `tests/scan-history.test.mjs`. |
| BH-29 | HIGH | `zfsmVolumeSizeScope` dropped confirmed VM blockers on grow when `$vm['status'] === 'unknown'`; `zfsmUsageZvolReference` missed Zvol partitions/symlinks outside `/dev/` and marked ordinary `.img`/`.iso` VM disks as unresolved (blocking unused Zvol shrink) | Always collect `$vm['entries']` blockers; match Zvol partitions & symlinks to `/dev/`; return `false` for verified regular files outside `/dev/`; regression tests in `tests/volume-management.test.mjs`. |
| BH-30 | HIGH | `zfsmDiagnosticBundle` leaked audit target paths, raw `zpool` CLI failure text, `Permanent errors` file paths, `altroot` and `was /mnt/...` paths (including spaces), left `capacity: null`, and unset its 12 s deadline before the pool loop | Added structural audit summary allowlist, full path/CLI redaction (incl. spaces), computed `capacity`, shared 12 s deadline; regression tests in `tests/diagnostics-bundle.test.mjs`. |
| BH-31 | MEDIUM | Zvol mount check missed `/dev/block/*` symlinks, `/sys/block/*/holders`, `/proc/swaps`, over-matched `-part` prefixes (`vol-party`), burned preview token on refusal, and create skipped `volsize % volblocksize` | Resolved any `/dev/*` mount source, tightened `-part[0-9]+`/`p[0-9]+` regexes, added holders/swaps checks, checked gates before token consume, added create modulo check; tests in `tests/volume-management.test.mjs`. |
| BH-32 | MEDIUM | Create dataset/Zvol confirmation `<dl>` rendered hidden disabled fields from the inactive object type | Skipped `control.disabled` in `ZFSMForms.js` `reviewMutation()`; test added in `tests/volume-management.test.mjs`. |
| BH-33 | MEDIUM | `safe_link_target` threw misleading `Destination contains a link or non-folder` when traversing through a regular file | Added `$non_dir_depth` tracking in `src/scripts/zfsm-files.pl`; native tests in `tests/native-linux/run.py`. |
| BH-34 | MEDIUM | `runProcess(..., true)` delayed empty-stdin EOF by 100 ms, aborted on `EINTR`, raced `/usr/bin/timeout` kill-after, masked exit code on early `EPIPE`, risked `EAGAIN` truncation/unbounded stderr drain, and hit `Undefined array key 1` when stdout closed before stderr | Closed empty stdin early, added `EINTR` retry, `+2.5 s` timeout grace, EPIPE preservation, bounded `stream_select` drain, and `isset($pipes[1])` guard; native strict-warning tests PASS. |

No BLOCKER or confirmed HIGH finding remains unresolved after fixes. Independent
adversarial review finding status is recorded in §7.3.

### 13.1 History and docs/images audit

- **Stage E:** Stage E was the compatibility report (`P3-COMPAT`), Stage F the
  diagnostic bundle (`P3-BUNDLE`). They were implemented together as "Stage E/F"
  because both added `src/include/ZFSMCompatibility.php`, the same Settings card and
  read-only command tests. The stage table kept E/F combined, so no commit named
  "Stage E" exists; this is a process deviation from independent-stage sequencing.
- **Commit `e9cfd43`:** combined filter validation (D), compatibility/bundle (E/F)
  and observed scan history (G) in one commit. That violated the plan rule against
  combining unrelated tasks in one commit. The code paths are separately tested and
  documented, but the commit history remains combined; it was not rewritten because
  the repository is local-only and preserving reviewable history was safer.
- **`git diff --stat 7bef951^..HEAD`:** exact output is recorded in §18 after final
  commits; at Stage H+audit it contains only intended source/tests/docs and no
  untracked repository clutter. `artifacts/` and `evidence/` are ignored; visual
  acceptance artifacts live under `artifacts/visual/stage-h-audit/` and real-ZFS
  evidence under `artifacts/real-zfs-audit-2026-12-25/`.
- **`docs/images`:** exact `git diff --name-status 7bef951^..HEAD -- docs/images` at
  `9020b58`: `M manifest.json`, `A pool-status.png`, `M restore-review.png`,
  `M settings.png`. No baseline image was deleted or replaced with unrelated content;
  `theme-gray.png` (2-byte nondeterministic recapture diff) was restored to baseline
  and its manifest entry restored while keeping current source hashes. Other docs/images
  files are unchanged.

## 14. Fixed defects

1. Unbounded audit storage on boot flash → 90-day bounded retention sweep (Stage A).
2. Pool Status flattened vdev sections → labelled native section rows (Stage B).
3. Missing Zvol creation/resize workflow → validated creation with `-V/-b/-s`, readback, reviewed resize with consumer checks/readback and Destructive-Mode shrink gate (Stage C).
4. Zvol mount consumer detection gaps/fail-open and unreachable blocker rendering/non-string blocksize → fixed from review (Stage C).
5. Filter validation mismatch 1024 vs 255 → fail-fast validation before lookup (Stage D).
6. Missing compatibility report and support bundle → read-only endpoints + Settings card/download (Stage E/F).
7. Missing observed scrub/resilver history → bounded observed scan history + Pool Status display (Stage G).
8. Remote SSH stderr warning polluted ZFS readback and caused false `unknown` replication outcome → separate stderr capture for SSH probes (BH-16).
9. ZIP Zip Slip names via backslash/drive prefix → `safe_zip_path` refusal and negative tests (BH-17).
10. Symlink target backslash/drive/chained escape gaps and special-file targets → `link_target_syntax` every hop + special target refusal + PHP alignment (BH-18/19).
11. Real-ZFS acceptance missing for Zvol and hardened symlink policy → added real scenarios and ran 11/11 on OpenZFS 2.3.9 (BH-21).
12. Windows ZIP filter overblocked local Linux symlink restore targets in `63d813a` → split local POSIX policy and ZIP-only Windows checks (BH-26).
13. Stdout overflow generic error / missing bounded-pipe regression tests → explicit truncation rejection code 1004 + inventory throw and native tests (BH-27).

## 15. Remaining risks

- **Real Unraid 7.3.3 / OpenZFS 2.4.4 / physical disks remain NOT_RUN.** Zvol and
  symlink behavior is verified locally against OpenZFS 2.3.9 in a disposable nested
  VM, plus unit/WASM/native suites; real Unraid/OpenZFS 2.4.4 argv/readback, consumer
  visibility and hardware behavior may differ.
- **Nested TCG stand limits:** standalone real `scenarios.php` (11/11) and
  `protection-ssh.php` (3/3) pass, but full `setup.sh` `capture` with 10k snapshots was
  too heavy for the nested TCG VM (first timeout; final run nested QEMU killed). This is
  recorded as FAIL for full standalone; it does not invalidate the specific passing
  scenarios, but real fixture capture (2.4.4) remains pending.
- Consumer detection cannot see every raw block consumer outside VM/mountinfo
  (e.g., Docker container-local `--device` mounts or direct `/dev/zdN` opens in another
  namespace, not represented in host mountinfo; `ZFSMUsage` returns container usage as
  unavailable for volumes). Reviewer flagged this MEDIUM residual limitation; real
  mounted `/dev/zvol` and real libvirt domain XML checks pass, shrink still requires
  Destructive Mode + explicit confirmation and is not a hard block against unknown users.
- Symlink residual risk: a policy-approved relative target can later resolve through a
  different pre-existing destination symlink; links are never followed during restore,
  target is disclosed in review, new-folder restore avoids pre-existing links.
- Visual acceptance was performed with synthetic demo/intercepted states (68 images,
  three viewports, five themes); real Unraid screenshots remain NOT_RUN. Known minor
  UX points: mobile Pool Status scrolls horizontally inside its table wrapper; top nav
  shows a subset at 390px (existing design).
- Independent external review of the post-acceptance audit is recorded in §7.3; if the
  delegated reviewer result is unavailable, only the self-audit applies.
- `CHANGELOG.md` and `VERSION` were intentionally not changed (no release assigned).

## 16. Known limitations

- Special files (FIFOs, sockets, device nodes) cannot be restored/ZIP'd; safe relative
  symbolic links are supported under `docs/SYMLINK_SECURITY.md`. Local Linux restore
  accepts valid POSIX target names (colon, trailing dot/space, literal backslash), while
  absolute/escaping/cyclic/special-target links remain refused. ZIP creation applies a
  stricter Windows filter to entry names and symlink targets; such links fail archive
  preparation explicitly. Hardlink/ACL/xattr/sparse preservation still not individually
  asserted on a real host.
- File Manager/restore remains filesystem-only; Zvol is block device (no file manager);
  Zvol resize does not resize filesystems inside it and does not modify consumer data.
- SMB SID quotas unsupported; passphrase encryption only; ACL editor non-recursive.
- Scan history records only observed monitor polls, max 100 entries/pool; not a native
  scrub history database.
- Support bundle is JSON download only; does not package logs or host files.
- Audit retention fixed 90 days; no setting.
- Real Unraid/OpenZFS 2.4.4 compatibility still NOT_RUN; full nested capture FAIL.
- Remote SSH shell startup warnings on stderr are now separated from parsed stdout;
  they are not shown in job output unless the SSH command fails, preserving bounded
  diagnostics without contaminating inventory parsing.

## 17. Release readiness decision

**NOT_READY**

Stages A–H and the post-acceptance audit are implemented and tested locally (unit,
integration, native, real OpenZFS 2.3.9 scenarios), with 68 visually inspected synthetic
screenshots and the independent review recorded in §7.3. The full program is not
release-certified: no real Unraid 7.3.3 / OpenZFS 2.4.4 host run, nested full-ZFS
capture suite FAIL, no release version assigned, and `CHANGELOG.md`/`VERSION` untouched.
No release, tag or push was performed.

## 18. Git state

- Baseline: `a96f76205be5f64e74414b1c3d14d47468038682`
- Stage A + audit/roadmap: `7bef951d692412fbe437775fab7c65acf8c6d9fa`
- Stage A report: `4708478263c85eb709790ced779f9c1518420b60`
- Stage B topology labels: `5a802838376a7a7e8931a8972bb00ab35058cee6`
- Stage C Zvol create/resize: `bb91532501b10c030224f3c506ecfbed634bf24a`
- Stage D–G implementation, tests, README/audit/roadmap/UI edits and recaptured
  evidence: `e9cfd433f7d66f7f648f01d04d5c2a72620f341b` (parent `bb915325...`).
- Stage H implementation/tests/docs: `da2ec88560f9b8c63035de3613812317aa3553b3` (local commit; no remote was
  updated, no tags, no releases, no push, no Unraid production host access).
- Post-acceptance audit implementation/tests/docs: `63d813a8d4a62fa1db9e49f47014a0e16398be4b` (local commit).
- Pre-close branch fixes (Linux vs ZIP symlink policy split, explicit bounded-output
  rejection, regressions): `9020b58dcab9582fd66a5deb0c432670d0b6f3d6` (local commit).
- This report is a docs-only follow-up commit after `9020b58`; no remote was updated.
  The final `HEAD` is this report's docs-only commit; the latest implementation/tests
  commit is `9020b58`.
- Exact `git diff --stat 7bef951^..HEAD` at `9020b58` (before this docs-only report
  update); no files deleted, docs/images only intentional changes (`manifest.json`,
  added `pool-status.png`, updated `restore-review.png`, `settings.png`;
  `theme-gray.png` restored to baseline):

```
 README.md                                 |  11 +
 README.ru.md                              |  11 +
 docs/FEATURE_ROADMAP.md                   | 283 ++++++++++++++
 docs/FINAL_ENGINEERING_REPORT.md          | 626 ++++++++++++++++++++++++++++++
 docs/IMPROVEMENT_AUDIT.md                 | 281 ++++++++++++++
 docs/SYMLINK_SECURITY.md                  |  85 ++++
 docs/TESTING.md                           |   3 +-
 docs/UI_MOCKUPS.md                        | 141 +++++++
 docs/images/manifest.json                 |  31 +-
 docs/images/pool-status.png               | Bin 0 -> 92532 bytes
 docs/images/restore-review.png            | Bin 125350 -> 127624 bytes
 docs/images/settings.png                  | Bin 114255 -> 125014 bytes
 docs/preview/capture.mjs                  |   1 +
 docs/preview/data.mjs                     |   2 +-
 src/backend/ZFSMAdmin.php                 |   9 +-
 src/backend/ZFSMOperations.php            |  50 ++-
 src/frontend/ZFSMExplorer.js              |  26 +-
 src/frontend/ZFSMForms.js                 |  92 +++--
 src/frontend/ZFSMPoolView.js              |  19 +-
 src/frontend/ZFSMProtection.js            |   9 +-
 src/frontend/ZFSMWorkspace.css            |   3 +
 src/include/ZFSMAudit.php                 |  51 +++
 src/include/ZFSMCommands.php              |   2 +
 src/include/ZFSMCompatibility.php         | 141 +++++++
 src/include/ZFSMExplorer.php              |  51 ++-
 src/include/ZFSMHelpers.php               | 158 ++++++--
 src/include/ZFSMMaintenance.php           |  48 ++-
 src/include/ZFSMMonitor.php               |   8 +-
 src/include/ZFSMProtection.php            |   4 +-
 src/include/ZFSMQuotas.php                |  69 +++-
 src/include/ZFSMRestore.php               |   6 +-
 src/include/ZFSMSyncoid.php               |   2 +-
 src/scripts/zfsm-files.pl                 | 190 ++++++++-
 src/scripts/zfsm-worker.php               |   2 +-
 tests/acceptance-explorer-filter.test.mjs |  22 ++
 tests/audit-retention.test.mjs            |  92 +++++
 tests/diagnostics-bundle.test.mjs         |  72 ++++
 tests/explorer.test.mjs                   |  17 +-
 tests/fixtures/command-matrix.json        |  12 +
 tests/gui/mock-server.mjs                 |   9 +-
 tests/integration/run.mjs                 |  26 ++
 tests/integration/server.mjs              |   2 +-
 tests/integration/system.php              |  28 +-
 tests/native-linux/run.py                 | 178 ++++++++-
 tests/real-zfs/scenarios.php              | 134 ++++++-
 tests/scan-history.test.mjs               |  49 +++
 tests/symlink-policy.test.mjs             |  58 +++
 tests/ui.test.mjs                         |  48 +++
 tests/volume-management.test.mjs          | 316 +++++++++++++++
 49 files changed, 3343 insertions(+), 135 deletions(-)
```

### Draft CHANGELOG section (not applied)

```
### <NEXT VERSION>

Pool status now labels native vdev sections: logs, cache, spares, special and dedup devices appear under explicit group rows instead of sharing the data-vdev indentation; the raw zpool output remains available.

Create dataset can create a Volume (Zvol) with a required size, optional block size and sparse flag, and verifies the native geometry and GUID after creation. Existing Zvols get a Volume size field in Properties with a signed preview, VM and mount consumer checks, a danger-styled shrink confirmation, Destructive Mode required for shrinking, and native size/GUID readback after applying.

Administrative audit files on the flash drive are removed automatically after 90 days by the background service; only valid daily-named plugin audit files are removed and settings, Jobs and recovery data are unaffected.

Snapshot file search rejects filters longer than 255 bytes before any ZFS or helper call. Settings adds a read-only Compatibility & diagnostics card that reports PHP, kernel, Unraid, OpenZFS, Sanoid and Syncoid versions and downloads a sanitized JSON support bundle. Pool status keeps a bounded Observed scan history of changed native scan states with observation times, clearly marked as not a complete native scrub history.

Snapshot File Manager now restores safe relative symbolic links as links without following their targets and includes them as Unix symlink entries in ZIP downloads; absolute, escaping, cyclic, backslash/drive-prefix or special-target links and special files remain refused, ZIP names reject Zip Slip prefixes, and the restore review lists each selected link target explicitly.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.
```
