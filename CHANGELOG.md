### 2026.12.30.2

Fixes and performance improvements for **Snapshot File Manager / Diff**:

- **Dedicated non-blocking Diff worker lane:** read-only snapshot comparisons now run on their own `diff` worker lane without acquiring the global operation lock, so scheduled snapshot policies, replications, and manual snapshot or dataset operations are never delayed while a diff runs.
- **Restore & download modified files inside renamed folders:** when a directory is renamed and a file inside it is modified, selecting the `Older (From)` version now resolves the file's original pre-rename path for both restore and ZIP download.
- **Streaming NDJSON diff cache:** Diff results are now written and paged as line-delimited JSON so reading pages of up to 100,000 changes stays within a few megabytes of PHP memory.
- **Fixed:** switching the **Compare with** target or opening a newly completed comparison via **Show diff** now clears any stale row selection from the previous diff.

### 2026.12.30.1

Unified **Snapshot File Manager / Diff**: compare any two snapshots of the same dataset — or compare a snapshot against Current data natively via `zfs diff -FH` without creating a temporary snapshot — directly inside the Snapshot File Manager. Diff starts Off by default so normal browsing stays instant and never wakes sleeping HDDs.

- **Older (From) → Newer (To) ordering:** snapshots are always ordered chronologically (by `creation` / `createtxg`, with a notice if sides were swapped), with an instant `written@from` pre-check before starting.
- **Filters, views & labels:** switch between **Folders** and **All changes**, filter by `Added`, `Modified`, `Deleted` and `Renamed`, search by name, and see lazy visible-page `Attributes only`, `and modified` and `Replaced` indicators.
- **Huge datasets (>100,000 changes):** switches automatically to a Top-level folders breakdown with multi-level `Compare folder` drill-down.
- **Non-blocking background worker & Jobs:** keep browsing below while a comparison runs (with elapsed timer and Cancel); runs taking 30 seconds or longer send a single Unraid notification. Results are cached in RAM (24 hours for snapshot diffs, up to 20 cached; 1 hour for live diffs), reopen from **Jobs → Open Diff** without waking sleeping HDDs, can be deleted manually from Jobs, and are automatically invalidated when compared snapshots or datasets are destroyed or rolled back.
- **Direct Download & Restore from Diff:** restore single or bulk selections with a **Version** chooser (`Older (From)` / `Newer (To)`), GUID verification, conflict preview and non-following symlink safety. Temporary snapshot holds are released by immutable GUID across the pool even after a snapshot or dataset rename.
- **Fixed:** periodic 30-second background refreshes and `Running now` updates no longer close an open Snapshot File Manager window; added dedicated responsive 6-column mobile layout for Diff tables and controls.

### 2026.12.28.1

Replication copies are now read-only. ZFS leaves a received dataset writable; Director now sets `readonly=on` on it, so files in a backup cannot be changed or deleted by accident. Snapshots on the copy can still be received and removed, so Sanoid can still prune old ones. Do not create snapshots on the copy: one that the source does not have blocks the next replication. Existing copies become read-only at their next run. To write to a copy, run `zfs set readonly=off` on it; Director leaves that setting alone. A copy that already contains datasets the job does not manage stays writable, and the job says so.

Fixed: a replication could fail on every run with "Native transfer failed (exit 2)". It happened when a file was deleted but still open while the snapshot was taken: ZFS finished removing it in the mounted copy and then refused the next snapshot. Read-only copies prevent this. A copy that already has the problem is repaired at the next run, only when ZFS confirms that no file differs from its last snapshot. The copy must be mounted for this check.

If files on a copy were changed, nothing is rolled back and the replication stops. If the copy is mounted and read-only, the job also names the first changed files. Other failed transfers now show the reason that ZFS gave.

### 2026.12.27.2

Fixed: **Needs attention** on the Snapshot Policies page stayed at 0 when a scheduled policy was failing. It now counts such policies.

### 2026.12.27.1

Unraid now sends a notification when a scheduled snapshot policy is refused or fails, for example because its dataset was replaced or the Sanoid integration is off. It names the policies and the reason and opens **Snapshot Policies**. Each failure is reported once, also after a reboot. A new notification comes when the reason changes, another policy fails, or a policy fails again after it had succeeded; it lists every policy that is failing at that moment. A check that could not run because the array was being stopped is not a failure.

