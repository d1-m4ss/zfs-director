# ZFS Director — Final Engineering Report (2026-12-25, Stages A–H)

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
| H | Safe symbolic-link restore/ZIP (`P3-SYMLINK`) | Policy `docs/SYMLINK_SECURITY.md`: relative intra-snapshot links only (chains up to 40 hops, no absolute/escape/cycles/reserved paths), targets never followed (`openat2 NO_SYMLINKS`, `lstat`/`readlink`, `renameat2 RENAME_NOREPLACE`), special files refused. `src/scripts/zfsm-files.pl` listing/plan/content identity/verified copy/publish/replaced-link backup/ZIP Unix symlink entries; PHP `zfsmValidateLinkTargetPath`/`zfsmValidateRestorePlan` + signed preview `links`; UI badges, selection labels, restore hint and explicit link review block (mockup `docs/UI_MOCKUPS.md`); tests native `symlink_policy`, `tests/symlink-policy.test.mjs`, `tests/explorer.test.mjs`, integration scenario, real-ZFS scenarios 8/8 PASS in disposable nested OrbStack VM (OpenZFS 2.3.9). |

## 3. Features intentionally not implemented

| Feature | Reason |
| --- | --- |
| Special files (FIFOs, sockets, device nodes) restore/ZIP | Stage H deliberately supports only symbolic links under `docs/SYMLINK_SECURITY.md`; special files remain explicit refusal. |
| Full Phase 6 screenshot coverage of every state (Properties tab, diagnostics/capacity/devices, all dialogs/loading/error/recovery, 1280×800) | Existing synthetic capture covers 18 screenshots (`docs/images/`) plus 2 Zvol integration captures and the inspected `symlink-restore-review.png`; missing states remain NOT_RUN, not claimed as visually accepted. |
| Real Unraid 7.3.3 / OpenZFS 2.4.4 / physical HDD verification | No production host access. Zvol/scan/OpenZFS remain `NOT_VERIFIED` on Unraid; Stage H symlink scenarios passed on real OpenZFS 2.3.9 in a disposable QEMU VM nested in OrbStack (unrelated capture/SSH suites hit nested TCG timeouts). |
| CHANGELOG version bump / release | No next version assigned; draft notes below, not applied. |
| Pool import/export/device replace, scrub pause/stop, error-counter clear, SMB SID quotas, raw-key encryption | Existing deliberate boundaries/gaps; no evidence-based request to change in this session. |

## 4. Changed files (cumulative)

- Stage A: `src/include/ZFSMAudit.php`, `src/scripts/zfsm-worker.php`, `tests/audit-retention.test.mjs`, `README.md`, `README.ru.md`.
- Stage B: `src/frontend/ZFSMPoolView.js`, `src/frontend/ZFSMWorkspace.css`, `docs/preview/data.mjs`, `docs/preview/capture.mjs`, `docs/images/pool-status.png`, `docs/images/manifest.json`, `tests/ui.test.mjs`, `docs/UI_MOCKUPS.md`.
- Stage C: `src/include/ZFSMHelpers.php`, `src/include/ZFSMQuotas.php`, `src/backend/ZFSMOperations.php`, `src/backend/ZFSMAdmin.php`, `src/frontend/ZFSMForms.js`, `tests/volume-management.test.mjs`, `tests/gui/mock-server.mjs`, `tests/integration/run.mjs`, `tests/integration/system.php`.
- Stage D–G: `src/include/ZFSMCompatibility.php` (new), `src/include/ZFSMCommands.php`, `src/backend/ZFSMAdmin.php`, `src/backend/ZFSMOperations.php`, `src/include/ZFSMExplorer.php`, `src/include/ZFSMMaintenance.php`, `src/include/ZFSMMonitor.php`, `src/frontend/ZFSMPoolView.js`, `src/frontend/ZFSMProtection.js`, `tests/acceptance-explorer-filter.test.mjs`, `tests/diagnostics-bundle.test.mjs`, `tests/scan-history.test.mjs`, `tests/fixtures/command-matrix.json`, `tests/gui/mock-server.mjs`, `tests/integration/run.mjs`.
- Stage H: `src/scripts/zfsm-files.pl`, `src/include/ZFSMExplorer.php`, `src/include/ZFSMRestore.php`, `src/frontend/ZFSMExplorer.js`, `src/frontend/ZFSMWorkspace.css`, `tests/native-linux/run.py`, `tests/explorer.test.mjs`, `tests/symlink-policy.test.mjs` (new), `tests/integration/run.mjs`, `tests/integration/system.php`, `tests/integration/server.mjs`, `tests/real-zfs/scenarios.php`, `docs/SYMLINK_SECURITY.md` (new).
- Docs/evidence: `docs/IMPROVEMENT_AUDIT.md`, `docs/FEATURE_ROADMAP.md`, `docs/UI_MOCKUPS.md`, `docs/SYMLINK_SECURITY.md`, `docs/TESTING.md`, `docs/FINAL_ENGINEERING_REPORT.md`, `README.md`, `README.ru.md`, `docs/images/*` (18 screenshots + manifest).
- Local ignored visual evidence: `artifacts/visual/2026-12-25/` (18 demo PNGs + manifest), `artifacts/visual/2026-12-25-zvol/screenshots/` (`volume-properties.png`, `volume-resize-review.png` and integration captures), and `symlink-restore-review.png` from integration.

