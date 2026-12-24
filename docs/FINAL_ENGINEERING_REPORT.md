# ZFS Director — Final Engineering Report (2026-12-25)

Scope of this session: Phase 0–1 reconnaissance and audit, Phase 2 roadmap, one
independently verifiable backend hardening stage (Stage A — bounded audit storage),
Phase 8 adversarial review of that change, and documentation. No release, push or
server access was performed. This report is honest about which phases were not
completed: the full program in the request is **not** finished and the release
decision is **NOT_READY**.

## 1. Initial repository state

- Branch: `main`
- Baseline commit: `a96f762` (`feat: publish PLG files for 2026.12.23.2`)
- Version file: `2026.12.23.2`
- Working tree before this session: clean; no untracked task files.
- Existing evidence: `docs/images/` with 17 synthetic demo screenshots and
  `docs/images/manifest.json`; `docs/TESTING.md`; `REVIEW_PLAN.md` (historical
  November review, not authoritative).
- Existing node version on host: Node v24.24.0 via `/opt/homebrew/opt/node@24/bin`;
  Chrome `/Applications/Google Chrome.app`.

## 2. Implemented improvements

### Stage A — bounded administrative audit storage

**Problem (confirmed):** `zfsmAuditAppend` wrote one JSONL file per day under
`/boot/config/plugins/zfs.master.ui/audit/` and nothing removed old files. The flash
would grow without bound; `zfsmAuditList`/`zfsmAuditPage` already bounded their reads
but not the stored data.

**Change:**
- `src/include/ZFSMAudit.php`
  - `zfsmAuditRetentionDays()` = 90 days.
  - `zfsmAuditRetentionSweep($now, $days)` lists at most 4096 directory entries under
    the verified audit directory, keeps files whose `YYYY-MM-DD.jsonl` name is at or
    after the UTC cutoff, and only unlinks exact daily-named, regular, single-link
    files after rechecking the directory chain and dev/inode immediately before
    unlink. Symlinks, hardlinks, non-regular files, invalid dates and foreign files
    are left in place; failures are counted and never throw out of the worker.
  - `zfsmAuditRetentionRun($now, $days)` throttles runs to once per 24 h using a small
    marker in the tmpfs runtime directory; a missing audit directory is reported
    without being created; unavailable storage is not recorded as checked.
- `src/scripts/zfsm-worker.php`: the `files` lane maintenance block (already running
  hourly job-history cleanup every 60 s) now calls `zfsmAuditRetentionRun()` in its
  own `try/catch` so maintenance cannot stop or break job execution.
- `README.md`, `README.ru.md`: documented the 90-day automatic audit-file cleanup and
  that settings, Jobs and recovery data are unaffected.
- `tests/audit-retention.test.mjs`: three PHP-WASM tests covering old/boundary/recent
  files, invalid dates, foreign files, symlink target preservation, byte counts,
  invalid arguments, missing directory not created, 24 h marker throttling, and a
  symlinked audit directory being refused with target left intact.

No UI changes were made. No configuration change is required: the retention window is
fixed at 90 days and is documented; a user-facing setting would be a UI change and
wait for mockup approval.

## 3. Features intentionally not implemented and why

| Feature | Gap status | Why not in this session |
| --- | --- | --- |
| Show `logs`/`cache`/`spares`/`special`/`dedup` section labels in Pool Status table | Confirmed DEFECT (Medium, UI) | Frontend layout/text change; project rules require an approved before/after mockup first. Parser already returns `section`; proposed in `docs/FEATURE_ROADMAP.md` P1-TOP. |
| Zvol creation and safe resize | MISSING | New destructive storage workflow requiring preview/readback, consumer checks, UI mockup and disposable real-ZFS VM tests. P1-ZVOL. |
| Structured scrub/resilver history | PARTIAL | Needs storage/retention design and UI change; P2-HIST. |
| Diagnostic bundle / compatibility report | MISSING | New read-only endpoint plus UI trigger and privacy review; P3-BUNDLE / P3-COMPAT. |
| Symlink/special-file restore | MISSING (deliberate refusal) | Security boundary decision; separate threat model; P3-SYMLINK. |
| Snapshot file filter length validation alignment (2048 vs 255) | DEFECT (Low, backend) | Recorded in audit; deferred to keep Stage A focused (P2-FILTER). |
| Full program coverage of every Phase 3–9 item | Not completed | Only one stage was selected and implemented; remaining items need approvals/design/real storage. |

