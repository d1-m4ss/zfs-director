import { installDialogs } from "./helpers/dialogs.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const settle = async () => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
};
const click = (root, text) => {
  const button = [...root.querySelectorAll("button")].find(
    (item) => item.textContent === text,
  );
  assert.ok(button, text);
  button.click();
  return button;
};
function dataset(name, guid, child = {}, snapshots = []) {
  return {
    name,
    guid,
    type: "filesystem",
    encryption: "off",
    keystatus: "none",
    mountpoint: "/mnt/" + name,
    child,
    directories: [],
    snapshots,
  };
}
function snapshot(name, guid, creation) {
  return {
    name,
    guid,
    creation,
    used: 0,
    referenced: 1,
    written: 0,
    userrefs: 0,
    defer_destroy: "off",
  };
}

async function setup(options = {}) {
  const dom = new JSDOM("<main></main>", {
      url: "http://fixture.local/",
      runScripts: "outside-only",
      pretendToBeVisual: true,
    }),
    w = dom.window,
    root = w.document.querySelector("main");
  w.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  w.scrollTo = () => {};
  w.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  w.zfsmFormatDateTime = String;
  installDialogs(w);
  for (const file of [
    "ZFSMInventory.js",
    "ZFSMForms.js",
    "ZFSMSnapshots.js",
    "ZFSMExplorer.js",
    "ZFSMPoolView.js",
    "ZFSMOverview.js",
    "ZFSMProtection.js",
    "ZFSMWorkspace.js",
  ])
    w.eval(readFileSync("src/frontend/" + file, "utf8"));
  const child = dataset("backup/x/child", "7", {}, [
    snapshot("backup/x/child@keep", "23", 1700000001),
    snapshot("backup/x/child@2026-12-19-161012", "22", 1700000002),
  ]);
  const target = dataset("backup/x", "6", { "backup/x/child": child }, [
    snapshot("backup/x@keep", "12", 1700000001),
    snapshot("backup/x@2026-12-19-161012", "11", 1700000002),
  ]);
  const inventory = {
    pools: {
      cache: { Health: "ONLINE", Size: 1000, Used: 100, Snapshots: 0 },
      backup: { Health: "ONLINE", Size: 1000, Used: 100, Snapshots: 4 },
    },
    datasets: {
      cache: dataset("cache", "1", { "cache/a": dataset("cache/a", "2") }),
      backup: dataset("backup", "5", { "backup/x": target }),
    },
    devices: { cache: "", backup: "" },
    errors: {},
  };
  if (options.omitBlocking) {
    for (const node of [target, child])
      node.snapshots = node.snapshots.filter(
        (row) => !row.name.endsWith("@2026-12-19-161012"),
      );
  }
  let failInventory = false;
  const calls = [],
    app = w.zfsmCreateWorkspace({
      root,
      config: { refresh_hdd: 0, refresh_ssd: 0, destructive_mode: 1 },
      request: async (fields) => {
        calls.push(structuredClone(fields));
        if (fields.cmd === "inventory") {
          if (failInventory) throw Error("Inventory unavailable");
          return { op: "getAll", data: structuredClone(inventory) };
        }
        if (fields.cmd === "conversionjobs")
          return { jobs: [], worker_running: false };
        if (fields.cmd === "pooldiagnostics") throw Error("Unavailable");
        if (fields.cmd === "protectiondetect")
          return {
            visible: true,
            installed: true,
            enabled: true,
            compatible: true,
            state: "healthy",
            issues: [],
            sanoid: { version: "2.3.0" },
            syncoid: { version: "2.3.0" },
          };
        if (fields.cmd === "protectiondata")
          return {
            datasets: [
              { name: "cache/a", guid: "2" },
              { name: "backup/x", guid: "6" },
              { name: "backup/x/child", guid: "7" },
            ],
            policies: [],
            replications: [
              {
                id: "r1",
                name: "Replication",
                owner: "managed",
                source: "cache/a",
                target: "backup/x",
                mode: "local",
                schedule: "0 2 * * *",
                enabled: true,
              },
            ],
            jobs: [],
            templates: {},
            credentials: [],
            issues: [],
            scheduler: { external: [], issues: [] },
          };
        if (fields.cmd === "protectionrunpreview") {
          const snap = (name) => ({ name, creation: 1766949364, txg: "1" });
          return {
            preview_id: "e".repeat(32),
            token: "signed",
            review: {
              type: "run",
              value: { type: "replication", id: "r1" },
              warnings: [
                "No rollback of changed files, foreign snapshot cleanup or destination deletion.",
              ],
              inspection: {
                source: {
                  "": {
                    guid: "1",
                    snapshots: {
                      111: snap("2026-12-18-000000"),
                      222: snap("newer"),
                    },
                  },
                  "/child": {
                    guid: "2",
                    snapshots: {
                      333: snap("2026-12-18-000000"),
                      444: snap("newer"),
                    },
                  },
                },
                target: {
                  "": { guid: "6", snapshots: {} },
                  "/child": { guid: "7", snapshots: {} },
                },
                expected: { "": "222", "/child": "444" },
                blockers: options.childOnly
                  ? [
                      "Destination has a snapshot outside source lineage: /child@2026-12-19-161012",
                    ]
                  : [
                      "Destination has a snapshot outside source lineage: @2026-12-19-161012",
                      "Destination has a snapshot outside source lineage: /child@2026-12-19-161012",
                    ],
                outside_lineage: options.childOnly
                  ? [
                      {
                        dataset: "backup/x/child",
                        snapshot: "2026-12-19-161012",
                      },
                    ]
                  : [
                      { dataset: "backup/x", snapshot: "2026-12-19-161012" },
                      {
                        dataset: "backup/x/child",
                        snapshot: "2026-12-19-161012",
                      },
                    ],
              },
            },
          };
        }
        throw Error("Unexpected " + fields.cmd);
      },
    });
  await settle();
  root.querySelector("[data-section=replication]").click();
  await settle();
  return {
    w,
    root,
    app,
    calls,
    inventory,
    failInventory(value) {
      failInventory = value;
    },
    close() {
      app.stop();
      w.close();
    },
  };
}
function setBlockingSnapshots(inventory, present) {
  const target = inventory.datasets.backup.child["backup/x"];
  const child = target.child["backup/x/child"];
  for (const [node, name, guid, creation] of [
    [target, "backup/x@2026-12-19-161012", "11", 1700000002],
    [child, "backup/x/child@2026-12-19-161012", "22", 1700000002],
  ]) {
    node.snapshots = node.snapshots.filter((row) => row.name !== name);
    if (present) node.snapshots.push(snapshot(name, guid, creation));
  }
}

