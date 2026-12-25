# UI mockups — roadmap UI stages

Date: 2026-12-25. Direction: user requested continuing the roadmap starting with pool
topology section labels, then Zvol management. This file records the concrete
before/after mockups and exact wording used for those UI changes.

## Stage B — Pool Status vdev section labels (P1-TOP)

State: pool Status tab with data, logs, cache, spares, special and dedup devices.

Before (flattened table; group header lines were dropped):

```
NAME                     STATE    READ    WRITE   CKSUM
tank                     ONLINE   0       0       0
  mirror-demo            ONLINE   0       0       0
    demo-disk-1          ONLINE   0       0       0
    demo-disk-2          ONLINE   0       0       0
  nvme-log               ONLINE   0       0       0
  nvme-cache             ONLINE   0       0       0
  spare-demo             AVAIL    0       0       0
  special-mirror         ONLINE   0       0       0
    special-disk-1       ONLINE   0       0       0
    special-disk-2       ONLINE   0       0       0
  dedup-demo             ONLINE   0       0       0
```

After (native section names inserted when the section changes; data rows keep their
existing indentation; `Data errors` and raw `zpool status` output unchanged):

```
NAME                     STATE    READ    WRITE   CKSUM
tank                     ONLINE   0       0       0
  mirror-demo            ONLINE   0       0       0
    demo-disk-1          ONLINE   0       0       0
    demo-disk-2          ONLINE   0       0       0
LOGS
  nvme-log               ONLINE   0       0       0
CACHE
  nvme-cache             ONLINE   0       0       0
SPARES
  spare-demo             AVAIL    0       0       0
SPECIAL
  special-mirror         ONLINE   0       0       0
    special-disk-1       ONLINE   0       0       0
    special-disk-2       ONLINE   0       0       0
DEDUP
  dedup-demo             ONLINE   0       0       0
```

Wording rules:
- Section headings are the exact native `zpool status` names: `logs`, `cache`,
  `spares`, `special`, `dedup` (and `data` only if a pool ever returns to data after
  another section). DOM text is the lowercase native name; CSS renders uppercase with
  letter spacing. No translated or invented section names.
- A group row has `scope="colgroup"` and `colspan` equal to the table columns.
- A plain pool with only data vdevs has no added header row; its visible table is
  unchanged (status rows carry a `data-vdev-section` attribute for tests).
- Values are still rendered with `textContent`; a hostile section string cannot create
  markup.

Screenshot evidence: `docs/images/pool-status.png` (synthetic demo, 1440×980,
pool `tank` with all five groups; added to `docs/images/manifest.json`).

## Stage C — Zvol management (P1-ZVOL)

Mockup recorded before implementing; exact labels:

- **Create dataset** dialog: a `Type` select appears first in Location with options
  `Filesystem` (default, unchanged) and `Volume (Zvol)`. When `Volume (Zvol)` is
  selected: `Mount`, `Mountpoint`, `Case sensitivity`, `Record size`, `Atime`, `Xattr`
  and `Quota` are hidden; `Volume size (e.g. 10G)` (required), `Volume block size
  (e.g. 16K)` (optional; blank uses the native default) and `Sparse volume` checkbox
  appear; the form notice becomes `A Zvol is a block device. Create it with an explicit
  size; existing consumers must be stopped before use.` Default filesystem path and
  field values are unchanged.
- **Dataset Properties → Volume size (bytes or ZFS size)** (only for Zvol): the
  current native byte value is shown; clicking `Save` requests the preview. A blocked
  preview is refused in the result/feedback text as `Volume size preview failed:
  <blocker>` and no confirmation opens. When the preview is allowed, the review shows
  `Volume size (bytes or ZFS size) <current> → <requested>`, `Verified native scope
  <previous> → <expected> bytes · Source: <source>`, and a warning when VM or mount
  usage could not be checked or when shrinking. The confirmation button reads
  `Confirm resize volume` or, for a shrink, `Confirm shrink volume` with danger styling.
  Shrink requires Destructive Mode enabled in Settings (checked in frontend and backend)
  and the explicit danger confirmation. After success the field refreshes to the
  readback value and shows `Saved — <bytes>`; failure leaves the object for inspection
  and is reported in the dialog/audit, never reported as success.

This section was written before the Stage C implementation; the implemented wording
matches it (confirmed by the Playwright integration screenshots
`volume-resize-review.png` and `volume-properties.png` in the ignored
`artifacts/visual/2026-12-25-zvol/screenshots/` directory).