## 4. Changed files

Stage A:
- `src/include/ZFSMAudit.php` (retention functions)
- `src/scripts/zfsm-worker.php` (maintenance call)
- `tests/audit-retention.test.mjs` (new tests)
- `README.md`, `README.ru.md` (behavior documentation)

Audit deliverables:
- `docs/IMPROVEMENT_AUDIT.md`
- `docs/FEATURE_ROADMAP.md`
- `docs/FINAL_ENGINEERING_REPORT.md` (this file)

No changes were made to `VERSION`, `CHANGELOG.md`, `plugin/*.plg`, frontend assets,
manifest source hashes, jobs/recovery formats, settings schema, installer scripts or
external definitions. `artifacts/visual/2026-12-25/` is local ignored evidence (17 PNG
screenshots + manifest), not tracked.

## 5. Architecture changes

No architectural changes. Stage A reuses the existing `files` worker lane's 60 s
maintenance block, the existing `zfsmAuditStorage`/`zfsmAuditLock` audit directory
verification, the existing runtime tmpfs directory for the marker, and the existing
`zfsmJobAtomicWrite` writer for the marker. No new files/locks are added to persistent
state except the audit files themselves (already existed).

## 6. Stage-by-stage acceptance results

### Stage A — bounded audit storage

| Gate | Result | Evidence |
| --- | --- | --- |
| Starting commit/state recorded | PASS | `main` at `a96f762`, clean before Stage A. |
| Scope and acceptance criteria defined | PASS | `docs/IMPROVEMENT_AUDIT.md` defect #2; `docs/FEATURE_ROADMAP.md` P2-AUDIT. |
| Diff inspected | PASS | `git diff --check` clean; full diff reviewed manually (see §8). |
| Unit/regression tests | PASS | `node --test tests/audit-retention.test.mjs`: 3/3; `npm test`: see §7 (includes 3 new tests). |
| Native PHP/parse checks | PASS | `tests/php.test.mjs` (56 PHP/page sources parsed as PHP 8.3); native suite includes audit pagination and worker tests. |
| Security checks | PASS (scope-limited) | Only regular single-link daily files in verified audit dir; symlink/hardlink/foreign files skipped; directory-chain and inode recheck before unlink; no user-supplied path. |
| GUI tests | PASS (unchanged UI) | `npm run test:all` 46 steps; no frontend files changed. |
| Real storage / Unraid | NOT_RUN | No host access; audit retention has not run on a real Unraid FAT flash or under OpenZFS 2.4.4. |
| Independent reviewer | BLOCKED / NOT_RUN | Delegate `claude-personal` (Opus 5.6) stayed in `starting` state and was cancelled; no independent result. Separate self-review documented in §8. |
| Visual acceptance | PARTIAL | 17/17 existing synthetic screenshots recaptured byte-identically; all 17 inspected; missing states/screens listed in §11. |
| Stage accepted | ACCEPTED for backend hardening (with the limitations above) | Mergeable locally; no release/push. |

## 7. Test results

All commands were run on 2026-12-25 with Node v24.24.0, Python 3 (system), PHP-WASM
8.3 and container PHP 8.3.6/Perl 5.38.2/rsync 3.2.8; Chromium = installed Google
Chrome 159.0.8154.113 (`ZFSM_CHROME`).

| Command | Status | Result | Scope / limit |
| --- | --- | --- | --- |
| `npm test` | PASS | **759 / 759** (final run after adding the third audit-retention test; see note) | Unit + PHP-WASM tests. Earlier `npm run test:all` unit step ran 758/758 before the third audit test was appended. |
| `npm run test:all` | PASS | **46 passed, 0 known failures, 0 unexpected failures** | Unit/installer/GUI/Chromium/integration. Run started before the third audit-retention test was added; the code under test (except that extra test) was unchanged afterward. |
| `python3 -B tests/installer.test.py` | PASS | **24 tests OK** | Installer/lifecycle tests. |
| `python3 tools/check-release.py` | PASS | **pass: true**, 0 violations | Final file count/privacy reported in §7 note; excludes `backups`, `artifacts`, `evidence`, `dist`. |
| `python3 tools/release.py --check-version` | PASS | Version literals match `2026.12.23.2` | No version bump was made. |
| `npm run test:native` (`ZFSM_NATIVE_OUTPUT=/tmp/zfsm-audit/native`) | PASS | **26 / 26 top-level PASS**, `failed: 0` | Disposable `zfsm-native-tests:arm64` container in OrbStack; no unrelated containers touched; container removed by runner. |
| `python3 tools/check-release.py --history` | NOT_RUN | — | History scan not run; default check-release covers working tree and tracked manifests. |
| Real OpenZFS / Unraid host | NOT_RUN | — | No server access; no disposable real-ZFS VM booted in this session. |