No changes to `VERSION`, `CHANGELOG.md`, `plugin/*.plg`, `zfs-director.xml`, release tooling, installer scripts, settings schema, job/audit record schemas or existing user state.

## 5. Architecture changes

- No migration/schema break. New `ZFSMCompatibility.php` include loaded by `ZFSMOperations.php`.
- New read-only endpoint commands `compatreport` and `diagnosticsbundle` (registry kind read, lock none).
- Zvol create/resize reuses the existing operation/config lock, GUID identity guard, signed preview mechanism (`previewspaceproperty` → `editdatasetproperty`) and readback pattern; shrink requires Destructive Mode.
- Scan history is a bounded per-pool JSON file under the existing monitor state directory (`scan-history-<pool>.json`), written only by the monitor on changed non-idle observed scan states, read-only from diagnostics; corrupt/unreadable returns Unknown without touching current diagnostics.
- Frontend additions reuse existing dialog/card/button styles; no new CSS framework; mock/evidence updated to match.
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
| H | Policy + mockup recorded; native helper tests, PHP validation tests, JSDOM UI tests, integration scenario + screenshot, real-ZFS scenario | Accepted; native `symlink_policy` PASS, `tests/symlink-policy.test.mjs` PASS, explorer safe-link tests PASS, integration 31/31 PASS, real-ZFS `scenarios.json` 8/8 PASS (OpenZFS 2.3.9 nested OrbStack VM). |
| Full acceptance | `npm run test:all` final run | **PASS** — see §8 for the final rerun counts after Stage H. |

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

### 7.3 Stage H security review (`pi/opencode-go/deepseek-v4.1-flash`)

Self-review with threat model `docs/SYMLINK_SECURITY.md` found no unresolved
blocker/high issue after the following design checks: target policy refuses absolute,
escaping, cyclic (40-hop cap), reserved and invalid targets; listing, planning,
verification and publication re-read links with pinned parents and never follow them;
publication uses `renameat2(RENAME_NOREPLACE)` and retains old symlinks as links;
special files stay refused; ZIP entries carry Unix symlink mode and target bytes.
One compatibility issue was fixed during review: older restore manifests without
`links` are normalized as an empty list in `restore()` rather than failing the freshness
comparison. Residual risk is documented: a policy-approved relative target can later
resolve through a different pre-existing destination symlink, disclosed in review.


## 8. Test results

Commands run 2026-12-25 with Node 24.24.0, Python 3, PHP-WASM 8.3, Chrome 159.0.8154.113.

| Command | Status | Result |
| --- | --- | --- |
| `npm test` | PASS | **773 / 773** (includes audit 3, ui 20, volume 4, diagnostics 3, scan 2, symlink policy, filter tests, all existing) |
| `npm run test:all` | PASS | **46 passed, 0 known failures, 0 unexpected failures**, 424.8 s; unit 773/773; integration 31/31; installer 24 tests OK |
| `node tests/integration/run.mjs` | PASS | **31 / 31 scenarios** (after Stage H symlink scenario), 0 page errors |
| `node --test tests/symlink-policy.test.mjs` | PASS | 1 / 1 (3 PHP checks) |
| `node --test tests/explorer.test.mjs` | PASS | 26 / 26 after Stage H |
| `node --test tests/volume-management.test.mjs` | PASS | 4 / 4 |
| `node --test tests/diagnostics-bundle.test.mjs` | PASS | 2 / 2 |
| `node --test tests/scan-history.test.mjs` | PASS | 2 / 2 |
| `node --test tests/acceptance-explorer-filter.test.mjs` | PASS | 2 / 2 |
| `python3 -B tests/installer.test.py` | PASS | **24 tests OK** |
| `npm run test:native` | PASS | **27 / 27 top-level PASS**, `failed: 0` (includes `symlink_policy`) |
| `python3 tools/check-release.py` | PASS | **435 files, 0 violations** |
| `python3 tools/release.py --check-version` | PASS | Version literals match `2026.12.23.2` |
| Real OpenZFS 2.3.9 nested OrbStack VM (`tests/real-zfs/scenarios.php`) | PASS (scenarios) | **8 / 8 scenarios PASS**, including 4 new symlink checks; full `setup.sh` capture/protection-ssh failed from nested TCG timeouts (not Stage H) |
| Real Unraid 7.3.3 / OpenZFS 2.4.4 host | NOT_RUN | No production server access |

## 9. Native integration results

