# ZFS Director — Final Engineering Report (2026-12-25, Stages A–G)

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
| C | Zvol creation + reviewed resize | `src/include/ZFSMHelpers.php` volume validation + size/BLOCK helpers; `createDataset` supports `-V` / optional `-b` / `-s` and verifies type, volsize, volblocksize, GUID readback; `zfsmVolumeGeometry/SizeScope/Commit` in `ZFSMQuotas.php`, `previewspaceproperty`/`editdatasetproperty` dispatch in `ZFSMAdmin.php`; frontend `ZFSMForms.js` adds Type select, volume-only fields, Properties `Volume size` preview/confirmation/shrink danger; backend blocks shrink unless Destructive Mode enabled; consumer checks for VM disks, `/dev/zvol` and `/dev/zdN` partitions; unknown VM/mount blocks shrink and warns growth; tests `tests/volume-management.test.mjs` (4) + integration scenario; code `nDH` added `volsize` column/normalization. |
| D | Filter validation alignment | `src/include/ZFSMExplorer.php` validates filter length ≤255 before ZFS context/helper, matching `src/scripts/zfsm-files.pl`; tests in `tests/acceptance-explorer-filter.test.mjs`. |
| E/F | Compatibility report + sanitized diagnostic bundle | New `src/include/ZFSMCompatibility.php` (`zfsmCompatibilityReport`, `zfsmDiagnosticBundle`), read-only commands `compatreport` and `diagnosticsbundle` in `ZFSMCommands.php`/`ZFSMAdmin.php`/fixture; `ZFSMProtection.js` Settings `Compatibility & diagnostics` card with `Check compatibility` and `Download diagnostic bundle`; bundle includes parsed pool diagnostics (no raw text), job summaries (no raw errors), redacted audit entries; tests `tests/diagnostics-bundle.test.mjs` + integration scenario. |
| G | Observed scan history | `ZFSMMaintenance.php` `zfsmScanHistoryEntry/RecordScanHistory/ReadScanHistory` (max 100 entries, changed non-idle observed states only, bounded text, corrupt→Unknown), `ZFSMMonitor.php` records after each poll inside try/catch, diagnostics returns `scan_history`, `ZFSMPoolView.js` `Observed scan history` details block; tests `tests/scan-history.test.mjs`. |

## 3. Features intentionally not implemented

| Feature | Reason |
| --- | --- |
| Symlink/special-file restore (`P3-SYMLINK`) | Security boundary decision: current explicit refusal is deliberate; restoring links/special devices requires a separate threat model, UI mockup approval and dedicated native tests. Left refused; documented as limitation. |
| Full Phase 6 screenshot coverage of every state (Properties tab, diagnostics/capacity/devices, all dialogs/loading/error/recovery, 1280×800) | Existing synthetic capture covers 18 screenshots (`docs/images/`) plus 2 Zvol integration captures; missing states remain NOT_RUN, not claimed as visually accepted. |
| Real Unraid 7.3.3 / OpenZFS 2.4.4 / physical HDD verification | No host access or disposable real-ZFS run in this session; all Zvol/scan/OpenZFS changes remain `NOT_VERIFIED` on real hardware. |
| CHANGELOG version bump / release | No next version assigned; draft notes below, not applied. |
| Pool import/export/device replace, scrub pause/stop, error-counter clear, SMB SID quotas, raw-key encryption | Existing deliberate boundaries/gaps; no evidence-based request to change in this session. |

## 4. Changed files (cumulative)