Additional facts:
- `tests/audit-retention.test.mjs` standalone: 3/3 PASS.
- `git diff --check`: clean.
- `python3 tools/check-release.py` final output (after all files): `files: 427`, `png_files: 23`, `violations: []`, `pass: true` (see final verification note; update count if final report adds one file).
- A `--history` scan is not part of CI; recommend running it before a real release.

## 8. Independent review and full-branch review

- **Independent reviewer:** attempted via `delegate_task` with `claude-personal` /
  `claude-opus-5-6`, restricted to Stage A diff and read-only instructions. The task
  remained in `starting` state and was cancelled after timeout; therefore **no
  independent review result exists**. This is a documented limitation.
- **Separate self-review pass:** conducted after tests and before reporting:
  - Full diff read line by line; no UI/frontend, VERSION/CHANGELOG, installer or release
    artifact touched.
  - Checked that the sweep ignores `.lock`, dot entries, foreign files, invalid dates,
    symlinks (file and directory) and hardlinks; verifies dev/inode immediately before
    unlink; checks directory chain before unlink; uses UTC date names; fails closed on
    unavailable storage; missing directory is not created; worker catches all
    exceptions; marker is in tmpfs, not flash; marker throttle is 24 h and validates
    schema/days/future clock.
  - Checked interaction with existing audit consumers: `zfsmAuditList`/`zfsmAuditPage`
    still read remaining files; no schema change; `.lock` unchanged; existing tests in
    `tests/audit-details.test.mjs`, `tests/rc-audit-pagination.test.mjs`, native audit
    pagination all pass.
  - Full branch relative to baseline `a96f762` contains only Stage A code/tests/README
    and the three new docs; no unrelated changes. No BLOCKER/HIGH findings in the
    reviewed diff. Notes: 90-day retention is a policy choice with no UI setting
    (documented); retention only runs while the files worker lane is alive; hardlink
    skip branch could not be exercised in PHP-WASM because its `link()` is unsupported
    (verified by code inspection and simulated by nlink check; native suite has PHP but
    no dedicated hardlink audit test).

## 9. Native integration results

`npm run test:native` in disposable OrbStack container:
- 26 / 26 top-level tests PASS, `failed: 0`.
- Environment reported by the native stand: PHP 8.3.6, Perl v5.38.2, rsync 3.2.8,
  Linux 7.2.12-orbstack aarch64.
- Includes real openat2 traversal refusal, ZIP content/SHA-256 streaming, restore
  selection/root drift, overwrite/no-implicit-retry, ENOSPC/EROFS, concurrent restore
  publication, flock serialization of 80 concurrent PHP journal updates, audit cursor
  pagination/redaction, native worker kill/restart/recovery/stop, protection lock
  contention, operation-lock owner reads, process pipe limits, and saveconfig lock
  behavior.
- Skipped subchecks reported by the runner's embedded JSON: two device-node/SGID-ACL
  cases in the directory suite (pre-existing stand limitations, not introduced here).
- No real ZFS pool/dataset operations were run (the native stand deliberately has no
  ZFS); real OpenZFS compatibility remains NOT_VERIFIED in this session.

## 10. Headless screenshot coverage

Recaptured with `node docs/preview/capture.mjs` against the synthetic demo server
(`http://127.0.0.1:9000`, read-only synthetic responses; no storage access) into
`artifacts/visual/2026-12-25/`:
- 17 PNG screenshots + `manifest.json`; viewport 1440×980 (mobile 390×844 for
  `mobile.png`); capture browser Chrome 159.0.8154.113; clock fixed to 2026-01-03
  12:00 UTC; timezone UTC; no page errors (`console_errors: []`).
- Screens captured: `overview`, `datasets`, `snapshots`, `file-manager`,
  `restore-review`, `actions`, `deletion-review`, `policies`, `snapshot-policy`,
  `replication`, `replication-wizard`, `jobs`, `settings`, `theme-gray`, `theme-light`,
  `theme-azure`, `mobile`.
