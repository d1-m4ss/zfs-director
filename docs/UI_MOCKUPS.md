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
- A plain pool with only data vdevs has no added header row and is rendered exactly
  as before.
- Values are still rendered with `textContent`; a hostile section string cannot create
  markup.

Screenshot evidence: `docs/images/pool-status.png` (synthetic demo, 1440×980,
pool `tank` with all five groups; added to `docs/images/manifest.json`).

## Stage C — Zvol management (P1-ZVOL)

Mockup recorded before implementing; exact labels:

- **Create dataset** dialog: a `Type` select appears first in Location with options
  `Filesystem` (default, unchanged) and `Volume (Zvol)`. When `Volume (Zvol)` is
  selected: `Mount`, `Mountpoint`, `Case sensitivity`, `Record size`, `Atime`, `Xattr`
  and `Quota` are hidden; `Volume size` (required, e.g. `10G`), `Volume block size`
  (default `16K`), and `Sparse volume` checkbox appear; the form notice becomes
  `A Zvol is a block device. Create it with an explicit size; existing consumers must
  be stopped before use.` Default filesystem path and field values are unchanged.
- **Dataset actions → Resize volume** (only for Zvol): opens the standard action
  dialog with `New volume size` (required, current `volsize` shown), a review button
  `Review resize`, then preview: `Volume size: <current> → <requested>`, list of
  blocking consumers if any (`VM disk: <name> (attached)` etc.), and the standard
  acknowledgment + `Resize volume` confirmation. Shrinking is refused unless the
  volume is not in use and the new size is explicitly confirmed; if consumer discovery
  is unavailable/unknown the operation is blocked with the reason. After success only
  the result and Close remain, as for other actions.
- Readback is verified (type `volume`, exact `volsize`, GUID unchanged); failure leaves
  the object for inspection and is reported in the dialog/audit, never reported as
  success.

This section was written before the Stage C implementation and is finalized in
`docs/FINAL_ENGINEERING_REPORT.md`.