- Stage A: `src/include/ZFSMAudit.php`, `src/scripts/zfsm-worker.php`, `tests/audit-retention.test.mjs`, `README.md`, `README.ru.md`.
- Stage B: `src/frontend/ZFSMPoolView.js`, `src/frontend/ZFSMWorkspace.css`, `docs/preview/data.mjs`, `docs/preview/capture.mjs`, `docs/images/pool-status.png`, `docs/images/manifest.json`, `tests/ui.test.mjs`, `docs/UI_MOCKUPS.md`.
- Stage C: `src/include/ZFSMHelpers.php`, `src/include/ZFSMQuotas.php`, `src/backend/ZFSMOperations.php`, `src/backend/ZFSMAdmin.php`, `src/frontend/ZFSMForms.js`, `tests/volume-management.test.mjs`, `tests/gui/mock-server.mjs`, `tests/integration/run.mjs`, `tests/integration/system.php`.
- Stage D–G: `src/include/ZFSMCompatibility.php` (new), `src/include/ZFSMCommands.php`, `src/backend/ZFSMAdmin.php`, `src/backend/ZFSMOperations.php`, `src/include/ZFSMExplorer.php`, `src/include/ZFSMMaintenance.php`, `src/include/ZFSMMonitor.php`, `src/frontend/ZFSMPoolView.js`, `src/frontend/ZFSMProtection.js`, `tests/acceptance-explorer-filter.test.mjs`, `tests/diagnostics-bundle.test.mjs`, `tests/scan-history.test.mjs`, `tests/fixtures/command-matrix.json`, `tests/gui/mock-server.mjs`, `tests/integration/run.mjs`.
- Docs/evidence: `docs/IMPROVEMENT_AUDIT.md`, `docs/FEATURE_ROADMAP.md`, `docs/UI_MOCKUPS.md`, `docs/FINAL_ENGINEERING_REPORT.md`, `README.md`, `README.ru.md`, `docs/images/*` (18 screenshots + manifest).
- Local ignored visual evidence: `artifacts/visual/2026-12-25/` (18 demo PNGs + manifest) and `artifacts/visual/2026-12-25-zvol/screenshots/` (`volume-properties.png`, `volume-resize-review.png` and integration captures).

No changes to `VERSION`, `CHANGELOG.md`, `plugin/*.plg`, `zfs-director.xml`, release tooling, installer scripts, settings schema, job/audit record schemas or existing user state.

## 5. Architecture changes

- No migration/schema break. New `ZFSMCompatibility.php` include loaded by `ZFSMOperations.php`.
- New read-only endpoint commands `compatreport` and `diagnosticsbundle` (registry kind read, lock none).
- Zvol create/resize reuses the existing operation/config lock, GUID identity guard, signed preview mechanism (`previewspaceproperty` → `editdatasetproperty`) and readback pattern; shrink requires Destructive Mode.
- Scan history is a bounded per-pool JSON file under the existing monitor state directory (`scan-history-<pool>.json`), written only by the monitor on changed non-idle observed scan states, read-only from diagnostics; corrupt/unreadable returns Unknown without touching current diagnostics.
- Frontend additions reuse existing dialog/card/button styles; no new CSS framework; mock/evidence updated to match.

## 6. Stage acceptance

| Stage | Gates | Result |
| --- | --- | --- |
| A | Unit tests, worker review, privacy, native suite (run before B–G) | Accepted (backend hardening); documented 90-day policy. |
| B | Mockup recorded (`docs/UI_MOCKUPS.md`), unit/GUI tests, integration run, screenshot inspection | Accepted; `tests/ui.test.mjs` section/plain/hostile/return-to-data cases pass; `docs/images/pool-status.png` inspected. |
| C | Backend/UI tests, integration scenario, independent reviewer, screenshot inspection | Accepted after review fixes; `tests/volume-management.test.mjs` 4 pass; integration 30 scenarios pass; `volume-resize-review.png` inspected. |
| D | PHP-WASM validation test; no UI change | Accepted; 255 allowed to lookup, 256/1024/1025 rejected with zero ZFS/helper calls. |
| E/F | PHP tests, integration scenario, UI card, screenshots | Accepted; Settings card inspected; compatibility/bundle endpoint tested; `tests/diagnostics-bundle.test.mjs` pass. |
| F/G | PHP tests, JSDOM render test, unit suite, monitor integration untouched/checked | Accepted; `tests/scan-history.test.mjs` pass; corrupt history Unknown. |
| Full acceptance | `npm run test:all` final run | **PASS** — 46 passed, 0 known failures, 0 unexpected failures, 420.6 s; unit 771/771, integration 30/30, installer 24 OK, native 26/26, privacy 433 files 0 violations. |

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


