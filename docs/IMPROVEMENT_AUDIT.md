# ZFS Director — Improvement Audit (Phase 0–1)

Date: 2026-12-25. Baseline: `main` at `a96f762` (2026.12.23.2), clean working tree before the
stage described in `docs/FINAL_ENGINEERING_REPORT.md`.

Evidence classes used in this document:

- **Code** — read directly from `src/`, `tests/`, `tools/`, `docs/` and the repository history.
- **Test** — an automated test was read and/or executed; the exact scope is stated.
- **Not verified** — claimed only from code and not executed on real storage or real Unraid.
- **Assumption** — explicitly marked; not presented as fact.

This audit does not repeat the earlier November review (`REVIEW_PLAN.md` is a historical
plan, not a source of truth). Every status below refers to the current code.

## 1. Current architecture

| Layer | Files and responsibilities | Evidence |
| --- | --- | --- |
| Admin endpoint | `src/backend/ZFSMAdmin.php`: CSRF validation, command registry lookup, config/operation locks, Destructive Mode recheck under the lock, identity guard, audit begin/finish, JSON answer. | Code: `zfsmValidateRequest`, `zfsmGuardMutationIdentity`, `zfsmReturnAnswer`. |
| Command contract | `src/include/ZFSMCommands.php`: one registry entry per command (`kind`, `lock`, `destructive`, `observed`, `label`); aliases. | Code + `tests/command-matrix.test.mjs`, `tests/fixtures/command-matrix.json`. |
| Native operations | `src/backend/ZFSMOperations.php`, `src/include/ZFSM*.php`: `zfs`/`zpool` argv calls through `runProcess` (bypass_shell), parsers, previews, identities, saves. | Code: `runProcess` in `src/include/ZFSMHelpers.php`. |
| Process execution | `src/include/ZFSMHelpers.php` (`runProcess`), `src/include/ZFSMJobProcess.php` (`zfsmStreamProcess`), bounded inventory deadline via `/usr/bin/timeout`, piped output limits. | Code; tests `tests/replication-inventory-budget.test.mjs`, `tests/jobs-faults.test.mjs`. |
| Locks & state | `src/include/ZFSMHelpers.php`: separate config and operation lock files, owner description, kernel lock owner inspection; `src/include/ZFSMJobs.php` and `ZFSMJobHistory.php`: atomic journal writes, history gate. | Code; `tests/operation-lock-owner.test.mjs`, `tests/protection-lock-scope.test.mjs`. |
| Background work | `src/scripts/zfsm-worker.php` service with three lanes (`files`, `policy`, `replication`); each lane has its own runtime lock; `src/scripts/zfsm-monitor.php` pool monitor. | Code: `zfsmWorkerLanes`, `zfsmProtectionExecutionLocks`; tests `tests/worker-lanes.test.mjs`, `tests/rc-worker-crash.test.mjs`. |
| Persistent storage | Unraid flash under `/boot/config/plugins/zfs.master.ui/` (`jobs/`, `protection/`, `audit/`, `encryption-mounts/`, settings `.cfg`); runtime under `/var/tmp/zfs.master.ui/jobs`. | Code: `src/include/ZFSMBase.php`; `tests/flash-write-budget.test.mjs`. |
| Frontend | `src/frontend/ZFSMWorkspace.js`, `ZFSMForms.js`, `ZFSMProtection.js`, `ZFSMExplorer.js`, `ZFSMSnapshots.js`, `ZFSMOverview.js`, `ZFSMPoolView.js`, `ZFSMInventory.js`; PHP page wrappers `src/ZFSDirector.page` and compatibility pages. | Code; GUI tests under `tests/gui/` and `tests/integration/`. |
| File boundary | `src/scripts/zfsm-files.pl`: Linux `openat2` confinement, snapshot browsing, restore plan/verification/publication, ZIP creation; `src/scripts/zfsm-directory.pl`: mutation boundary with private claim container and journal. | Code; `tests/native-linux/run.py`. |
| Installer / release | `tools/build-installer.py`, `tools/release.py`, `tools/check-release.py`, `tests/installer.test.py`; `VERSION`, `plugin/*.plg`, `CHANGELOG.md`. | Code; `tests/installer.test.py`, `tests/release-script.test.py`. |

Authoritative vs adapter components:

- Authoritative: ZFS CLI output parsers and identity checks in `src/include`/`src/backend`;
  journals and recovery evidence; settings `.cfg`; audit JSONL; native helper boundaries.
- Adapters: `src/frontend` renders server answers and never invents technical values; mock
  servers under `tests/` and `docs/preview/` only simulate external commands.

## 2. Functional audit

Status vocabulary: IMPLEMENTED, PARTIAL, MISSING, DEFECT, NOT_VERIFIED, NOT_APPLICABLE.