Final run in disposable `zfsm-native-tests:arm64` container: **27/27 top-level PASS**
(`failed: 0`), environment PHP 8.3.6, Perl v5.38.2, rsync 3.2.8, Linux 7.2.12-orbstack
aarch64; covers openat2 traversal/symlink refusal, ZIP integrity/streaming, restore
selection/root drift/ENOSPC/read-only/concurrent publication, 80-process flock,
audit pagination, worker kill/restart/stop, protection locks, operation-lock owner,
pipe limits and settings lock, plus `symlink_policy`: safe internal/dangling links
restored, ZIP Unix symlink entries, absolute/escape/chain/cycle/FIFO refusal, overwrite
retention of old symlink and changed-destination/type mismatch refusal. No real ZFS in
stand; two pre-existing directory-stand skips (device-node/SGID fixture) remain as
reported by its JSON.

### 9.1 Stage H real-ZFS nested OrbStack VM verification

- OrbStack machine `zfsm-real-zfs` (Ubuntu 26.04, arm64, no host ZFS module/KVM) ran a
  nested QEMU TCG VM from a prepared disposable Debian 13 arm64 image (kernel
  `6.12.122+deb13-arm64`, `zfs-2.3.9` / `zfs-kmod-2.3.9`, marker
  `/etc/zfsm-disposable-vm`). Only that disposable VM was modified; the production
  Unraid server was not contacted.
- `tests/real-zfs/setup.sh` copied through to the VM: `scenarios.json` **8/8 PASS**.
  New checks: safe links (`internal-link`, `dangling-link`) restore as links without
  following; `escape-link`, `chain-link`, `outside-link` are refused; overwriting
  `replaced-link` replaces the link and retains the old link target; safe symlinks
  archive as Unix symlink ZIP entries (`S_IFLNK`, exact targets) and `escape-link`
  archive fails.
- Environment limits observed and reported honestly: nested TCG emulation was too slow
  for `real-zfs-capture.php` (10k-snapshot inventory deadline 45 s expired) and
  `protection-ssh.php` receiver readback timed out/returned unknown; those two
  unrelated full-stand suites failed, `protection.php` 8/8 and `scenarios.php` 8/8
  passed. Existing OpenZFS 2.4.1/2.2.2 fixtures were not regenerated.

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
- Stage H integration capture `symlink-restore-review.png` (in `/tmp` ignored) inspected:
  review shows `0 files · 1 symbolic link · 0 B`, destination, selected path, heading
  `Symbolic links (restored as links; targets are not followed)`, item
  `docs-link → folder`, conflict note and confirmation; layout remains inside the
  bounded dialog. Integration scenario also asserted the listing badges and disabled
  unsafe link.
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

- Full diff from `a96f762` includes Stages A–H; commits listed in §18.
- No changes to release scripts, `VERSION`, installer lifecycle or existing record
  schemas. New commands registered in `ZFSMCommands.php` and fixture; command matrix
  test passes. Read-only commands take no lock; bundle excludes secrets/settings/raw
  errors/raw native text; scan history validated and bounded; Zvol mutations use
  identity guard/preview/readback and Destructive Mode for shrink.
- Remaining deferred scope is explicit (special files refused, real Unraid/OpenZFS
  2.4.4 host verification and full visual acceptance pending).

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

- Special files (FIFOs, sockets, device nodes) cannot be restored/ZIP'd; safe relative
  symbolic links are supported under `docs/SYMLINK_SECURITY.md` (absolute/escaping/
  cyclic links refused). Hardlink/ACL/xattr/sparse preservation still not individually
  asserted on a real host.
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

Stages A–H are implemented and tested locally (unit/integration/native/real-ZFS
scenario), but the full program is not release-certified: no real Unraid/OpenZFS 2.4.4
host run, partial visual acceptance, Stage H real-ZFS nested capture/protection-ssh
timeouts, no independent external reviewer result for Stage H recorded, and
`CHANGELOG.md`/`VERSION` not bumped. No release/push was performed.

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
- This report is a docs-only follow-up commit after Stage H; no remote was updated.

### Draft CHANGELOG section (not applied)

```
### <NEXT VERSION>

Pool status now labels native vdev sections: logs, cache, spares, special and dedup devices appear under explicit group rows instead of sharing the data-vdev indentation; the raw zpool output remains available.

Create dataset can create a Volume (Zvol) with a required size, optional block size and sparse flag, and verifies the native geometry and GUID after creation. Existing Zvols get a Volume size field in Properties with a signed preview, VM and mount consumer checks, a danger-styled shrink confirmation, Destructive Mode required for shrinking, and native size/GUID readback after applying.

Administrative audit files on the flash drive are removed automatically after 90 days by the background service; only valid daily-named plugin audit files are removed and settings, Jobs and recovery data are unaffected.

Snapshot file search rejects filters longer than 255 bytes before any ZFS or helper call. Settings adds a read-only Compatibility & diagnostics card that reports PHP, kernel, Unraid, OpenZFS, Sanoid and Syncoid versions and downloads a sanitized JSON support bundle. Pool status keeps a bounded Observed scan history of changed native scan states with observation times, clearly marked as not a complete native scrub history.

Snapshot File Manager now restores safe relative symbolic links as links without following their targets and includes them as Unix symlink entries in ZIP downloads; absolute, escaping or cyclic links and special files remain refused, and the restore review lists each selected link target explicitly.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.
```