## 8. Test results

Commands run 2026-12-25 with Node 24.24.0, Python 3, PHP-WASM 8.3, Chrome 159.0.8154.113.

| Command | Status | Result |
| --- | --- | --- |
| `npm test` | PASS | **771 / 771** (includes audit 3, ui 20, volume 4, diagnostics 3, scan 2, filter tests, all existing) |
| `npm run test:all` | PASS | **46 passed, 0 known failures, 0 unexpected failures**, 420.6 s; unit 771/771; integration 30/30; installer 24 OK |
| `node tests/integration/run.mjs` | PASS | **30 / 30 scenarios**, including Zvol create/resize and settings compatibility/bundle; 0 page errors |
| `node --test tests/volume-management.test.mjs` | PASS | 4 / 4 |
| `node --test tests/diagnostics-bundle.test.mjs` | PASS | 2 / 2 |
| `node --test tests/scan-history.test.mjs` | PASS | 2 / 2 |
| `node --test tests/acceptance-explorer-filter.test.mjs` | PASS | 2 / 2 |
| `python3 -B tests/installer.test.py` | PASS | **24 tests OK** (final rerun) |
| `npm run test:native` | PASS | **26 / 26 top-level PASS**, `failed: 0` (final rerun after D–G; container removed) |
| `python3 tools/check-release.py` | PASS | **433 files, 0 violations** after final recapture and report update |
| `python3 tools/release.py --check-version` | PASS | Version literals match `2026.12.23.2` |
| Real OpenZFS / Unraid host | NOT_RUN | No server/VM access |

## 9. Native integration results

Final run in disposable `zfsm-native-tests:arm64` container: **26/26 top-level PASS**
(`failed: 0`), environment PHP 8.3.6, Perl v5.38.2, rsync 3.2.8, Linux 7.2.12-orbstack
aarch64; covers openat2 traversal/symlink refusal, ZIP integrity/streaming, restore
selection/root drift/ENOSPC/read-only/concurrent publication, 80-process flock,
audit pagination, worker kill/restart/stop, protection locks, operation-lock owner,
pipe limits and settings lock. No real ZFS in stand; two pre-existing directory-stand
skips (device-node/SGID fixture) remain as reported by its JSON.

## 10. Headless screenshot coverage

- `docs/images/`: **18 screenshots** + manifest (recaptured after additions): 17 prior
  screens + new `pool-status.png`; `settings.png` now includes the Compatibility &
  diagnostics card.
- `artifacts/visual/2026-12-25/`: 18 demo PNGs + manifest (source of docs/images capture).
- `artifacts/visual/2026-12-25-zvol/screenshots/`: integration captures including
  `volume-properties.png` and `volume-resize-review.png`.
- Inspected actual images: all 17 original screenshots earlier in session, plus new
  `pool-status.png` (labelled LOGS/CACHE/SPARES/SPECIAL/DEDUP rows) and updated
  `settings.png` (new card aligned), plus `volume-resize-review.png` and
  `volume-properties.png` (review shows warning, native scope and Confirm resize volume;
  property field shows Saved — 2147483648). No blank/overlapping new controls.
- Still NOT captured/NOT_RUN for visual acceptance: dedicated Properties full view,
  Pool Capacity/Devices tabs, create-dataset/volume dialogs, loading/error/recovery/
  unsupported states, 1280×800 viewport, mobile variants of new screens. Visual
  acceptance remains partial, not a full Phase 6 certificate.

## 11. Visual analysis and scores