### 4.1 Overview and pool management

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Pool discovery | IMPLEMENTED | `getZFSPools()` in `src/backend/ZFSMOperations.php` reads `zpool list -H -p`; inventory returns imported pools. |
| Pool import state | PARTIAL | Only imported pools are listed; no `zpool import` discovery/import/export commands exist in `src/`. Unraid owns pool import. `NOT_VERIFIED` that this is intentional product scope; recorded as a gap, not changed. |
| Pool health, errors, capacity | IMPLEMENTED | `zfsmReadPoolDiagnostics` (`src/include/ZFSMPoolDiagnostics.php`) parses `zpool status -p -t` and `list -v -p`; capacity thresholds in `zfsmMaintenanceEvaluate` (`src/include/ZFSMMaintenance.php`). Tests: `tests/maintenance.test.mjs`, `tests/rc-trim-status.test.mjs`, `tests/real-zfs-fixtures.test.mjs`. |
| Topology / vdev hierarchy | IMPLEMENTED (Stage B; was DEFECT Medium UI) | `zfsmParsePoolDiagnosticStatus` preserves `depth` and `section`; `src/frontend/ZFSMPoolView.js` now inserts labelled `colgroup` rows for `logs`, `cache`, `spares`, `special` and `dedup` (and `data` if a pool returns to data), keeping row indentation and the raw `zpool status` block. Tests: `tests/ui.test.mjs` (`pool status table keeps vdev groups labelled...`, plain pools unchanged, hostile section text safe); screenshot `docs/images/pool-status.png`. |
| Device identity / paths / availability | IMPLEMENTED / PARTIAL | Native `status`/`list` rows are parsed with states and error counters; GUID-based pool/device identity checks exist for pool creation/removal boundaries. Device path replacement is not a mutation workflow (no replace command). |
| Special, log, cache, spare, dedup vdevs | IMPLEMENTED (Stage B) | Backend parses and returns all rows with `section`; the Status table now renders explicit group labels. `tests/rc-trim-status.test.mjs`, real-ZFS fixtures and `tests/ui.test.mjs` cover parser and GUI rendering. |
| Pool properties | IMPLEMENTED (read-only) | Diagnostics returns native status/list fields and `maintenance`; no pool property editing command. Deliberate boundary; Unraid manages pool configuration. |
| Scrub / resilver state | IMPLEMENTED | `zfsmParsePoolScan`, `zfsmStartPoolScrub`, `zfsmObserveScrubJob`; progress attribution via pool GUID, start time and terminal-time match; no scrub stop/pause command exposed. Tests `tests/scrub-jobs.test.mjs`, `tests/maintenance.test.mjs`. |
| Maintenance warnings / scheduling | IMPLEMENTED (read-only native cron) | `zfsmNativeMaintenance` reads `/etc/cron.d/root`; no writes to native cron. `tests/native-maintenance.test.mjs`. History is limited (see 4.8). |

### 4.2 Dataset management

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Dataset hierarchy, inventory, usage | IMPLEMENTED | `zfsmLoadPoolTree`, `zfsmCollectInventory`; tree includes datasets, directories, snapshots, GUIDs. Tests `tests/overview.test.mjs`, `tests/workspace-navigation.test.mjs`, `tests/usage-acl-overview.test.mjs`. |
| Create / delete / rename | IMPLEMENTED | `createDataset`, `renameDataset`, queued dataset deletion with fresh signed previews and identity revalidation (`zfsmQueueDeletion`, `zfsmRunDeletionJob`). Tests `tests/deletion-jobs.test.mjs`, `tests/acceptance-security.guid.test.mjs`, `tests/destroy-result.test.mjs`. |
| Move | IMPLEMENTED | `movedirectory` for directories inside a dataset (`ZFSMDirectoryMutation.php`); dataset rename serves dataset moves. Tests `tests/directory-boundary.test.mjs`, `tests/native-linux/directory-mutations.py`. |
| Properties | IMPLEMENTED (bounded set) | `zfsmAllowedDatasetProperties` covers mountpoint, compression, quota/refquota, reservation/refreservation, recordsize, atime, xattr, primarycache, readonly, casesensitivity, sync. Quota/reservation have previews and readback (`ZFSMQuotas.php`); property edits are readback-verified for space properties. Other native properties are read-only. |
| Mountpoint | IMPLEMENTED | Editable in allowed property set; validated by `zfsmSafePropertyValue`; identity guarded. |
| `canmount` | PARTIAL | Read in conversion confinement (`zfsmConfinedTarget`) and shown only as native property where present; not offered in the property editor. |
| Encryption | IMPLEMENTED (passphrase roots) | Create with new encryption root and passphrase; lock/unlock with saved mount recovery (`ZFSMEncryptionState.php`, `ZFSMOperations.php`); tests `tests/encryption-faults.test.mjs`, `tests/encryption-state.php`, `tests/native-linux/encryption-state.php`. Raw/file key formats are not managed by the UI (`PARTIAL`/out of scope). |
| ACL | IMPLEMENTED | `ZFSMACL.php`, `ZFSMACLEditor.php`; explicit numeric POSIX ACL editor with preview and native readback; non-recursive only. Tests `tests/acl-editor.test.mjs`, `tests/native-linux/acl-editor.php`. |
| Clone / promote / dependencies | IMPLEMENTED | `clonesnapshot`, `promotedataset`, dependency reports (`ZFSMDependencies.php`, `ZFSMUsage.php`); tests `tests/dependencies.test.mjs`, `tests/acl-editor-ui.test.mjs`, `tests/usage-acl.test.mjs`, `tests/native-linux/usage-*.php`. |
| Dataset quotas | IMPLEMENTED | Standard quota/refquota in properties; user/group/object quotas in `ZFSMQuotas.php` with preview and readback; POSIX numeric IDs only (SMB SID quotas not supported). Tests `tests/acceptance-ux.properties.test.mjs`, `tests/native-linux/space-properties.php`. |
| Dataset space accounting | IMPLEMENTED | Overview shows Used/Referenced/usedby* with `Unknown` when unavailable; sources shown only when reported. Tests `tests/overview.test.mjs`, `tests/acceptance-overview.metadata.test.mjs`. |
| Dataset encryption of volumes | IMPLEMENTED (inherit/new root at create) | `createDataset` now supports filesystems and volumes; volumes accept the same inherit/new-root encryption flow (see 4.3). |