In Overview and Datasets, **Refresh** now shows in the header what is being checked, for how long, and whether it succeeded. If some pools could not be read it says how many, and that message stays until they are read or you start another check.

The Plugins page shows the ZFS Director icon.

Fixed: a manual run that failed, or a run that was cancelled or interrupted, could hide an earlier failure of the schedule of the same policy. That failure now stays visible until the policy succeeds, also after **Delete finished jobs**.

Fixed: when several notifications were due in the same second, Unraid kept only the first one. A notification service that does not answer no longer holds up health checks, updates or removal of the plugin. When the boot device is full or read-only, health warnings still arrive and are not repeated every minute.

Fixed: a ZIP or a file restore whose snapshot could not be released at first, for example because the pool was not imported yet, now returns to its real result once the snapshot is released.

Fixed: **Start now** no longer leaves an ended process behind when the start takes longer than 10 seconds, and its message no longer mentions a reboot when there was none.

### 2026.12.26.1

Fixed: after a server reboot ZFS Director could stay paused, so scheduled snapshots and replications did not run and nothing said so. It happened when another installed plugin has its own schedule. Director now starts during boot, tries again when the array starts, and still never removes a cron entry that no plugin has saved. A ZIP that was still kept, or a job that the reboot interrupted, no longer keeps it paused; an interrupted job is shown in Jobs and is never repeated without your approval. If you are affected, installing this update starts the services at once.

If Director is paused, Overview and Jobs now say so, give the reason and offer **Start now**. When snapshot policies or replications are enabled, Unraid also sends one notification. The reason is written to the system log.

Hard disks can sleep while ZFS Director is open. Settings now has two refresh intervals: HDD (default: No refresh) and SSD / NVMe (default: 30 seconds). The page opens from the last result, which is kept in the server's RAM, and shows its age; pools on hard disks are read only when you press Refresh or Check now. Pool health and capacity stay current, because reading them does not wake disks. A pool counts as SSD only when all of its devices are known to be solid-state. Scheduled policies, replications and scrubs still read the disks when they run. If you have saved Settings before, your interval is kept for both kinds of disks: set HDD to No refresh to let them sleep. If you have never saved Settings, the new defaults apply at once.

Large selections in Snapshot File Manager download without temporary space. Up to 512 MiB the ZIP is prepared in the background as before; larger selections, and any selection from a read-only dataset, are sent straight to the browser with real download progress. Such a download cannot be resumed, and until it ends ZFS refuses to delete that snapshot or its dataset or to export the pool ("dataset is busy").

Snapshot File Manager shows that a folder is being read and explains when hard disks may be waking up. When the pool is on hard disks and automatic refresh is off, it asks before it reads the snapshot.

A ZIP or a file restore now stops with an error when something inside a selected folder cannot be read. Before, such a file was left out without a message and the ZIP or restore was reported as successful.

Reviews of deletion, rollback and other control actions are easier to read, sizes no longer wrap in the middle of a value, and the confirmation of a snapshot policy lists what will be created, kept and deleted, also when all periods are set to zero.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.25.3

Added the ZFS Director icon under `images/zfs.master.ui.png` (and updated the matching plugin icon PNGs and page `Tag`) using the blue ZFS Director emblem so Unraid Settings tiles display the plugin icon instead of the default fallback icon.

Simplified the Unraid menu location selector to two choices — `Main tab (default)` and `Settings only (hide Main tab)` — and restricted the `Settings → User Utilities` shortcut (`ZFSMasterSettings.page`) to `Main:2` mode so ZFS Director never appears in two menu sections at once.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.25.2

Settings → General settings now includes an Unraid menu location selector stored in `zfs.master.ui.cfg` so the choice survives reboots and plugin updates. Users can keep ZFS Director on the Main tab (`Main:2`, default), move it to Tools → Unraid OS (`UNRAID-OS`) as a dedicated full page, or place it under Settings → User Utilities only (`Utilities`) to hide the Main tab without duplicating the Settings icon. Direct routes and notification links remain valid in every mode.

When ZFS Director stays on Main and Unraid is configured for Non-tabbed view, the workspace header shows a Collapse / Expand toggle remembered per browser. Collapsing reduces the block to a single compact summary bar and pauses background inventory, Jobs, diagnostics and protection polling until expanded; deep links open expanded automatically, while Tabbed view and dedicated Tools / Settings pages stay unchanged.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.25.1