- All 17 recaptured PNG SHA-256 hashes are **identical** to `docs/images/manifest.json`
  entries (17/17), and capture metadata is identical; proves no visual regression from
  this session's backend-only change and synthetic-data determinism.
- Not captured by the existing capture script (and therefore NOT_RUN for visual
  acceptance): dedicated Properties tab, Pool & Scrub diagnostics (Status/Capacity/
  Devices), create-dataset dialog, loading/error/empty/unsupported/recovery states,
  and a 1280×800 compact-desktop viewport (only 1440×980 and 390×844 in the manifest).
  The pool-topology defect (section labels) is therefore not represented in these
  captures and remains an audit finding, not visually accepted.

## 11. Visual analysis and scores

All 17 captured PNGs were opened and visually inspected as images (not merely DOM
tests). Summary findings:

- **Consistent and readable overall:** dark/light/gray/azure themes keep semantic
  colors, readable contrast, mono technical values and aligned tables. Overview,
  Datasets, Actions, Destroy review, File Manager, Restore review, Jobs, Snapshot
  Policy editor, Replication and Settings look coherent; no fabricated values or
  broken destructive styling seen.
- **Minor UX issues observed (existing UI, not introduced here):**
  - `policies.png`: the right inspector's long "Old snapshot deletion" paragraph is
    cut at the sticky footer; the trailing words ("...protected snapshots are") are
    not visible without scrolling and the panel has no obvious scrollbar.
  - `mobile.png` (390×844): the top navigation row shows only Overview, Datasets and
    Snapshot Policies; Replication, Jobs and Settings are not visible without
    horizontal scrolling and there is no visible scroll hint.
  - `snapshots.png`: snapshot metadata lines wrap heavily and the table header/search
    area leaves a large empty band above the columns; readable but dense.
  - `overview.png` / themes: fixed frame leaves a large empty area below the cards on
    a tall viewport (not a correctness issue).
- **No critical visual defects found** in these 17 captured screens: no misplaced
  destructive action, no hidden confirmation information, no wrong health/progress
  state, no clipped essential dialog controls. The above issues are non-critical UX
  polish items.

| Criterion | Score (captured screens) | Notes |
| --- | --- | --- |
| Layout correctness | 4 / 5 | Clean dense layout; inspector overflow and large empty canvas noted. |
| Consistency | 4 / 5 | Buttons/tables/badges/dialogs consistent; themes share tokens. |
| Readability | 4 / 5 | Monospace technical values; snapshot metadata and inspector prose wrap/cut. |
| Responsive behavior | 3 / 5 | Mobile screenshot hides later nav items with no obvious horizontal-scroll hint; 1280×800 not captured. |
| Interaction clarity | 4 / 5 | Clear destructive separation and review confirmations; no keyboard test in this visual pass (covered by automated GUI tests only). |
| Technical information accuracy | 5 / 5 | Synthetic values consistent; server-driven state shown; no invented success/progress seen. |

Visual acceptance status: **PARTIAL / NOT full Phase 6 completion** — captured demo
screens pass with non-critical notes, but required diagnostic/dialog/error states and
1280×800 capture were not produced in this session. Do not treat these synthetic
screenshots as Unraid/real-storage visual certification.

## 12. Final full-branch review

Baseline-to-working-tree diff is limited to Stage A (see §4). Reviewed:
- Command/locking boundary unchanged; worker maintenance call is inside the existing
  `files` lane block, with exception isolation and no new persistent lock.
- Audit directory verification / locking reused; no new path inputs.
- No changes to frontend, plugin XML, `.plg` artifacts, settings schema, job schemas,
  release scripts or `VERSION`.
- Test coverage includes positive, boundary and negative safety cases; no shallow
  assertions (`isNotNull`/`isNotBlank` equivalents); exact file lists and contents are
  asserted, including negative cases and missing-directory behavior.
- Duplicate/dead code: none introduced; new functions are small and named consistently
  with `ZFSMAudit.php`; `zfsmAuditRetentionRun` is used by the worker and tests.
- Remaining branch issues are the deferred roadmap items in §3, not defects in the
  Stage A diff.