Current captured screens retain the dense neutral themes; new card and status labels
follow existing card/table tokens and align cleanly. Prior non-critical observations
remain (not introduced here): `policies.png` inspector long text clipped at sticky
footer; `mobile.png` hides later nav items without a scroll hint; `snapshots.png`
metadata wraps densely. Pool Status new section headings are readable, distinct and
keep indentation/raw output. Zvol review confirmation states warning/blockers/shrink
danger clearly; layout scroll position in integration screenshot clips top of panel
because browser scrolled to field, not a layout defect.

| Criterion | Score (captured screens) | Notes |
| --- | --- | --- |
| Layout correctness | 4/5 | Clean dense cards/tables; inspector/mobile old issues remain. |
| Consistency | 4/5 | New cards/buttons/table headings use existing tokens. |
| Readability | 4/5 | Technical values mono; dense snapshot metadata old issue. |
| Responsive behavior | 3/5 | Mobile nav overflow remains; 1280 new screens not captured. |
| Interaction clarity | 4/5 | Review/confirmation/danger states clear; keyboard not re-audited in this pass. |
| Technical information accuracy | 5/5 | Values sourced from verified responses; warnings/Unknown explicit. |

## 12. Final full-branch review

- Full diff from `a96f762` includes Stages A–G; commits listed in §18.
- No changes to release scripts, `VERSION`, installer lifecycle or existing record
  schemas. New commands registered in `ZFSMCommands.php` and fixture; command matrix
  test passes. Read-only commands take no lock; bundle excludes secrets/settings/raw
  errors/raw native text; scan history validated and bounded; Zvol mutations use
  identity guard/preview/readback and Destructive Mode for shrink.
- Remaining deferred scope is explicit (symlink restore and full host/visual
  verification).

## 13. Bug Hunter findings (adversarial pass)

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| BH-1 | MEDIUM | Volume shrink bypassed Destructive Mode | Fixed backend+frontend+tests. |
| BH-2 | MEDIUM | Mount consumer detection missed partitions and treated unreadable mountinfo as empty | Fixed with `/dev/zdNpM` alias matching and unknown-blocking; tests added. |
| BH-3 | LOW | Dead Blocked UI rendering / doc mismatch | Removed and docs aligned. |
| BH-4 | LOW | Non-string `volblocksize` silently ignored | Rejected explicitly; test added. |
| BH-5 | LOW | Negative coverage gaps (readback variants, blocked/stale preview, mount consumer, shrink mode, topology return-to-data) | Added tests. |
| BH-6 | INFO | Unbounded audit logs | Fixed Stage A (90-day retention). |
| BH-7 | INFO | Symlink restore remains explicit refusal | Deliberate boundary; P3-SYMLINK deferred. |
| BH-8 | INFO | Audit retention policy fixed at 90 days; worker must run; no UI setting | Documented limitation. |
| BH-9 | INFO | `zfsmScanHistory` observed only at monitor 60 s polls; short scans may appear only as finished | UI explicitly says observation times, not complete native history. |
| BH-10 | INFO | Compatibility report relies on `zfs version`, `/etc/unraid-version`; unavailable → Unknown | Fail-closed Unknown verified in tests. |
| BH-11 | LOW | Plugin version read `src/VERSION` which does not exist in package/repo | Fixed to `release.json` + repo `VERSION` fallback; test added. |
| BH-12 | MEDIUM | Bundle included raw nested native `status`/`information`/`scan` data and raw `text` fields | Fixed allowlist + recursive sanitize rejecting `text`/`raw`/`output`; regression test added. |

No BLOCKER or confirmed HIGH finding remains in reviewed stages.

## 14. Fixed defects

1. Unbounded audit storage on boot flash → 90-day bounded retention sweep (Stage A).
2. Pool Status flattened vdev sections → labelled native section rows (Stage B).
3. Missing Zvol creation/resize workflow → validated creation with `-V/-b/-s`, readback, reviewed resize with consumer checks/readback and Destructive-Mode shrink gate (Stage C).
4. Zvol mount consumer detection gaps/fail-open and unreachable blocker rendering/non-string blocksize → fixed from review (Stage C).
5. Filter validation mismatch 1024 vs 255 → fail-fast validation before lookup (Stage D).
6. Missing compatibility report and support bundle → read-only endpoints + Settings card/download (Stage E/F).
7. Missing observed scrub/resilver history → bounded observed scan history + Pool Status display (Stage G).