Pool status now labels native vdev sections: logs, cache, spares, special and dedup devices appear under explicit group rows instead of sharing the data-vdev indentation; the raw zpool output remains available.

Create dataset can create a Volume (Zvol) with a required size, optional block size and sparse flag, and verifies the native geometry and GUID after creation. Existing Zvols get a Volume size field in Properties with a signed preview, VM, mount, holder and swap consumer checks, a danger-styled shrink confirmation, Destructive Mode required for shrinking, and native size/GUID readback after applying.

Snapshot File Manager now restores safe relative symbolic links as links without following their targets and includes them as Unix symlink entries in ZIP downloads. Local Linux restore allows valid POSIX target names while refusing absolute, escaping, cyclic or special-file targets; ZIP archives additionally reject Windows-unsafe entry names and link targets, and the restore review lists every selected link target explicitly.

Remote SSH replication probes now capture stderr separately from stdout so shell startup warnings on stderr (such as locale warnings) no longer fail receiver inventory readback while exit codes and bounded error diagnostics are preserved on failure.

Administrative audit logs on the flash drive are automatically pruned after 90 days by the background service without touching settings, Jobs or recovery data. Snapshot file search rejects filters longer than 255 bytes before any ZFS or helper call. Settings adds a read-only Compatibility & diagnostics card that reports PHP, kernel, Unraid, OpenZFS, Sanoid and Syncoid versions and downloads a sanitized JSON support bundle with private paths and raw CLI output stripped. Pool status keeps a bounded Observed scan history of changed native scan states, deduplicated by scan header so ongoing scrubs do not rewrite flash state every minute.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.23.2

Restoring files from a snapshot copies only the selected files and folders. Before, a restore also brought along the other files, hidden files and folders lying directly in the snapshot root (folders without their contents): restoring one `notes.txt` into a new folder could add its neighbours as well. When restoring to the original location or an existing folder, the extra entries were not placed among the current files but could be left in the `.zfsm-restore-<id>` folder. The restored folder still takes the owner, permissions and times of the snapshot root, and the copy check before publication still compares them.

The "Stop processes" button in the destroy review no longer offers to stop Samba client connections and helpers. Samba renames its child processes after the client address, service or domain (for example `smbd[10.0.0.5]`, `smbd-notifyd`, `wb[WORKGROUP]`, `wb-idmap`), and these names were not matched against the protected list; they are now protected like `smbd` itself.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.23.1

A replication job of a large dataset tree, once queued, no longer stops before the transfer because reading the snapshot lists took longer than 15 seconds, which could happen on slow or busy disks when the ZFS metadata was not cached. A running job now allows up to 90 seconds for each source and destination snapshot list and up to 45 seconds for the interrupted-receive check, for local and SSH destinations. The interrupted-receive check reads only filesystems and volumes instead of every snapshot. "Inspect before running" and the replication review keep the 15-second limit per check, so on a cold cache a manual start may need a second try once the first check has warmed it.

If one of these checks still times out, the message names it, for example `ZFS inventory timed out while running zfs (destination snapshot inventory)`. Snapshot selection, lineage checks and the transfer itself are unchanged.

A replication that fails before Syncoid is started, for example because such a check timed out, is now shown in Jobs as Failed with its reason instead of "Interrupted: check the destination", because nothing was sent; a changed source or destination identity and any failure after Syncoid was started still ask for an inspection, and the identity case is now labelled "Needs review: source or destination changed".

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.20.3

Pool warnings sent to Unraid notifications are quieter and more accurate. A replication that is queued or running is no longer reported as "last run not verified" or "no verified copy for longer than expected" while it is still working; a run stuck for longer than the alert limit is still reported. When the warning list of a pool changes several times within five minutes at the same severity, one notification is sent with the settled list after the five minutes instead of one per change; a change of severity is still sent immediately, and recovery clears the state without a notification. Destination snapshots that are newer than the newest common snapshot still block replication, because Director never rolls the destination back.

The Snapshots tab no longer flashes a red "Inventory is stale" error (or a grey loading notice) during a background refresh: the rows stay in place, actions are disabled until the refresh finishes, and the red error appears only if the refresh fails or the inventory stays stale. In the large window, the pool selector rows share the same columns, so the status dot, health and capacity line up for pools with names of different lengths.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.20.2

