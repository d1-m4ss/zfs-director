# Safe symbolic-link restore and ZIP policy (P3-SYMLINK)

Date: 2026-12-25. Scope: snapshot File Manager listing, restore preview/copy/verify/
publication, ZIP preparation and their UI/PHP validation. This is the security
decision required by `docs/FEATURE_ROADMAP.md` before changing the earlier refusal.

## Trust model and allowed semantics

- The snapshot tree is read-only untrusted input. Destination folders may already
  contain files or links owned by other processes.
- **Allowed for local Linux restore:** a symbolic link whose target is non-empty,
  valid UTF-8, at most 4096 bytes, relative, and resolves lexically and through existing
  snapshot links without leaving the snapshot root. Reserved metadata paths (`.zfs`,
  `.zfsm-restore-*`, `.zfsm-archive-*`) are refused. Valid POSIX/Linux names in a
  target are preserved, including `:`, trailing dot/space, `< >` and literal backslash
  (e.g. `2026-12-25T15:00:00.log`, `trail.`, `conn:stream`, `folder\name`); these are
  not separators or traversal on Linux.
- **Refused for local Linux restore:** NUL/invalid UTF-8/empty/oversized targets,
  absolute targets, targets/links escaping the snapshot root, chains that escape or
  cycle, symlinks whose resolved target is a special file, special files (FIFOs,
  sockets, device nodes) and existing destination type mismatches.
- **Archive/Windows normalization (ZIP only):** ZIP entry names **and ZIP symlink
  target strings** additionally reject backslashes, Windows drive prefixes, control
  characters, Windows-unsafe characters (`< > : " | ? *`), components ending in a dot
  or space (Win32 strips them, so `.. ` becomes `..`), and reserved Windows device
  names (CON/PRN/AUX/NUL/COM1-9/LPT1-9). This filter applies only to ZIP creation;
  local Linux restore of the same valid Linux link target succeeds, while an archive
  job containing it fails explicitly instead of producing a Windows-unsafe ZIP.
- **Chain limit:** a link is allowed if at most **40 symbolic links are resolved in
  total including the selected link itself** (Linux resolution limit). The 41st
  resolution is refused.
- Support is deliberately limited to symbolic links. Special files remain explicit
  refusal, not silently skipped, when a selected folder contains them.

## Enforcement points

- **List:** `directory_entries` (`src/scripts/zfsm-files.pl`) marks a symlink available
  only after `read_link_child` + `safe_link_target` (POSIX local policy); unsafe local
  links stay disabled. ZIP checks happen in `safe_zip_path` / `safe_zip_link_target`
  and do not hide Linux-valid entries from local restore.
- **Plan:** `make_plan` records `link_target` and exposes a sorted `links` array for
  review. PHP `zfsmValidateLinkTargetPath` / `zfsmValidateRestorePlan`
  (`src/include/ZFSMExplorer.php`) revalidate the helper response before signing and
  before queueing; fresh plans are compared again before job creation.
- **Copy:** rsync receives the same selection manifest and never uses link-following
  options (`-aHAXS`, no `--copy-links`/`--copy-dirlinks`). Verification re-reads source
  and staged links with `lstat` + `readlink` via pinned parents and compares targets.
  Archive creation revalidates source link signatures/targets immediately before each
  entry is written; restore re-runs `make_plan` after copy and before publication.
  Negative tests mutate the source after plan and while archive is paused before entry
  writing, kill publication after the first link, and force ZIP ENOSPC with a symlink
  entry.
- **Publication:** staging and destination entries are rechecked with `lstat`,
  `readlink` and `renameat2(RENAME_NOREPLACE)`. Existing symlinks are moved to
  `replaced` as links themselves; target contents are never opened, chmodded or
  chowned. CHOWN/CHMOD on links is never used.
- **Traversal boundary:** all parent traversal uses Linux `openat2` with
  `RESOLVE_BENEATH|RESOLVE_NO_SYMLINKS|RESOLVE_NO_XDEV`; final symlink reads use
  `readlink` on a pinned parent. Source and destination directories are never followed
  through a link.
- **ZIP:** allowed links become standard Info-ZIP Unix symlink entries (`S_IFLNK << 16`
  external attributes, target as content). `safe_zip_path` validates entry names and
  `safe_zip_link_target` validates target strings against Windows normalization; unsafe
  links fail the archive job. Local restore does not call these ZIP filters.
- **UI:** links are selectable only when available; restore review lists each
  `<path> → <target>` explicitly and requires the existing explicit confirmation.
  Mockup is recorded in `docs/UI_MOCKUPS.md`.

## Residual risks and limits

- A relative link that passes policy can later resolve through a *different* symlink
  already present at the restore destination (not part of the snapshot). Creating the
  link does not follow or modify that target; the restore review discloses the exact
  target string. Restoring into a new empty folder avoids pre-existing destination
  links.
- Extracting a prepared ZIP with third-party tools may follow symlinks depending on
  the extractor; the ZIP itself only contains policy-approved relative intra-snapshot
  targets. The plugin does not extract archives.
- Hardlinks and ACL/xattr/sparse preservation continue to rely on existing rsync flags
  and are unchanged by this policy; special files are not supported.
- Real Unraid/OpenZFS 2.4.4 validation remains pending; the policy was exercised on
  native Linux helper tests (including TOCTOU source mutation, interrupted overwrite
  publication, ZIP ENOSPC and 40/41-hop chain boundary) and in a disposable nested VM
  with real OpenZFS 2.3.9 (`tests/real-zfs/scenarios.php`, 11/11 checks including
  safe/unsafe chains, FIFO target, backslash target and Zip Slip names).