### 4.3 Zvol management

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Zvol inventory / snapshots / destroy / promote / clone / holds | IMPLEMENTED | Inventory includes `volume` objects; snapshot and destroy paths handle volumes; `zfsmValidateDeletionJob` covers both; usage verifies zvol VM identity (`ZFSMUsageOwnership.php`). Tests `tests/usage-ownership.test.mjs`, `tests/native-linux/usage-ownership.mjs`. |
| Zvol creation (volsize, volblocksize, sparse) | IMPLEMENTED (Stage C) | `cleanZFSCreateDatasetParams` validates type/volsize/volblocksize/sparse; `createDataset` builds `zfs create -p -V <bytes> [-b <bytes>] [-s]` and reads back type, volsize, volblocksize and GUID before reporting success. `ZFSMForms.js` create dialog now has Type = Filesystem / Volume (Zvol) and volume-only fields. Tests: `tests/volume-management.test.mjs` (PHP and JSDOM), integration scenario in `tests/integration/run.mjs`. |
| Zvol resize / safe size change | IMPLEMENTED (Stage C) | `volsize` is read in dataset columns/properties and edited via the Properties dialog with `previewspaceproperty` → signed preview → `editdatasetproperty` commit; `zfsmVolumeSizeScope` validates block-size multiple, detects VM/mount consumers and marks shrink danger; `zfsmCommitVolumeSize` consumes the preview, runs `zfs set volsize` and verifies GUID/size/volblocksize readback. Tests: `tests/volume-management.test.mjs`, integration scenario. Real ZFS resize remains `NOT_VERIFIED` on hardware. |
| Zvol consumer checks for management | PARTIAL / IMPLEMENTED (Stage C + review fixes) | Preview checks VM disk references (bounded usage proof) and host mounts matching `/dev/zvol/<name>`, resolved `/dev/zdN` and partition aliases `/dev/zdNpM`; known consumers block resize; unknown VM or mount inventory allows growth with warnings but blocks shrink; shrink also requires Destructive Mode in backend and UI. Consumer detection is not exhaustive (e.g. arbitrary raw block users not represented in VM/mountinfo), documented as risk. File Manager/Restore/ACL/quota keep refusing or marking volumes not applicable. |
| Zvol device validation | IMPLEMENTED (read-only) | `zfsmUsageVerifyVolume` verifies `zpool`/`zfs list` identity and path while checking references. |