The workspace interface has a new compact, dense design. It uses a neutral zinc palette with one token layer that all five themes override (Unraid auto, Black, Gray, White and Azure), 6 px and 8 px corner radii, Inter (or the system UI font when Inter is not installed) for text and a monospace face with tabular figures for technical values such as paths, GUIDs, sizes and timestamps. No fonts are bundled. The dataset Actions tab is a compact list of operations with destructive ones grouped in a Danger zone, and dialogs, tables, forms, Jobs, Snapshot Policies, Replication and Settings follow the same rules.

Fixes made while reviewing the new design: action buttons keep their hover and danger states (a later style rule no longer overrides them), invalid negative margins were removed, the snapshot policy and replication dialogs fit narrow phone screens, the Unraid (auto) theme falls back to readable colours when the host page provides light colours, muted text meets 4.5:1 contrast on all surfaces of the built-in themes (Unraid auto depends on the host colours), and the Jobs toolbar controls are aligned on one line. Redundant overridden style rules were removed without changing the rendered result.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.20.1

A replication job left with the default name "Replication" no longer repeats itself in pool warnings, failed-run alerts or the run progress card: those alerts use the source and destination instead, for example `Replication "cache/immich → backup/immich": no verified copy for longer than expected (limit: 30 hours).` Explicitly named jobs keep their own names, and the progress card follows the same fallback.

When "Inspect before running" is blocked by destination snapshots outside the source lineage, the dialog now groups them by snapshot name and shows the destination root and child datasets instead of repeating one line per dataset. It explains that the listed snapshots must be removed on the destination, keeps the existing snapshot table and no-rollback warning, and adds an "Open destination Snapshots" button for local destinations. The button opens the destination dataset's Snapshots tab with the "Dataset and descendants" scope and highlights the blocking rows, labelled "Remove to unblock replication", without selecting them. The highlight follows scope, tab and dataset switches and stale refreshes, and clears once the snapshots are gone. Remote destinations show the guidance without the local button; if a local destination is no longer available in the Datasets view, the dialog reports it and suggests refreshing.

The Replication table now wraps long destination paths and last-verified dates inside their columns on Unraid so they no longer overlap, while outcome badges remain on one line.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.19.1

Unraid's flash drive does not store POSIX file permissions, so plugin manifests in /boot/config/plugins can be reported as writable by group and others (0666). ZFS Director's manifest trust check refused such manifests, so with the andrebrait Sanoid plugin Integration Settings could show the plugin as not installed with "Not detected", and after fixing that file the Director's own plugin manifest could stop scheduled jobs with "Director cron plugin namespace is missing or ambiguous; schedules remain unchanged." Root-owned regular .plg plugin manifests placed directly in /boot/config/plugins are now accepted whatever their group and other write bits say; their folders must still be owned by root and not writable by group or others, and every other path ZFS Director trusts (Sanoid and Syncoid programs, update_cron, /bin/bash, credentials, /etc and /usr paths) keeps the strict permission check.

When a plugin manifest is still refused only because group or others can write to it, the message now names the exact file or folder and the repair command: chmod 644 for a file, chmod 755 for a folder.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.14.2

The workspace interface has been refined across all screens. On Datasets, the tab bar now sits inside the selected dataset pane, Actions is a regular tab in the same strip with a responsive action grid and grouped disabled hints, the top bar collapses to a single row on desktop, tree nesting indentation is clearer, and search clearing moved inside the search field.

On Overview, Storage pools now align health, state and capacity into straight columns with tabular figures, and mobile KPI cards no longer clip horizontally. On Snapshots, metadata wraps cleanly below each snapshot name so all columns and actions stay visible without horizontal clipping. Snapshot Policies and Replication now use a neutral table header, keep the selected row highlight on hover, and keep the inspector action buttons visible in a sticky footer. Jobs progress bars are rounded in theme colors with filters separated from cleanup actions, Pool & scrub sections are visually separated from the dataset return strip, destructive confirmation buttons use consistent danger styling, and dark-theme scrollbars are softened.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.14.1

