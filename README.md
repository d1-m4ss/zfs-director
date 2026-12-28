# ZFS Director

**English** · [Русский](README.ru.md)

Manage ZFS in Unraid, browse snapshots in a **Snapshot File Manager**, automate snapshot policies with **Sanoid**, and replicate datasets with the **Syncoid wizard**.

- **[Snapshot File Manager](#snapshot-file-manager):** browse folders in a restore point, select files, download a ZIP and review a file restore.
- **[Sanoid integration](#sanoid-snapshot-policies):** choose snapshot creation times, retention and protected removal of old snapshots; review External and Managed policies.
- **[Syncoid integration](#syncoid-replication):** create local or SSH replication jobs through Source → Destination → Schedule → Review, with progress and verified results in Jobs. The copy and its snapshots are kept **read-only**.

**[Download the Unraid installation ZIP](https://github.com/d1-m4ss/zfs-director/releases/download/2026.12.27.2/ZFS-Director-2026.12.27.2-Unraid.zip)** · [SHA256SUMS](https://github.com/d1-m4ss/zfs-director/releases/download/2026.12.27.2/SHA256SUMS) · [Installation and rollback](docs/INSTALLATION.md)

Every release passes the automated suite (`npm run test:all`: unit and PHP tests, Chromium GUI and integration checks). Installation, upgrades, ZFS operations and the GUI were verified on a physical Unraid 7.3.3 server with OpenZFS 2.4.4 for RC1 (2026-10-22). See [testing](docs/TESTING.md) for what is and is not covered.

<table>
<tr><th>Snapshot File Manager</th><th>Sanoid snapshot policies</th><th>Syncoid Replication Wizard</th></tr>
<tr>
<td><img src="docs/images/file-manager.png" alt="Snapshot File Manager with synthetic files" width="280"></td>
<td><img src="docs/images/policies.png" alt="Sanoid Managed and External policies with synthetic datasets" width="280"></td>
<td><img src="docs/images/replication-wizard.png" alt="Syncoid replication wizard with synthetic datasets" width="280"></td>
</tr>
</table>

## Install in Unraid

### From Community Applications (recommended)

1. Open the **Apps** tab and search for **ZFS Director**.
2. Click **Install**.
3. Open **Main → ZFS Director**.

### By plugin URL

Open **Plugins → Install Plugin**, paste this URL and click **Install**:

```text
https://raw.githubusercontent.com/d1-m4ss/zfs-director/main/plugin/zfs-director.plg
```

The installer downloads and verifies the ready-made package, creates its own storage and starts the background services. **No terminal activation or manual folder creation is needed.** Fresh configuration leaves Sanoid / Syncoid integration OFF. Existing settings, Jobs and schedules are preserved.

> **Replaces ZFS Master.** ZFS Director is a successor of ZFS Master and does not run alongside it. The installer backs up and removes ZFS Master code and old plugin registrations; Director settings, Jobs, recovery and schedules are preserved.

### Updates

New versions appear in **Plugins → Check for Updates** and in Community Applications. Installed from an older release URL (`…/releases/download/…/zfs-director.plg`)? Reinstall once from the URL above with **Force Install** so update checks follow new releases.

The [ZIP and checksums](https://github.com/d1-m4ss/zfs-director/releases/tag/2026.12.27.2) are also available. See [installation, upgrades and rollback](docs/INSTALLATION.md).

## Snapshot File Manager

### Browse, download and restore files

Open **Datasets → choose a filesystem dataset → File Manager**, select a snapshot and click **Open File Manager**. You can also open files from the snapshot list.

The Snapshot File Manager browses a selected snapshot, not the current writable directory. It supports directory navigation, filtering, sorting, pagination and multiple selection. Files and folders can be downloaded as a ZIP; see [ZIP downloads](#zip-downloads).

![Snapshot File Manager with generated example files](docs/images/file-manager.png)

For a restore, select the files, choose a destination and mode, then request a fresh review. The review shows the target, selection, size and conflicts before explicit confirmation. Overwrite recovery retains replaced content where the backend workflow provides it; inspect the result before discarding recovery material.
Symbolic links inside the snapshot are restored as links without following their targets, and can be included in ZIP downloads as Unix symlink entries. Only safe relative links that stay inside the snapshot root are selectable; absolute, escaping, chained-escaping links and special files (FIFOs, sockets, devices) are refused. The restore review lists every selected link path and target explicitly before confirmation (see [symbolic-link policy](docs/SYMLINK_SECURITY.md)).

![Reviewing a synthetic file restore](docs/images/restore-review.png)

### ZIP downloads

Select files or folders and press **Prepare ZIP**. Director checks the size first and picks the way itself:

| Selection | What happens |
| --- | --- |
| Up to 512 MiB | The ZIP is prepared in the background as a Job, takes space in the dataset and is kept for 1 hour, so it can be downloaded again |
| Over 512 MiB, or any size when the dataset is read-only | The ZIP is sent straight to the browser. Nothing is written to the pool and no Job is created. The size is known in advance, so the browser shows real progress |

![Sending a large synthetic selection straight to the browser](docs/images/zip-stream.png)

A download sent straight to the browser cannot be resumed: if it is interrupted, start it again. While it runs, ZFS keeps the snapshot busy. Deleting that snapshot or its dataset and exporting the pool are refused with `dataset is busy` until the download ends or is cancelled; a retention run or a replication that has to delete exactly this snapshot fails for the same reason and can be repeated afterwards.


### Create and inspect restore points

1. Select a dataset and open **Snapshots**.
2. Use **Take Snapshot** to review the selected dataset and optional descendants.
3. Search or filter the list; enable the recursive view when inspecting descendants.
4. Open an individual snapshot's operations or its File Manager.

Holds, clones and filesystem references can prevent deletion. A snapshot is a local restore point; it does not replace an independent backup.

![Synthetic snapshot list and operations](docs/images/snapshots.png)


## Sanoid snapshot policies

Find detection and the permission switch under **Settings → Sanoid / Syncoid Integration**. The **Snapshot Policies** and **Replication** navigation entries appear when compatible tools are installed, integration is allowed, and configuration/scheduler checks pass.

Sanoid / Syncoid is optional. **Enabling the integration allows Director to inspect and manage reviewed definitions; it does not automatically create policies, adopt external scripts or start replication.** Each definition has its own state and review workflow.

A policy separates:

- **When snapshots are created:** the time or minute within each enabled period.
- **How long they are retained:** the retention window for each period.
- **Whether old eligible snapshots may be removed:** a visible policy setting, subject to backend protection checks.

For example: hourly at `:00`, retain 24 hours; daily at `03:00`, retain 7 days. Times use the server's configured timezone. Short scheduler checks and the actual snapshot creation time are separate concepts; ordinary users do not need to write cron expressions. Advanced retains templates, exclusions and specialized settings.

![Creating a synthetic snapshot policy](docs/images/snapshot-policy.png)

### If Sanoid or Syncoid is not trusted

ZFS Director runs these tools as root, so it uses them only when nobody but root can change them or the folders above them. Director works with steini84's `unRAID6-Sanoid` plugin and with andrebrait's `Sanoid` fork of it. `unRAID6-Sanoid` versions before `2.3.0a` installed `/etc`, `/usr`, `/usr/local/sbin`, their programs and configuration files with mode `0777`. **Settings → Sanoid / Syncoid Integration** then lists the refused paths with the reason.

1. Update the Sanoid plugin on the **Plugins** page (`unRAID6-Sanoid`: `2.3.0a` or newer), then press **Recheck Sanoid / Syncoid**. That version repairs the permissions.
2. Anyone who could write to these paths could have changed the files. If you do not trust everyone who had that access, restart the server after the update so the plugins are installed again.
3. If you added a `chmod go-w` line for Sanoid to `/boot/config/go`, you can remove it after the update.
4. If paths are still listed, run the `chmod go-w` command shown there in the Unraid terminal and press **Recheck Sanoid / Syncoid** again. If the problem comes back after a reboot, add the command on its own line, exactly as shown, to the end of `/boot/config/go`.

If some listed items are not covered by the command, check their owner, type or permissions yourself.

### External and Managed remain separate

| Ownership | Meaning |
| --- | --- |
| External | Existing Sanoid configuration or scripts remain owned externally; Director displays them for inspection |
| Managed | Director stores and schedules a reviewed definition in its own persistent state |

A reviewed ownership transfer creates a disabled Managed definition only after the previous launcher is verified inactive. Director does not silently rewrite User Scripts or external schedules. A manual snapshot whose name resembles a Sanoid snapshot does not acquire Managed ownership from its name.

Managed creation uses Sanoid snapshot-taking separately from Director retention. Native pruning must not bypass Director's GUID ownership and protection checks. Foreign/manual snapshots, holds, clones and replication references are preserved when they cannot be safely approved for removal.

When a scheduled policy is refused or fails, Unraid sends one notification with the policies, the reason and a link to **Snapshot Policies**. A new one is sent when the reason changes, another policy fails, or a policy fails again after it had succeeded; it lists every policy that is failing at that moment. Runs started by hand report their result on the page and send no notification.

![Managed and External policies using generated data](docs/images/policies.png)


## Syncoid replication

The wizard separates **Source → Destination → Schedule → Review**. The Destination step starts with where the copy goes: **On this server** (a local pool) or **On another server (SSH)**, available when credentials, permissions and native prerequisites are valid. Schedules start at every hour; there is no every-minute replication preset.

An SSH destination needs an SSH key. Register it in **Settings → Sanoid / Syncoid Integration → SSH keys for remote replication**: enter the path to the private key and to `known_hosts`; Director stores only these paths. Both files must belong to root and the key must not be readable by others. Keep them on the flash drive under `/boot`, because `/root` is in RAM on Unraid and is cleared at reboot (shares under `/mnt/user` are usually writable by others and are refused). The card shows the exact `ssh-keygen` and `ssh-keyscan` commands.

Reviewing or saving a definition is not a transfer. Run and enable decisions are explicit. Syncoid exit status alone is not treated as verified replication success: receiver identity and checkpoint evidence are part of the result. Interrupted/resumable work remains visible for inspection. Changed files on the destination are never rolled back.

**The copy and its snapshots are read-only.** Files inside a ZFS snapshot can never be changed. The received dataset itself is different: ZFS leaves it writable, so Director sets `readonly=on` on it: files in the backup cannot be changed or deleted by accident, while snapshots can still be received and removed. Do not create snapshots on the copy itself: they block the next replication. A copy made by an earlier version becomes read-only at the next run. This also prevents a failure in which ZFS itself finishes removing files that were deleted but still open when the snapshot was taken, and then refuses the next snapshot; a copy that already has this problem is returned to its last received snapshot, but only when ZFS confirms that no file differs from it; the copy must be mounted for this check. To work with the copy, run `zfs set readonly=off <destination>`; Director respects that setting, but a changed copy cannot receive further snapshots. If the destination already contains datasets that the job does not manage, it stays writable and the job says so; datasets created below a read-only copy later inherit `readonly=on`. An SSH user other than root needs the ZFS permissions `readonly`, `diff`, `rollback` and `mount` for this. Without `readonly` the copy stays writable and the job says so; without the others Director may be unable to repair it. It is still replicated.

Each replication job has its own **Notify if a scheduled run is missed** option (on by default). When it is on and no verified copy has appeared for the longest gap between the job's scheduled runs plus 25% (at least one hour, rounded up to whole hours), Director raises a warning that names the job and its limit, for example 8 days 18 hours for a weekly job, 30 hours for a daily job and 2 hours for an hourly job. The warning text does not contain the age, so the Unraid notification is sent once, not every hour. The same warning appears when the last run was not verified. Turn the option off for one-off or manual replications. The Replication details show the current limit. Saving **0** as the legacy `replication_lag_hours` setting still disables all of these warnings; the option is no longer on the Settings screen.

![Synthetic replication wizard](docs/images/replication-wizard.png)

![Synthetic local replication definition and recorded result](docs/images/replication.png)


## What it does

| Area | Capabilities |
| --- | --- |
| Overview | Imported pools, health indicators, capacity and background-task activity |
| Datasets | Dataset tree, search/filtering, properties and space accounting |
| Dataset actions | Create, rename, edit properties, quotas, POSIX ACLs, encryption lock/unlock, clone and reviewed promotion where supported |
| Snapshots | Create, search, filter, recursive views, rename, hold/release, clone, reviewed deletion and dataset rollback |
| Snapshot File Manager | Browse snapshot files, download ZIP archives of any size and review file restores |
| Directory operations | Directory listings, move/rename, conversion to a dataset, guarded deletion and recovery inspection |
| Snapshot Policies | Sanoid policy review, explicit creation times, retention settings and External / Managed ownership |
| Replication | Syncoid wizard for local and SSH destinations, scheduling, read-only copies and verified-result reporting |
| Jobs | Requested operations, progress, errors, stage history, recovery controls, filtering, pagination and deleting finished records |
| Pool & Scrub | Native diagnostics, scrub progress, reviewed scrub requests and read-only inspection of native scheduling |

### Why Sanoid and Syncoid

We compared **Sanoid/Syncoid 2.2.0 and ZnapZend 0.23.6** in an isolated VM with real ZFS 2.2.2. The study covered snapshots, retention, replication, fault injection and recovery after VM restarts.

| Check | Sanoid / Syncoid | ZnapZend |
| --- | --- | --- |
| Real ZFS scenarios | 12/12 passed | 12/12 passed after adapter workarounds |
| Fault injection and data safety | 12/12 passed | 10/12 passed |
| Foreign objects, interrupted increments and retention | 4/5 passed | 3/4 passed |
| Normal VM reboot | 6/6 passed | 5/5 passed |
| VM hard reset during a transfer | 4/4 passed | 3/4 passed |
| Interrupted initial transfer with receiver protection | Resumed through a resume token; data matched | Required manual recovery of the incomplete receiver |
| Dedicated backend daemon | Not required | Required, approximately 32 MB RSS |

**We selected Sanoid + Syncoid** for resumable transfers, clearer failure reporting and operation without a dedicated daemon. Both tools could return zero while a foreign receiver snapshot blocked progress, so Director verifies the receiver's actual state. See the [comparison results and measurements](docs/TESTING.md#backend-comparison) for the findings behind this choice.

![Overview with two synthetic storage pools](docs/images/overview.png)


## A quieter workspace

The dataset tree sits beside the selected object's details. A dataset has five tabs, **Overview, Properties, Snapshots, File Manager and Actions**. The selected tab is retained when navigating between compatible objects, making it easier to inspect snapshots across several datasets.

Overview starts with a **Status** card: pool health and any job that needs attention, with a link to it. While an operation holds the lock, a **Running now** bar on every screen names it, and actions that would wait for it say so.

If the background services did not start after a reboot, Overview and Jobs say that ZFS Director is paused, how many scheduled policies and replications are not running, and why; **Start now** tries again. Unraid also sends one notification.

![Synthetic Overview while the background services are paused](docs/images/paused.png)

The interface uses a dense, neutral zinc palette with consistent semantic colours and compact controls; technical values such as paths, GUIDs and timestamps use a monospace face. Themes include **Black, Gray, White and Azure**, plus **Unraid (auto)** to inherit the host theme. The interface adapts to narrow screens. Dialogs keep long reviews inside a bounded window rather than extending the entire page.

![Dataset workspace with synthetic projects and storage statistics](docs/images/datasets.png)

The **Pool & Scrub** status table keeps native vdev groups separate: devices in `logs`, `cache`, `spares`, `special` and `dedup` appear under labelled section rows instead of the data-vdev indentation, and the raw `zpool status` output stays available below the table.

![Pool status with labelled vdev sections](docs/images/pool-status.png)

<details>
<summary>Other themes and a narrow screen</summary>

![Gray theme](docs/images/theme-gray.png)

![White theme](docs/images/theme-light.png)

![Azure theme](docs/images/theme-azure.png)

<img src="docs/images/mobile.png" alt="Synthetic overview on a narrow screen" width="390">

</details>


## Letting hard disks sleep

Reading datasets and snapshots wakes sleeping disks; reading pool health and capacity does not. Director therefore treats the two kinds of pools separately in **Settings → General settings**:

- **Refresh interval: HDD** is **No refresh** by default. Pools on hard disks are read only when you press **Refresh** or **Check now**.
- **Refresh interval: SSD / NVMe** is **30 seconds** by default and works while the page is open.

A pool counts as SSD only when every one of its devices is known to be solid-state. Mixed, virtual and unrecognized devices are treated as hard disks.

![A synthetic hard disk pool shown from the last check](docs/images/hdd-last-check.png)

The page opens from the last result, which Director keeps in the server's RAM, and shows how old it is. Refresh the pool before making changes: operations are not started from an old result. After a server restart there is no stored result yet, so the page shows current health and capacity and offers **Check now**. With **No refresh**, File Manager also asks before it reads a snapshot of a pool on hard disks.

This covers the open page and its background checks. Scheduled snapshot policies, replications and scrubs still read the disks when they run.

> **Updating from a version with a single refresh interval:** if you have ever saved Settings, your refresh interval is kept and applies to both kinds of disks; set **Refresh interval: HDD** to **No refresh** to let hard disks sleep. If you have never saved Settings, the new defaults apply at once.

## Dataset and directory actions

![Dataset actions with generated data](docs/images/actions.png)

**Actions** is a compact list of operations with destructive ones separated into a **Danger zone**. Each action opens a modal editor followed by a separate review step. The header and footer stay available while long content scrolls inside. **Back** returns to the editor; **Close** dismisses the window and returns focus. Closing a window does not undo a request already accepted by the backend.

![Bounded review before a synthetic dataset deletion](docs/images/deletion-review.png)

Destructive operations require the appropriate mode, fresh inventory, target identity and the operation-specific acknowledgment. Dataset/snapshot deletion uses a fresh server preview of the exact scope, including GUIDs and dependencies. Pool-root destruction is refused. Force does not mean stopping applications, releasing holds or destroying unrelated clones.

A verified read-only Docker mount of a parent does not block deletion of every ordinary child directory. Writable or unknown access, references to the selected directory or its contents, and nested mounts remain protected. The worker rechecks dependencies before execution.

**Create dataset** can create a **Volume (Zvol)** with a required size, optional block size and sparse flag instead of a filesystem. On an existing volume, **Properties → Volume size** asks for a server preview before saving: it shows the current and requested size, blocks the change when a known VM disk or mounted device uses the volume, marks a shrink as dangerous with the exact size change, and blocks shrinking when VM or mount usage cannot be verified (growth shows a warning). After applying, Director reads back the native size and GUID and leaves any partial failure for inspection.

### Convert a directory without discarding its original

Conversion is a background Job. Stop every writer first, allow room for the copies, and inspect the verified result before restarting writers. The operation copies through a confined workflow and retains the original for recovery.

New retained originals use a recognizable name such as `incoming_archived_<date-time>`. Older recovery names are preserved. Internal `.zfsm-mutation-*` working directories are normally hidden from the dataset tree and can be inspected through Jobs / recovery files. They must not be treated as ordinary disposable folders: unfinished work and retained data remain protected. Cleanup of eligible completed temporary data requires a fresh reviewed operation. Files replaced by a file restore are kept in `.zfsm-restore-<id>/replaced`; the folder carries a short description (date, snapshot, destination) that **Show recovery files** displays even after the job record has been deleted, and **Delete retained files** removes it after the usual deletion review. It is refused while a restore that did not finish still points at the folder (open that job in Jobs first); nothing inside the folder can be deleted separately.


## Jobs: activity, progress and recovery

Jobs lists only functional work: directory conversion, file restore and ZIP preparation, dataset or directory deletion, requests refused before they started, replication runs (scheduled or manual) and manual snapshot-policy runs (**Run now**). Quick actions, scrub, downloads and scheduled snapshot checks are not listed. A scheduled snapshot check that keeps failing is shown on its policy in **Snapshot Policies** and in the Overview status summary instead.

Snapshot policies, replication and file jobs run in three separate background lanes, so a long replication does not delay scheduled snapshots, restores or ZIP downloads. A snapshot policy still waits while a local replication is receiving into its dataset.

- Each card names the process, its source and destination, how it started and how it ended, in plain words (for example **Running: copying files** or **Failed:** followed by the reason).
- A failed quick action (for example a refused snapshot) is not kept as a job: its error is shown in the action dialog and recorded in the audit log.
- After a successful action the dialog shows only its result and a Close button.
- Progress is numeric when a meaningful measure is available; otherwise the current stage is shown without inventing a percentage.
- Errors show the affected operation and available safe context.
- Stage history helps distinguish copying, verification, publication and recovery.
- Eligible retention deletion with protected snapshots left intact is reported as **Completed with warnings**, with an explanatory result.
- Filters separate operation types and attention states. Pagination defaults to **10 records**, with larger page sizes available.
- **Delete finished jobs** deletes, at once and on every page, the records of finished jobs that match the current filters; tick **Everything** to ignore the filters. A line above the list reports what was deleted and what was kept. With **Everything** ticked, records that need attention (interrupted deletions, conversions or restores that need recovery, unreadable records) are deleted too; only running jobs and records that hold a snapshot stay. A record is only a record: the files it pointed to are never touched and stay on disk (see **Show recovery files**). Without **Everything** those records are kept. After such a record is deleted, the protection it gave to the files it saved is gone; the files themselves stay. The same jobs are kept as by the automatic cleanup. Deleting a ZIP record also deletes its ZIP file (if the file cannot be removed, the record stays); a record that still holds a snapshot is kept and says so.
- Recovery controls appear only where the backend supports them; completed or unsafe work is not silently resumed.

![Synthetic Jobs with conversion progress, a retention warning and pagination](docs/images/jobs.png)

### Keeping history bounded

Finished jobs are deleted automatically after **7 days** by default. Change it in **Settings → Keep finished jobs for**: 1 day, 7 days, 30 days or Always. The check runs hourly. Only running jobs, jobs that hold a snapshot or a ZIP that is still on disk, and conversions and file restores that may own saved data are kept; **Delete finished jobs** follows the same rules. The newest result of each policy and replication stays on the Snapshot Policies and Replication screens. Datasets, snapshots and files are never touched.

Administrative audit files on the flash drive are removed automatically after **90 days**; the daily cleanup runs with the background service. Only plugin audit files with a valid daily name are removed; other files in the audit folder stay. Settings, Jobs and recovery data are unaffected.

**Settings → Compatibility & diagnostics** shows read-only PHP, kernel, Unraid, OpenZFS, Sanoid and Syncoid versions on request and downloads a sanitized support bundle (parsed pool diagnostics, job summaries and allowed audit entries; no secrets or file contents). Pool Status also keeps a bounded **Observed scan history** of native scan changes with observation times; it is not a complete native scrub history.


## Requirements and state

The target environment is **Unraid 7.3.3 with OpenZFS 2.4.4**. Native helper prerequisites are checked at runtime. Optional Data Protection requires a compatible trusted Sanoid / Syncoid installation.

Director creates and manages its persistent and temporary storage automatically. Upgrades preserve existing settings and journals. Do not replace current state with an old code backup during rollback.

A trusted path/ownership failure is a reason to inspect the installation, not to apply a recursive chmod. Existing external schedules are never permission-repaired or adopted automatically.

![Synthetic integration detection and settings](docs/images/settings.png)


## Repository

```text
src/                 Plugin runtime, frontend and native helpers
tests/               Regression, GUI and integration tests
tools/               Package builder and release checks
docs/                Installation, development and testing guides
docs/images/         Screenshots using fictional data
docs/preview/        Synthetic demonstration and screenshot tools
```

## License and acknowledgments

[GPL-2.0-or-later](LICENSE).

Based on [ZFS Master](https://github.com/IkerSaint/ZFS-Master-Unraid) by [Carlos Rodriguez (IkerSaint)](https://github.com/IkerSaint), copyright 2021. Upstream attribution and retained notices are documented in [NOTICE.md](NOTICE.md).


## For developers

Source builds, tests and the synthetic preview are documented in the [developer guide](docs/DEVELOPMENT.md). They are not installation requirements.