### 4.4 Snapshot management

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Create / recursive | IMPLEMENTED | `snapshotdataset` with configurable prefix/date pattern in settings; `createDatasetSnapshot` passes `-r`. Tests `tests/snapshots.test.mjs`, `tests/sanoid-times.test.mjs`, `tests/native-linux/snapshot-mount.php`. |
| Inventory / search / filter / recursive view | IMPLEMENTED | `getDatasetSnapshotsResult`, `ZFSMSnapshots.js`; metadata via `zfsmAnnotateSnapshots`; large counts bounded (fixtures: 1000 ~0.14 s, 10000 ~1.25 s in `docs/TESTING.md`; `tests/rc-snapshot-metadata.test.mjs`). |
| Rename / hold / release / clone / rollback / delete | IMPLEMENTED | Commands in `ZFSMCommands.php` and `ZFSMOperations.php`; GUID identity guard in `ZFSMIdentity.php`; destroy previews in `ZFSMDestroy.php`. Tests `tests/identity.test.mjs`, `tests/acceptance-security.guid.test.mjs`, `tests/destroy-result.test.mjs`. |
| Deletion by GUID + dependencies, not names | IMPLEMENTED | `zfsmDestroyScope` reads GUIDs and origins; preview token binds exact scope; `zfsmValidateDestroyPreview` compares fresh scope; readback verifies absence/identity. Tests `tests/acceptance-security.rollback.test.mjs`, `tests/destroy-busy.test.mjs`. |
| Retention / ownership | IMPLEMENTED | Managed policies/ownership store in `ZFSMProtection.php`, `ZFSMSanoid.php`; external/managed separated; pruning via Sanoid with policy ownership; tests `tests/protection.test.mjs`, `tests/protection-review.test.mjs`. |
| Reference evidence | IMPLEMENTED | `ZFSMSnapshotReferences.php`; clone/hold provenance annotated; tests `tests/rc-snapshot-metadata.test.mjs`. |
| Foreign/manual snapshot preservation | IMPLEMENTED | Ownership requires GUID/store evidence; deletion/retention protects foreign objects; tests `tests/protection.test.mjs`, `tests/sanoid.test.mjs`. |
| Rename/delete identity of snapshot on descendant | IMPLEMENTED | Identity guard and preview scope; tests `tests/acceptance-security.guid.test.mjs`. |

### 4.5 Snapshot File Manager and restore

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Directory navigation, search, filter, sort, pagination | IMPLEMENTED | `zfsm-files.pl` `filter_page`; `ZFSMExplorer.js`; limits 200/page, 100000 entries, 1000 selection; tests `tests/explorer.test.mjs`, `tests/gui/download-save.mjs`. |
| Multiple selection across pages | IMPLEMENTED | `ZFSMExplorer.js` selection map and review; tests `tests/gui/download-save.mjs`, `tests/acceptance-directory-parents.test.mjs`. |
| Download / file info | IMPLEMENTED | `zfsmExplorerDownload`, `zfsmStreamDownload`; Content-Length, identity-checked, no-store. Tests `tests/gui/download-save.mjs`. |
| ZIP preparation / download / cleanup | IMPLEMENTED | `zfsmQueueArchive`, `create_archive` (IO::Compress::Zip, Zip64, per-entry stat checks, max compression), ownership record, expiry; tests `tests/native-linux/run.py` `archive()` verifies `zipfile.testzip()`, contents and byte-identical download; `tests/archive-cleanup.test.mjs`. Server does not re-read the finished ZIP before marking ready; Python test verifies produced ZIP on the stand (`NOT_VERIFIED` on real Unraid). |
| Restore preview / conflicts / overwrite protection | IMPLEMENTED | `zfsmPreviewRestore` signed document, 600 s expiry; `make_plan` checks destination types/hashes/identity; `zfsmQueueRestore` rechecks preview and context under queue lock; tests `tests/acceptance-security.guid.test.mjs`, `tests/confirmation-refresh.test.mjs`. |
| Restore copy / verification / publication | IMPLEMENTED | `zfsm-files.pl`: `rsync -aHAXS --numeric-ids --no-recursive --dirs --relative --files-from`, separate root-metadata call, dry-run `--checksum` verification, second plan recheck, `renameat2(RENAME_NOREPLACE)`, destination identity checks. Regression for 2026.12.23.2 covered by `tests/native-linux/run.py` `only_selection()` and `root_drift_detected()`. |
| Preserve owner, permissions, times | IMPLEMENTED | rsync flags + plan identity; native test verifies uid/gid/mode/mtime and root drift; `NOT_VERIFIED` for ACLs/xattrs on a real Unraid host. |
| ACL, xattrs, hardlinks, sparse | PARTIAL / NOT_VERIFIED | Copy uses `-aHAXS` (`H` hardlinks, `A` ACLs, `X` xattrs, `S` sparse). Automated native tests check content, uid/gid, mode, mtime; no dedicated test asserts ACL/xattr/hardlink/sparse preservation. |
| Symbolic links / special files | IMPLEMENTED for safe links; special files refused | `safe_link_target` / `read_link_child` / `link_target_at` (`zfsm-files.pl`) allow only relative intra-snapshot links (no absolute/escape/cycles/reserved paths), never following targets; restore plan/PHP validation (`zfsmValidateRestorePlan`), verified copy/publication, backup of replaced links, ZIP Unix symlink entries. Special files (FIFO/socket/device) stay explicitly refused. Policy `docs/SYMLINK_SECURITY.md`; tests `tests/native-linux/run.py` `symlink_policy`, `tests/symlink-policy.test.mjs`, `tests/explorer.test.mjs`, integration, `tests/real-zfs/scenarios.php`. |
| Recovery folders / interrupted restore | IMPLEMENTED | `restore-info.json` (JOBS-007), `zfsmRestoreRetainedInfo`, collision-safe `replaced` folder, hold tag release by GUID; tests `tests/retained-restore.test.mjs`, `tests/retained-restore-delete.test.mjs`, `tests/idle-protection-checks.test.mjs`. |
| Restore cleanup after job expiry | IMPLEMENTED | `zfsmRunRestoreJob` cleanup/hold release; `tests/cleanup-request-jobs.test.mjs`. |