andrebrait's Sanoid plugin (the maintained fork of unRAID6-Sanoid) is now recognized. With it, Integration Settings reported that the Sanoid plugin was not installed although Sanoid worked from the command line. A sanoid.conf kept in /boot/config/plugins/sanoid is listed as External, like the one of the older plugin.

steini84's unRAID6-Sanoid plugin fixed its world-writable permissions in version 2.3.0a. The repair card in Integration Settings and the README now say to update that plugin first; the chmod go-w command stays for paths that are still refused. A chmod line added to /boot/config/go for the old plugin version can be removed. What ZFS Director trusts has not changed.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.12.01.1

When Sanoid or Syncoid is refused as untrusted, Integration Settings now names each file or folder that causes it and says why, instead of showing only "Not detected". For paths under /etc and /usr that group or others can write to, it shows a chmod go-w command to run; the command also covers findoid and sleepymutex from the same package, although Director does not run them. A program that is missing is reported as not found. The Sanoid 2.3.0 plugin package causes this: it installs /etc, /usr, /usr/local/sbin, its programs and its configuration files with mode 0777. What ZFS Director trusts has not changed.

A plain chmod line in /boot/config/go that names Sanoid files, such as the repair above, is no longer treated as an External schedule that blocks managed jobs.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.20.1

Snapshot policies now delete their expired snapshots on datasets that are replicated. Every snapshot of a replication source used to count as needed by the replication, so nothing there was ever deleted. Now only the replication's last verified base (usually syncoid's own sync snapshot) and anything newer are kept; with no verified run on record everything is kept as before. Snapshots not created by the policy are still never deleted. A scheduled check now plans deletion only right after it created a new snapshot, instead of every minute; manual runs and deletion-only policies still plan it every time.

A snapshot policy check that has nothing to delete except protected snapshots (replication bases, held snapshots or snapshots the policy did not create) is now a normal result. It used to be reported as failed on every minute-by-minute check and kept a Jobs record for each one. A scheduled run that starts in the same second as other schedules now waits up to a minute for the protection configuration instead of two seconds; before, a replication could be skipped for the whole day without any record. When a scheduled run cannot start, the reason is now written to the system log.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.19.2

An update no longer stops because a scheduled snapshot check is running. Snapshot policies check every minute, so an update almost always found one in progress and refused. The installer now pauses new checks, waits up to 5 minutes for the running one to finish, drops checks that had not started yet (the next minute queues them again), and then updates. Jobs you started yourself still pause the update as before. The installation log is shorter: per-file checksum and syntax-check lines are no longer printed.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.19.1

The missed-run alert now counts from when the last verified replication run finished. It used to count from the creation time of the oldest transferred snapshot, so a recursive job with a child dataset that had no new snapshots, or a run with nothing new to send, was reported as missed although it ran on schedule.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.15.4

Each replication job now has its own "Notify if a scheduled run is missed" option, on by default, which replaces the single 24-hour limit for all jobs. The limit comes from the job's schedule: the longest gap between its scheduled runs plus 25% (at least one hour), so a weekly replication no longer triggers a warning after a day. The notification no longer contains the age of the last verified copy, so it is sent once instead of every hour while it stays active. The global age setting was removed from the Settings screen; a stored value of 0 still turns all of these warnings off.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.15.3

The warning about an old verified replication now names the replication task and says how old its last verified copy is, instead of showing an internal ID.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.15.2

Delete finished jobs with Everything ticked now deletes every record except running work and records that hold a snapshot, including records that need attention; the files they pointed to are never touched and stay on disk. Without Everything such records are kept and the message says how to delete them, and an interrupted deletion shows one clear status on its card.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.15.1

A job record that cannot be read is now shown as Unreadable job with a plain status, and the leftovers of the old internal cards are gone from Jobs. The checks behind the plugin now also run against real OpenZFS 2.4.1, including SSH replication, restoring a file from a snapshot and deleting a dataset.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.14.4