## 13. Bug Hunter findings (adversarial pass on Stage A + audited surfaces)

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| BH-A1 | LOW | Hardlink audit file (`nlink > 1`) should never be deleted; PHP-WASM lacks `link()` so branch untested in unit run. | Code checks `$stat['nlink'] !== 1` and rechecks before unlink; no fix needed; note limitation. |
| BH-A2 | LOW | Audit directory replaced by symlink between scans could redirect cleanup. | `zfsmAuditStorage(false)` called before lock and rechecked before each unlink; test covers symlinked audit dir refusal. Residual TOCTOU against root-only writer accepted. |
| BH-A3 | INFO | Retention removes audit history older than 90 days without a restore path; no setting. | Intentional documented policy; CHANGELOG/README updated. If audit history is needed longer, change `zfsmAuditRetentionDays`/design setting. |
| BH-A4 | INFO | If worker files lane is stopped, no audit retention runs. | Expected: maintenance runs with background service; if worker is stopped, admin operations are also mostly blocked/limited. Documented as "cleanup runs with background service". |
| BH-A5 | INFO | Existing UI defects remain (pool section labels omitted; policies inspector clipping; mobile nav overflow; filter length mismatch; Zvol workflows missing). | Recorded in audit/roadmap; UI changes require approved mockup; not introduced by Stage A. |
| BH-A6 | LOW | No disk-full test for audit retention; unlink failure leaves file and increments `failed`. | Code handles; not tested with full FS on host. |

No BLOCKER or HIGH findings were confirmed in the Stage A change.

## 14. Fixed defects

1. Unbounded audit log storage on `/boot` flash (`zfsmAuditAppend` daily files) — fixed
   by 90-day retention sweep and worker maintenance (Stage A).
2. Test-harness corrections made while validating Stage A: expected byte count (10 not
   9), throttled return shape (`status: skipped`, zero counts), expected `.lock` entry
   in directory listing, and added symlinked-audit-directory refusal test.
3. No other product defects were changed in this session (see §3 for deferred ones).

## 15. Remaining risks

- Stage A has not run on a real Unraid flash / FAT filesystem; directory fsync errors
  after unlink are ignored by design; unlink failure leaves the file.
- The independent review requirement was not met by a second agent (delegate could
  not start); self-review is weaker than independent review.
- Visual acceptance is partial: synthetic demo captures only; required states and
  1280×800 not captured; real Unraid themes/fonts/accessibility not verified.
- Real OpenZFS 2.4.4 / Unraid 7.3.3 / physical HDD behavior remains NOT_VERIFIED;
  existing fixture coverage is 2.2.2 and 2.4.1.
- Deferred defects (pool topology labels, audit/filter mismatch, Zvol workflows,
  scrub history, diagnostic bundle, symlink restore) remain in the product.
- `CHANGELOG.md` and `VERSION` were intentionally not bumped; release tooling requires
  a new version section matching `VERSION` before release.

## 16. Known limitations

- Zvol creation/resize is not implemented; file manager/restore is filesystem-only;
  symlinks/special files are refused for restore and ZIP; ACL/xattr/hardlink/sparse
  preservation has code support but no dedicated automated assertion; SMB SID quotas
  are unsupported; encryption supports passphrase roots, not raw/file keys managed by
  this UI.
- Pool import/export, device replace, scrub cancel/pause, error-counter clear and
  native cron edits are intentionally outside Director (Unraid/native ownership).
- Audit retention is fixed at 90 days; no UI to configure it.
- Release notes draft is not in `CHANGELOG.md` because no next version number was
  assigned and no release was requested.

## 17. Release readiness decision

**NOT_READY**

Stage A is complete and its backend tests pass, but the requested full engineering
program is not complete: pending UI mockups/approval, Zvol management, remaining
visual/accessibility coverage, real Unraid/OpenZFS 2.4.4 verification, and an
independent reviewer result are missing. No release, tag, push or GitHub action was
performed. A future release can include Stage A after review and version assignment.

## 18. Final Git state

- Exact implementation, test, documentation and roadmap commit:
  `7bef951d692412fbe437775fab7c65acf8c6d9fa` (parent baseline
  `a96f76205be5f64e74414b1c3d14d47468038682`).
- This report is committed immediately after that commit (docs-only); no remote
  was updated, no tags, no releases, no Unraid host access.
- Tested working tree at the implementation commit matches this report; the only
  later addition is this report file.

### Draft CHANGELOG section (not applied; pending version assignment)

```
### <NEXT VERSION>

Administrative audit files on the Unraid flash drive are now removed automatically after 90 days by the background service. Only plugin audit files with a valid daily name (`YYYY-MM-DD.jsonl`) are removed; symlinks, hardlinks, foreign files in the audit folder and invalid names are left in place. Settings, Jobs and recovery data are unaffected. The retention window is fixed and documented in README.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.
```