### 4.6 Sanoid / Syncoid integration

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Tool detection / trust / version | IMPLEMENTED | `ZFSMProtection.php` trust chain, manifest symlink verification, version detection via `sanoid`/`syncoid`; `tests/protection-trust.test.mjs`, `tests/protection-dataset-options.test.mjs`. |
| External vs Managed | IMPLEMENTED | Store in `protection/config.json`; external schedules are discovered read-only; ownership transfer only after previous launcher verified inactive; tests `tests/ownership-transfer.test.mjs`, `tests/protection.test.mjs`. |
| Schedule generation / publication | IMPLEMENTED | `zfsmProtectionCronText`, `zfsmProtectionPublishSchedules` verify update_cron and readback/rollback; tests `tests/protection-review.test.mjs`, `tests/native-linux/protection-*.php`. |
| Replication inspection / lineage / blockers | IMPLEMENTED | `zfsmSyncoidInspect` checks foreign/outside-lineage destination snapshots, empty destination hazard, source/destination GUID identity; tests `tests/syncoid.test.mjs`, `tests/replication-snapshot-navigation.test.mjs`. |
| Initial / incremental / SSH replication | IMPLEMENTED | `zfsmSyncoidArgv`, `zfsmSyncoidVerify` require expected source GUID checkpoints confirmed on destination; exit code alone is insufficient; SSH strict host-key checking, key permissions; tests `tests/syncoid.test.mjs`, `tests/ssh-credentials.test.mjs`, `tests/native-linux/protection-ssh.php`. |
| Interrupted transfer / resume | IMPLEMENTED | Resume token accounting and `recovery_required` vs `failed`; pytest-free tests `tests/replication-inventory-budget.test.mjs`, `tests/jobs-faults.test.mjs`; VM evidence in `docs/TESTING.md`. |
| Receiver protection / destination verification | IMPLEMENTED | Snapshot GUID verification after run; no automatic destination rollback/delete; foreign snapshots preserved; tests `tests/syncoid.test.mjs`. |
| Notification of missed runs | IMPLEMENTED | `zfsmProtectionLagAlerts` in `ZFSMMaintenance.php`; debounce in `ZFSMMonitor.php`; tests `tests/missed-run-alert-api.test.mjs`, `tests/maintenance-alerts.test.mjs`. |
| Real Unraid 7.3.3 / OpenZFS 2.4.4 / physical HDDs | NOT_VERIFIED | No host access in this session; fixtures only cover OpenZFS 2.2.2 and 2.4.1 (`tests/fixtures/real-zfs/`). |

### 4.7 Jobs and recovery

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Job creation / state transitions / stage history | IMPLEMENTED | `ZFSMJobs.php`, `ZFSMJobHistory.php`, `ZFSMJobRunner.php`; state history bounded; tests `tests/jobs.test.mjs`, `tests/jobs-stage-history.test.mjs`, `tests/jobs-timeline-ux.test.mjs`. |
| Real progress reporting | IMPLEMENTED | Streaming parsers for rsync/Syncoid/ZIP; percent only when measured; unknown stays stage-only; tests `tests/jobs-timeline-ux.test.mjs`, `tests/scrub-jobs.test.mjs`. |
| Cancellation / timeouts / locks | IMPLEMENTED | Per-command lock scopes; worker lanes; operation lock owner description; stream cancellation; inventory budgets; tests `tests/worker-lanes.test.mjs`, `tests/operation-lock-owner.test.mjs`, `tests/rc-security-matrix.test.mjs`. |
| Concurrent execution / independent lanes | IMPLEMENTED | Three lanes (`files`, `policy`, `replication`); conflict rules in `zfsmProtectionJobConflict`; tests `tests/worker-lanes.test.mjs`, `tests/protection-jobs.test.mjs`. |
| Reboot / crash recovery | IMPLEMENTED | Boot ID gates, recovery_required vs failed classification, recovery sweep; tests `tests/rc-worker-crash.test.mjs`, `tests/idle-protection-checks.test.mjs`, `tests/install-preflight.test.mjs`. |
| Recovery file lifecycle / deletion | IMPLEMENTED | Restore folders (JOBS-007), ZIP expiry/cleanup, conversion retained originals, deletion journals; tests `tests/cleanup-request-jobs.test.mjs`, `tests/zip-record-delete.test.mjs`, `tests/retained-restore-delete.test.mjs`. |
| History retention | IMPLEMENTED | Hourly automatic cleanup + Delete finished jobs; tests `tests/job-history-retention.test.mjs`, `tests/activity-ux.test.mjs`. |
| Administrative audit storage | **DEFECT (Medium, fixed in Stage A)** | Before this session: `zfsmAuditAppend` in `src/include/ZFSMAudit.php` writes daily `.jsonl` files under `/boot/config/plugins/zfs.master.ui/audit`; no retention or cleanup existed in `src/`, `tools/`, or installer. Files could accumulate without bound on the Unraid flash drive. Stage A adds bounded retention (90 days) with safety checks and worker maintenance; see `docs/FINAL_ENGINEERING_REPORT.md`. |