test("blocked replication inspection opens local destination snapshots with the blocking rows highlighted", async () => {
  const x = await setup();
  try {
    const row = x.root.querySelector("[data-replication-id=r1]");
    assert.ok(row, "replication row is rendered");
    row.click();
    await settle();
    click(x.root, "Run now");
    await settle();
    const dialog = x.w.document.querySelector("dialog");
    assert.ok(dialog, "inspection dialog opens");
    assert.match(
      dialog.querySelector(".zfsm-run-verdict").textContent,
      /Destination has snapshots outside the source lineage:/,
    );
    assert.match(
      dialog.querySelector(".zfsm-run-verdict").textContent,
      /• 2026-12-19-161012 — backup\/x and 1 child dataset \(child\)/,
    );
    const mainBody = x.root.querySelector(".zfsm-main-body");
    mainBody.scrollTop = 420;
    click(dialog, "Open destination Snapshots");
    await settle();
    assert.equal(
      mainBody.scrollTop,
      0,
      "cross-section navigation resets the previous page scroll position",
    );
    assert.equal(
      x.w.document.querySelector("dialog"),
      null,
      "dialog closes when navigating",
    );
    const state = x.app.getState();
    assert.equal(state.section, "datasets");
    assert.equal(state.tab, "snapshots");
    assert.equal(state.pool, "backup");
    assert.equal(state.selection, "backup/x");
    assert.equal(
      x.root.querySelector("[data-pool=cache]").getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(
      x.root.querySelector("[data-pool=backup]").getAttribute("aria-pressed"),
      "true",
      "pool selector follows the destination dataset",
    );
    const scope = x.root.querySelector('[aria-label="Snapshot scope"]');
    assert.ok(scope);
    assert.equal(scope.value, "recursive");
    assert.match(
      x.root.querySelector(".zfsm-snapshot-scope").textContent,
      /Dataset and descendants\./,
    );
    const rows = [...x.root.querySelectorAll(".zfsm-snapshot-table tbody tr")];
    const highlighted = rows
      .filter((tr) => tr.dataset.highlight === "true")
      .map((tr) => tr.textContent);
    assert.equal(highlighted.length, 2, highlighted.join("\n"));
    assert.ok(
      highlighted.some((text) => text.includes("backup/x@2026-12-19-161012")),
    );
    assert.ok(
      highlighted.some((text) =>
        text.includes("backup/x/child@2026-12-19-161012"),
      ),
    );
    assert.ok(
      highlighted.every((text) =>
        text.includes("Remove to unblock replication"),
      ),
    );
    assert.equal(
      rows.some(
        (tr) =>
          !tr.dataset.highlight && tr.textContent.includes("backup/x@keep"),
      ),
      true,
      "other snapshots remain visible but unhighlighted",
    );
    assert.equal(
      rows.findIndex((tr) => tr.dataset.highlight === "true"),
      0,
      "highlighted snapshots are listed first so they are visible without paging",
    );
    const note = x.root.querySelector("[data-snapshot-highlight]");
    assert.ok(note);
    assert.match(note.textContent, /outside the replication source lineage/);
    assert.equal(note.getAttribute("role"), "status");
    assert.equal(note.dataset.severity, "warning");
    const highlightedCount = () =>
      x.root.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length;
    x.root.querySelector("[data-tab=overview]").click();
    await settle();
    assert.equal(x.root.querySelector(".zfsm-snapshot-table"), null);
    x.root.querySelector("[data-tab=snapshots]").click();
    await settle();
    assert.equal(highlightedCount(), 2, "highlight returns after a tab switch");
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
    assert.equal(
      x.root.querySelector('[aria-label="Snapshot scope"]').value,
      "recursive",
    );
    x.root.querySelector("[data-tab=snapshots]").click();
    await settle();
    assert.equal(highlightedCount(), 2, "clicking the active tab keeps highlight");
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
    const childChooser = x.root.querySelector('[aria-label="Dataset"]');
    childChooser.value = "backup/x/child";
    childChooser.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    const rootChooser = x.root.querySelector('[aria-label="Dataset"]');
    assert.ok(rootChooser);
    rootChooser.value = "backup/x";
    rootChooser.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    assert.equal(
      highlightedCount(),
      2,
      "highlight returns after switching dataset and back",
    );
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
    assert.equal(
      x.root.querySelector('[aria-label="Snapshot scope"]').value,
      "recursive",
    );
    x.failInventory(true);
    await x.app.refresh();
    await settle();
    assert.equal(
      x.root.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length,
      2,
      "retained stale rows stay highlighted",
    );
    assert.ok(
      x.root.querySelector("[data-snapshot-highlight]"),
      "warning notice stays visible during a failed/stale refresh",
    );
    x.failInventory(false);
    await x.app.refresh();
    await settle();
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
    const destroy = click(x.root, "Destroy selected snapshots");
    assert.equal(
      destroy.disabled,
      true,
      "highlighting does not pre-select destructive targets",
    );
    const currentScope = x.root.querySelector('[aria-label="Snapshot scope"]');
    currentScope.value = "direct";
    currentScope.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    assert.equal(
      x.root.querySelector('[aria-label="Snapshot scope"]').value,
      "direct",
      "scope change is not reset by the active highlight",
    );
    assert.match(
      x.root.querySelector(".zfsm-snapshot-scope").textContent,
      /Direct snapshots only\./,
    );
    const directRows = [
      ...x.root.querySelectorAll(".zfsm-snapshot-table tbody tr"),
    ];
    assert.equal(directRows.length, 2);
    assert.equal(
      directRows.some((tr) => tr.textContent.includes("backup/x/child@")),
      false,
    );
    assert.equal(
      directRows.some(
        (tr) =>
          tr.dataset.highlight === "true" &&
          tr.textContent.includes("backup/x@2026-12-19-161012"),
      ),
      true,
    );
  } finally {
    x.close();
  }
});

test("child-only blockers stay highlighted after switching snapshot scope", async () => {
  const x = await setup({ childOnly: true });
  try {
    const row = x.root.querySelector("[data-replication-id=r1]");
    assert.ok(row);
    row.click();
    await settle();
    click(x.root, "Run now");
    await settle();
    const dialog = x.w.document.querySelector("dialog");
    assert.ok(dialog);
    assert.match(
      dialog.querySelector(".zfsm-run-verdict").textContent,
      /• 2026-12-19-161012 — backup\/x\/child/,
    );
    click(dialog, "Open destination Snapshots");
    await settle();
    const highlighted = () =>
      [
        ...x.root.querySelectorAll(
          '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
        ),
      ].map((tr) => tr.textContent);
    assert.equal(highlighted().length, 1);
    assert.ok(highlighted()[0].includes("backup/x/child@2026-12-19-161012"));
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
    const direct = x.root.querySelector('[aria-label="Snapshot scope"]');
    direct.value = "direct";
    direct.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    assert.equal(
      x.root.querySelector('[aria-label="Snapshot scope"]').value,
      "direct",
    );
    assert.equal(highlighted().length, 0, "Direct dataset shows no child rows");
    assert.ok(
      x.root.querySelector("[data-snapshot-highlight]"),
      "notice stays while the child blocker still exists",
    );
    const back = x.root.querySelector('[aria-label="Snapshot scope"]');
    back.value = "recursive";
    back.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    assert.equal(highlighted().length, 1, "child blocker is highlighted again");
    assert.ok(highlighted()[0].includes("backup/x/child@2026-12-19-161012"));
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
  } finally {
    x.close();
  }
});

test("highlight appears after a stale first list refreshes and clears when the blockers are removed", async () => {
  const x = await setup({ omitBlocking: true });
  try {
    x.failInventory(true);
    await x.app.refresh();
    await settle();
    const row = x.root.querySelector("[data-replication-id=r1]");
    assert.ok(row);
    row.click();
    await settle();
    click(x.root, "Run now");
    await settle();
    const dialog = x.w.document.querySelector("dialog");
    assert.ok(dialog);
    click(dialog, "Open destination Snapshots");
    await settle();
    const highlighted = () =>
      x.root.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length;
    assert.equal(highlighted(), 0);
    assert.equal(x.root.querySelector("[data-snapshot-highlight]"), null);
    x.failInventory(false);
    setBlockingSnapshots(x.inventory, true);
    await x.app.refresh();
    await settle();
    assert.equal(highlighted(), 2, "refreshed blockers become highlighted");
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
    setBlockingSnapshots(x.inventory, false);
    await x.app.refresh();
    await settle();
    assert.equal(highlighted(), 0);
    assert.equal(
      x.root.querySelector("[data-snapshot-highlight]"),
      null,
      "highlight and notice disappear once the snapshots are gone",
    );
  } finally {
    x.close();
  }
});

test("a fresh empty first list clears an unseen highlight instead of restoring it later", async () => {
  const x = await setup({ omitBlocking: true });
  try {
    const row = x.root.querySelector("[data-replication-id=r1]");
    assert.ok(row);
    row.click();
    await settle();
    click(x.root, "Run now");
    await settle();
    const dialog = x.w.document.querySelector("dialog");
    assert.ok(dialog);
    click(dialog, "Open destination Snapshots");
    await settle();
    assert.equal(
      x.root.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length,
      0,
    );
    assert.equal(x.root.querySelector("[data-snapshot-highlight]"), null);
    x.root.querySelector("[data-tab=overview]").click();
    await settle();
    x.root.querySelector("[data-tab=snapshots]").click();
    await settle();
    assert.equal(
      x.root.querySelector('[aria-label="Snapshot scope"]').value,
      "direct",
      "no pending highlight forces recursive scope on revisit",
    );
    setBlockingSnapshots(x.inventory, true);
    await x.app.refresh();
    await settle();
    assert.equal(
      x.root.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length,
      0,
      "a cleared unseen highlight does not reappear when snapshots show up again",
    );
    assert.equal(x.root.querySelector("[data-snapshot-highlight]"), null);
  } finally {
    x.close();
  }
});

test("child-only highlight keeps its notice across Scope while the Snapshots view is stale", async () => {
  const x = await setup({ childOnly: true });
  try {
    x.failInventory(true);
    await x.app.refresh();
    await settle();
    const row = x.root.querySelector("[data-replication-id=r1]");
    assert.ok(row);
    row.click();
    await settle();
    click(x.root, "Run now");
    await settle();
    const dialog = x.w.document.querySelector("dialog");
    assert.ok(dialog);
    click(dialog, "Open destination Snapshots");
    await settle();
    assert.ok(
      x.root.querySelector("[data-snapshot-highlight]"),
      "stale recursive view shows the notice",
    );
    const direct = x.root.querySelector('[aria-label="Snapshot scope"]');
    direct.value = "direct";
    direct.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    assert.equal(
      x.root.querySelector('[aria-label="Snapshot scope"]').value,
      "direct",
    );
    assert.equal(
      x.root
        .querySelector(".zfsm-snapshot-table tbody")
        .textContent.includes("backup/x/child@"),
      false,
      "Direct scope does not leak cached child rows while stale",
    );
    assert.ok(
      x.root.querySelector("[data-snapshot-highlight]"),
      "notice remains in Direct scope while stale and the child blocker exists",
    );
    const back = x.root.querySelector('[aria-label="Snapshot scope"]');
    back.value = "recursive";
    back.dispatchEvent(new x.w.Event("change", { bubbles: true }));
    await settle();
    assert.ok(x.root.querySelector("[data-snapshot-highlight]"));
  } finally {
    x.close();
  }
});

test("stale snapshot rows rendered from cached inventory survive a later partial stale render", async () => {
  const x = await setup({ omitBlocking: true });
  try {
    const container = x.w.document.createElement("div");
    x.w.document.body.appendChild(container);
    const blocker = {
      name: "backup/x/child@2026-12-19-161012",
      guid: "22",
      creation: 1700000002,
    };
    const rootKeep = {
      name: "backup/x@keep",
      guid: "12",
      creation: 1700000001,
    };
    const node = {
      name: "backup/x",
      guid: "6",
      type: "filesystem",
      snapshots: [rootKeep],
      child: {
        "backup/x/child": {
          name: "backup/x/child",
          guid: "7",
          type: "filesystem",
          snapshots: [blocker],
          child: {},
        },
      },
    };
    const options = {
      pool: "backup",
      config: { destructive_mode: 1 },
      onDataset() {},
      onAction() {},
    };
    x.w.zfsmRenderSnapshots(container, {
      ...options,
      node,
      loaded: false,
      snapshotError: "Inventory unavailable",
      highlight: {
        names: ["backup/x/child@2026-12-19-161012"],
        note: "Highlighted snapshots are outside the replication source lineage.",
      },
    });
    assert.equal(
      container.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length,
      1,
    );
    assert.ok(container.querySelector("[data-snapshot-highlight]"));
    const partialNode = {
      ...node,
      child: {
        "backup/x/child": {
          ...node.child["backup/x/child"],
          snapshots: [],
        },
      },
    };
    x.w.zfsmRenderSnapshots(container, {
      ...options,
      node: partialNode,
      loaded: false,
      snapshotError: "",
      highlight: null,
    });
    assert.equal(
      container.querySelectorAll(
        '.zfsm-snapshot-table tbody tr[data-highlight="true"]',
      ).length,
      1,
      "cached highlighted rows survive a partial stale render",
    );
    assert.equal(
      container.querySelectorAll(".zfsm-snapshot-table tbody tr").length,
      2,
      "the partial root payload merges with cached child rows",
    );
    assert.ok(container.textContent.includes("backup/x/child@2026-12-19-161012"));
    assert.ok(
      container.querySelector("[data-snapshot-highlight]"),
      "notice survives a partial stale render",
    );
    x.w.zfsmDisposeSnapshots(container);
  } finally {
    x.close();
  }
});