## 15. Remaining risks

- Real OpenZFS 2.4.4 / Unraid 7.3.3 / physical disks not run: Zvol argv/readback,
  resize, scan history and compatibility report are verified only with simulated/PHP
  and disposable Linux tests; real ZFS behavior/consumer visibility may differ.
- Consumer detection cannot see every raw block consumer outside VM/mountinfo (e.g.
  containers using device paths or direct `/dev/zdN` opens not represented as mount
  source); shrink requires Destructive Mode + explicit confirmation but is not a
  hard block against unknown users.
- Independent review of Stage D–G result is recorded in handoff; if unavailable, only
  self-review applies.
- Visual acceptance incomplete for listed states/viewports; old UX polish issues remain.
- `CHANGELOG.md` not updated pending version assignment.

## 16. Known limitations

- Symlinks/special files cannot be restored/ZIP'd (deliberate refusal).
- File Manager/restore remains filesystem-only; Zvol is block device (no file manager);
  Zvol resize does not resize filesystems inside it.
- SMB SID quotas unsupported; passphrase encryption only; ACL editor non-recursive.
- Scan history records only observed monitor polls, max 100 entries/pool; not a native
  scrub history database.
- Support bundle is JSON download only; does not package logs or host files.
- Audit retention fixed 90 days; no setting.
- Real host/OpenZFS compatibility still NOT_VERIFIED.

## 17. Release readiness decision

**NOT_READY**

Stages A–G are implemented and tested locally (unit/integration/native pending final
full gate), but the full program is not release-certified: no real Unraid/OpenZFS host
run, partial visual acceptance, deferred symlink restore/security decision, no
independent review result for the latest stages yet, and `CHANGELOG.md`/`VERSION` not
bumped. No release/push was performed.

## 18. Git state

- Baseline: `a96f76205be5f64e74414b1c3d14d47468038682`
- Stage A + audit/roadmap: `7bef951d692412fbe437775fab7c65acf8c6d9fa`
- Stage A report: `4708478263c85eb709790ced779f9c1518420b60`
- Stage B topology labels: `5a802838376a7a7e8931a8972bb00ab35058cee6`
- Stage C Zvol create/resize: `bb91532501b10c030224f3c506ecfbed634bf24a`
- Stage D–G implementation, tests, README/audit/roadmap/UI edits and recaptured
evidence: `e9cfd433f7d66f7f648f01d04d5c2a72620f341b` (parent `bb915325...`).
- This report is a docs-only follow-up commit; no remote was updated, no tags, no
  releases, no push, no Unraid host access.

### Draft CHANGELOG section (not applied)

```
### <NEXT VERSION>

Pool status now labels native vdev sections: logs, cache, spares, special and dedup devices appear under explicit group rows instead of sharing the data-vdev indentation; the raw zpool output remains available.

Create dataset can create a Volume (Zvol) with a required size, optional block size and sparse flag, and verifies the native geometry and GUID after creation. Existing Zvols get a Volume size field in Properties with a signed preview, VM and mount consumer checks, a danger-styled shrink confirmation, Destructive Mode required for shrinking, and native size/GUID readback after applying.

Administrative audit files on the flash drive are removed automatically after 90 days by the background service; only valid daily-named plugin audit files are removed and settings, Jobs and recovery data are unaffected.

Snapshot file search rejects filters longer than 255 bytes before any ZFS or helper call. Settings adds a read-only Compatibility & diagnostics card that reports PHP, kernel, Unraid, OpenZFS, Sanoid and Syncoid versions and downloads a sanitized JSON support bundle. Pool status keeps a bounded Observed scan history of changed native scan states with observation times, clearly marked as not a complete native scrub history.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.
```