### 4.8 Diagnostics and maintenance

| Area | Status | Evidence and notes |
| --- | --- | --- |
| Pool health / scrub / resilver / device errors | IMPLEMENTED | `ZFSMPoolDiagnostics.php`, `ZFSMMaintenance.php`, `ZFSMMonitor.php`; `zfsmParsePoolScan`; tests `tests/maintenance.test.mjs`, `tests/rc-trim-status.test.mjs`. |
| Checksum / unrepairable error reporting | IMPLEMENTED (parser + display) | Numeric error counters and `Permanent errors` text are parsed and shown; no automatic repair or counter clear (correct separation of detection from repair). Tests `tests/rc-trim-status.test.mjs`, `tests/real-zfs-fixtures.test.mjs`. |
| Capacity warnings | IMPLEMENTED | Configurable warning/critical thresholds in `zfsmMaintenanceEvaluate`; validated settings; tests `tests/maintenance-alerts.test.mjs`, `tests/maintenance-ui.test.mjs`. |
| Maintenance history | IMPLEMENTED (Stage G) | `zfsmMonitorTransition` records severity transitions (max 200); `zfsmRecordScanHistory`/`zfsmReadScanHistory` records only changed non-idle observed native scan states per pool (max 100) with observation time, state, kind, errors, repaired, percent and bounded native text. UI shows `Observed scan history` and explicitly says it is observation-based, not a full native scrub/TRIM history; corrupt history returns Unknown. Tests: `tests/scan-history.test.mjs`, `tests/maintenance-ui.test.mjs`. |
| Maintenance scheduling | IMPLEMENTED (read-only native) | Reads Unraid `zfs_scrub` cron entries, validates timezone proof; never writes native cron; tests `tests/native-maintenance.test.mjs`. |
| Kernel / OpenZFS compatibility reporting | IMPLEMENTED (Stage F) | Read-only `compatreport` command returns plugin/PHP/architecture/kernel/Unraid/OpenZFS/Sanoid/Syncoid versions (Unknown when unavailable); Settings card checks on request. Tests: `tests/diagnostics-bundle.test.mjs`, integration scenario. |
| Diagnostic bundle export | IMPLEMENTED (Stage F) | Read-only `diagnosticsbundle` command returns sanitized JSON with compatibility report, parsed pool diagnostics (no raw native text), summary job fields and allowlisted audit entries; UI downloads `zfs-director-diagnostics-<time>.json`. Tests: `tests/diagnostics-bundle.test.mjs`, integration scenario. |
| Advanced scrubbing controls (pause/stop) | MISSING | Only start/resume via `zpool scrub`; no cancel/pause. No evidence of user request; listed as gap. |

## 3. Confirmed defects and risks found

1. **DEFECT (Medium, fixed in Stage B) — pool topology group labels omitted in the structured Status table.**
   `zfsmParsePoolDiagnosticStatus` skipped group header lines and stores `section` per row;
   `ZFSMPoolView.js` now renders labelled group rows for `logs`, `cache`, `spares`, `special`,
   `dedup` (and `data` on return), preserving per-row indentation and raw output. Tested in
   `tests/ui.test.mjs`; screenshot `docs/images/pool-status.png`; see `docs/UI_MOCKUPS.md`.

2. **DEFECT (Medium, fixed in Stage A) — unbounded audit log growth on the boot flash.**
   `zfsmAuditAppend` had no retention; daily files accumulated on `/boot/config/plugins/.../audit`.
   Stage A adds `zfsmAuditRetentionDays` (90), `zfsmAuditRetentionSweep`, `zfsmAuditRetentionRun`
   and a worker `files`-lane maintenance call. Test: `tests/audit-retention.test.mjs`.