Delete finished jobs now removes every finished record and the newest results are saved first; one unreadable journal no longer stops the cleanup, and unreadable settings never delete anything. Every Jobs card says in plain words what the process was, where it went, how it started and how it ended, including conversion, restore and ZIP cards. The Everything switch and the delete message reset when you change a filter or leave Jobs, and a delete error stays on screen. A scheduled policy check no longer gets an Open in Jobs link on the Running now bar. After a successful action the dialog shows only the result and a Close button; a partial or failed result keeps the form for a retry. A failed quick action and a refused restore no longer write hidden records to the flash drive; the error is shown in the dialog and kept in the audit log. Scrub and download progress is now kept in memory instead of on the flash drive. A snapshot policy whose scheduled check keeps failing now shows the reason, how many times and since when on its row, and the Overview names it with an Open policy link; the line goes away after the next check passes. Settings no longer has the Show folders in the tree list; folders are shown or hidden from a dataset's Actions menu, and the saved choice is kept. Properties no longer print Source: Unknown. Files replaced by a restore now stay identifiable after their job expires: the folder has a short description (date, snapshot and destination), Show recovery files displays it, and Delete retained files removes the folder after the usual deletion review, but only while no unfinished restore (running, failed or needing inspection) still points at it. Deleting the record of a ZIP, with the button or the automatic cleanup, now also deletes its ZIP file; if the file cannot be removed the record stays and the message says why. A record that holds a snapshot is kept, and its card says so.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.14.3

Jobs lists only functional work: directory conversion, file restore and ZIP preparation, dataset or directory deletion, requests refused before they started, replication runs, and manual snapshot-policy runs. Quick actions, scrub, downloads and scheduled snapshot checks no longer appear, and the Clean job history entry is gone. Finished jobs are deleted after 7 days by default; Settings has a new Keep finished jobs for option (1 day, 7 days, 30 days or Always). One Delete finished jobs button and an Everything checkbox replace the three clear and restore buttons; the button deletes at once, on every page, whatever matches the filters. The Jobs badge counts only running jobs. The long storage explanation is now one short line.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.14.2

A scheduled Sanoid or Syncoid run that is refused before it starts (for example, Sanoid is missing) is now recorded once instead of every minute; repeats only raise a counter, and old duplicates are folded away by the hourly cleanup. Jobs has a new Delete finished jobs button that removes the records of all finished jobs; running jobs, jobs that hold a snapshot, a ZIP or recovery data, and the latest result of each policy and replication are kept. Clear finished on this page now also hides failed jobs. The Administrative History screen is gone: quick actions stay in the audit log, and errors are in Jobs.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.14.1

Snapshot policies, replication and file jobs now run in three separate background lanes, so a long replication no longer delays scheduled snapshots, restores or file operations; a policy waits while a local replication is receiving into its dataset. SSH keys for remote replication are registered in Settings: only the key and known_hosts paths are stored, and keys under /boot survive a reboot. One switch turns Sanoid/Syncoid integration on or off. The replication wizard first asks whether the copy goes to this server or to another one. Jobs has fewer filters, and a Running now bar on every screen names the operation in progress. A dataset has four tabs with its actions in one Actions menu, and Overview shows a status summary. The idle background service no longer rereads unchanged job journals.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.13.3

New Large window button in the plugin header opens the whole plugin in a large window over the page; Escape or Close window returns. The pool warning bar is now one compact line with a shorter replication message.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.13.2

Fixed an update that was refused with Jobs scan incomplete on servers with a large Jobs folder. The pre-update check now counts only job journals, not their lock files, and allows up to 50000 of them.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.13.1

Jobs now lists background work and failures only. Quick actions such as taking a snapshot or saving settings are recorded in Administrative History, so the list is no longer flooded. Scheduled snapshot checks that find nothing to do no longer write anything to the USB flash, and settings and policy changes can be saved while a long operation is running. The Jobs badge shows active and attention jobs, replication schedules are shown in words, a disabled action shows why, and the empty Unknown rows are gone. One interface layout replaces Workspace and Compact. Rare settings sit under Advanced, and technical texts are plainer. The File Manager fits a phone screen again, and a busy operation lock now names the running operation. The support link points to the Unraid forum thread.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.

### 2026.11.09.12

Compact top area, so the work panes are taller. A pool warning now shows its reason with links to the replication job and the pool status. Replication destination is a parent dataset plus a replica name (it is created inside the parent, with the full path shown). Scheduled snapshot checks that did nothing are no longer written to Jobs or the audit log. The Clear button in Jobs is aligned.

ZFS Director: based on ZFS Master by Carlos Rodriguez (IkerSaint). GPL-2.0-or-later. Settings and recovery state retain their namespace. Background services start automatically after successful validation. Uninstall stops Director services and preserves settings, Jobs and recovery data.