3. **DEFECT (Low, fixed in Stage D) — input validation mismatch for snapshot file filter length.**
   `zfsmExplorerList` now validates filter length ≤255 before context/helper work, matching
   `zfsm-files.pl`; test `tests/acceptance-explorer-filter.test.mjs` verifies 255 reaches lookup
   while 256/1024/1025 are rejected with no ZFS or helper calls.

4. **FIXED (Stage C) — Zvol lifecycle management.** Inventory, snapshots, destroy, clone, holds, usage
   and VM identity checks already worked; Stage C adds volume creation (`-V`, optional `-b`, `-s`),
   native geometry readback, and reviewed `volsize` resize with consumer checks and danger-marked
   shrink. Covered by `tests/volume-management.test.mjs` and an actual-endpoint integration scenario.

5. **PARTIAL → IMPLEMENTED (Stage G) — maintenance history.** Monitor state transitions remain in `maintenance-history.json`; Pool Status now also records bounded, observed native scan history (`scan-history-<pool>.json`, max 100 entries) and shows it separately with observation times and an explicit "not a complete native history" notice. Tests: `tests/scan-history.test.mjs`.

6. **PARTIAL / NOT_VERIFIED — file metadata preservation.** rsync flags carry ACLs, xattrs,
   hardlinks and sparse modes, but no automated test asserts each; safe relative symbolic links
   are now supported (Stage H, policy in `docs/SYMLINK_SECURITY.md`), while special files remain
   refused. Hardlink/sparse-specific assertions and real-host ACL/xattr checks remain open.

## 4. Security review (evidence-based)

No confirmed authorization bypass or command injection was found in the reviewed paths:

- All native invocations use argv arrays with `bypass_shell` (`runProcess`,
  `zfsmStreamProcess`, `zfsmUsageProcess`) and bound time/output for read-only inventory.
- Admin requests require POST + CSRF token; a single command registry assigns locks, audit
  recording and destructive checks (`ZFSMCommands.php`); Destructive Mode is rechecked under the
  lock in `ZFSMAdmin.php`.
- Snapshot/file browsing uses Linux `openat2` with `BENEATH|NO_SYMLINKS|NO_XDEV` and pinned file
  descriptors; restore destination paths are revalidated before each publication with
  `RENAME_NOREPLACE` (`src/scripts/zfsm-files.pl`).
- Authentication/authorization is delegated to Unraid's session and CSRF token; the plugin
  validates both in `zfsmValidateRequest`. Any unauthenticated request is rejected by the page
  wrapper (`tests/endpoint.php` scenarios).
- Audit entries and job journals are allowlisted redacted structures; raw command output/password
  fields are discarded (`zfsmAuditFields`, `zfsmRedactJobData`; tests `tests/audit-details.test.mjs`,
  `tests/security.test.mjs`).
- SSH keys must be root-owned, not group/other readable, `known_hosts` non-empty; SSH uses
  `BatchMode=yes`, `StrictHostKeyChecking=yes`, `IdentitiesOnly=yes` (`ZFSMSyncoid.php`,
  tests `tests/ssh-credentials.test.mjs`).

Residual risks / limitations (not confirmed exploitable):

- Root/CSS-owner races: the code documents that ZFS itself is not transactional against an
  external root writer; preview + identity readback limits but cannot eliminate that race.
- Unraid flash (vfat) has no POSIX modes; trust checks explicitly tolerate only the documented
  plugin manifest path (`zfsmProtectionTrustedManifestFile`).
- Audit retention (Stage A) deletes plugin audit files older than 90 days; retention is a policy
  choice that is documented in README; no user-configurable setting was added (UI change would
  need a mockup).

## 5. Performance and reliability observations

- Inventory has a shared wall-clock deadline (`zfsm_inventory_deadline`, 45 s HTTP / 8 s
  monitor) implemented with `/usr/bin/timeout`; replication worker lists get 90 s / 45 s
  budgets (issue #7 fix, 2026.12.23.1). Tests cover budget accounting.
- Snapshot inventory fixtures: 1000 snapshots ~0.14 s, 10000 ~1.25 s (`docs/TESTING.md`).
- Worker queue reads use the cache keyed by inode/size/time; job history scans are bounded
  (20 000 records / 64 MiB per pass, 5000 batch deletes); file manager caps 200 entries per
  page, 100 000 entries per listing, 1000 selections, 1000 conflicts; restore caps 64 MiB
  manifest and 100 000 entries.
- Audit retention Stage A scans at most 4096 entries per daily pass; does not touch flash when
  the audit directory is absent; writes one small marker per day into tmpfs.
- No measured load/performance benchmarks were run in this session; existing fixture timings
  are from the repository history (`docs/TESTING.md`). Unraid OpenZFS 2.4.4 timings remain
  `NOT_VERIFIED`.

## 6. Test coverage summary (baseline before Stage A)

| Suite | Baseline result | Scope |
| --- | --- | --- |
| `npm test` (Node 24.24.0) | **756 / 756 pass** | Unit tests + PHP-WASM contract/parser tests (`tests/*.test.mjs`). |
| `npm run test:all` | Run in this session; see `docs/FINAL_ENGINEERING_REPORT.md` for final status | Unit + installer + GUI/Chromium + integration. Initial attempt on host lacked Playwright's pinned Chromium; rerun with `ZFSM_CHROME` set to installed Google Chrome. |
| `npm run test:native` | Not run before Stage A; see final report | Real Linux filesystem/copy/permission/lock tests in disposable container. Requires local disposable container; do not touch unrelated containers. |
| `python3 -B tests/installer.test.py` | See final report | Installer/lifecycle tests. |
| `npm run test:privacy` / `python3 tools/check-release.py` | See final report | Privacy / release hygiene. |
| Visual screenshots | `docs/images/` and `docs/images/manifest.json` exist (17 synthetic screenshots, source hashes recorded). No `artifacts/visual/` audit captures existed at baseline. | Existing screenshots cover overview, datasets, snapshots, file manager, restore review, actions, destroy review, policies, policy editor, replication, wizard, jobs, settings, themes, mobile. Missing: dedicated Properties tab, pool diagnostics, create-dataset dialog, error/recovery/loading states. |

Known test gaps verified by reading tests:

- Pool Status vdev section labels are covered by `tests/ui.test.mjs` (including return to data and hostile section text).
- Zvol creation/resize is covered by `tests/volume-management.test.mjs` and the integration scenario; real OpenZFS resize remains not run.
- No test for audit retention before Stage A; Stage A adds `tests/audit-retention.test.mjs`.
- No automated test for ACL/xattr/hardlink/sparse preservation in restore; native test checks
  content/uid/gid/mode/mtime.
- No test for Unraid 7.3.3 / OpenZFS 2.4.4 real host behavior in this session.

## 7. Recommended improvements (prioritized)

See `docs/FEATURE_ROADMAP.md` for user problem, gap, implementation and acceptance criteria.
Summary:

| Priority | Improvement | Status now | Implementation risk |
| --- | --- | --- | --- |
| P1 | Show vdev section/group labels in Pool Status topology | **Implemented in Stage B** | Low–Medium (display only; verified via `docs/images/pool-status.png`) |
| P1 | Zvol creation and resize with consumer checks | **Implemented in Stage C** (real-host ZFS `NOT_VERIFIED`) | High (new native mutations; simulated tests + integration pass) |
| P2 | Bound audit log storage (90-day retention) | **Implemented in Stage A** (pending final validation) | Low–Medium (plugin-owned files; safety checks + tests) |
| P2 | Observed scrub/resilver history | **Implemented in Stage G** | Low–Medium (bounded observed transitions; UI) |
| P2 | Filter length validation alignment | **Implemented in Stage D** | Low |
| P3 | Diagnostic bundle (sanitized) | **Implemented in Stage F** | Low–Medium (allowlisted/parsed fields only) |
| P3 | Compatibility/version report | **Implemented in Stage F** | Low |
| P3 | Symlink restore support (safe relative links) | **Implemented in Stage H** (special files remain refused) | High (security boundary; policy + native/real-ZFS scenario verification done) |

## 8. Dependencies and implementation risks

- **UI policy:** project rules require showing a before/after mockup before changing frontend
  layout or texts. Stages B, C, E/F, G and H recorded their mockups in `docs/UI_MOCKUPS.md`
  before implementation (the user requested the full plan and Stage H); no unrecorded UI text
  or layout change was made.
- **Real storage:** Zvol/scan history still need a disposable real OpenZFS 2.4.4 Unraid VM;
  Stage H safe symlink scenarios were additionally run on OpenZFS 2.3.9 in a disposable nested
  QEMU VM inside OrbStack (all 8 scenarios passed; that nested TCG stand did not finish the
  unrelated 10k-snapshot capture or SSH readback suites within their timeouts).
- **Release:** no push, tag, release or Unraid host access was performed. `VERSION` remains
  `2026.12.23.2`; release notes draft is in the final report, not in `CHANGELOG.md` (release
  tooling expects the next version section to match a new `VERSION`).
- **Data safety:** Stage A only removes regular single-link daily audit files inside the
  verified audit directory and skips symlinks, invalid names and anything else; it never touches
  jobs, settings, snapshots, datasets or recovery data.
