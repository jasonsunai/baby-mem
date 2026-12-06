const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");

const rootDir = path.resolve(__dirname, "..");

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), "utf8"));
}

test("project config points to miniprogram and cloudfunctions under src", () => {
  const config = readJson("project.config.json");

  assert.equal(config.miniprogramRoot, "src/miniprogram/");
  assert.equal(config.cloudfunctionRoot, "src/cloudfunctions/");
  assert.ok(fs.existsSync(path.join(rootDir, config.miniprogramRoot, "app.json")));
  assert.ok(fs.existsSync(path.join(rootDir, config.cloudfunctionRoot)));
});

test("app.json contains Sprint 0 pages and tabBar", () => {
  const appJson = readJson("src/miniprogram/app.json");
  const requiredPages = [
    "pages/records/index",
    "pages/charts/index",
    "pages/mine/index",
    "pages/baby/index",
    "pages/onboarding/index",
    "pages/invite/index"
  ];

  for (const page of requiredPages) {
    assert.ok(appJson.pages.includes(page));
  }
  assert.equal(appJson.pages[0], "pages/records/index");
  assert.deepEqual(
    appJson.tabBar.list.map((item) => item.text),
    ["图表", "记录", "我的"]
  );
  assert.deepEqual(appJson.tabBar.list.map((item) => item.pagePath), ["pages/charts/index", "pages/records/index", "pages/mine/index"]);

  for (const page of requiredPages) {
    for (const ext of ["json", "wxml", "wxss", "ts"]) {
      assert.ok(fs.existsSync(path.join(rootDir, "src/miniprogram", `${page}.${ext}`)));
    }
  }
});

test("App.onLaunch initializes cloud with dev/prod env config", () => {
  const appTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/app.ts"), "utf8");
  const envTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/config/env.ts"), "utf8");

  assert.match(appTs, /onLaunch\([^)]*\)/);
  assert.match(appTs, /wx\.cloud\.init/);
  assert.match(appTs, /authReady/);
  assert.match(appTs, /authReadyDone/);
  assert.match(appTs, /env:\s*cloudEnvId/);
  assert.match(appTs, /if \(!cloudEnvId\)/);
  assert.match(appTs, /无法启动用户认证/);
  assert.match(appTs, /authLoadState/);
  assert.match(envTs, /dev:/);
  assert.match(envTs, /prod:/);
  assert.match(envTs, /envVersion === "release" \? "prod" : "dev"/);
});

test("DevTools TypeScript compiler plugin is enabled", () => {
  const config = readJson("project.config.json");
  assert.deepEqual(config.setting.useCompilerPlugins, ["typescript"]);
});

test("first-party WXSS files are saved without BOM", () => {
  const wxssFiles = [
    "src/miniprogram/app.wxss",
    ...fs.readdirSync(path.join(rootDir, "src/miniprogram/pages"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `src/miniprogram/pages/${entry.name}/index.wxss`)
      .filter((relativePath) => fs.existsSync(path.join(rootDir, relativePath)))
  ];

  for (const relativePath of wxssFiles) {
    const bytes = fs.readFileSync(path.join(rootDir, relativePath));
    assert.notDeepEqual(
      [...bytes.subarray(0, 3)],
      [0xef, 0xbb, 0xbf],
      `${relativePath} must be UTF-8 without BOM for WeChat WXSS compilation`
    );
  }
});

test("cloud service logs function name and action on failure", () => {
  const cloudService = fs.readFileSync(path.join(rootDir, "src/miniprogram/services/cloud.ts"), "utf8");

  assert.match(cloudService, /\$\{name\}\.\$\{action\}/);
  assert.match(cloudService, /cloud\.callFunction failed/);
  assert.match(cloudService, /cloud\.callFunction transport failed/);
  assert.match(cloudService, /wrappedError/);
});

test("cloud function skeletons are deployable and return a unified shape", async () => {
  const names = ["auth", "babySpace", "member", "invite", "record", "summary"];

  for (const name of names) {
    const dir = path.join(rootDir, "src/cloudfunctions", name);
    assert.ok(fs.existsSync(path.join(dir, "index.js")));
    assert.ok(fs.existsSync(path.join(dir, "package.json")));
    assert.ok(fs.existsSync(path.join(dir, "config.json")));
    assert.equal(readJson(path.join("src/cloudfunctions", name, "config.json")).timeout, 20);

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === "wx-server-sdk") {
        return { DYNAMIC_CURRENT_ENV: "test", init() {}, database: () => ({}), getWXContext: () => ({}) };
      }
      return originalLoad.call(this, request, parent, isMain);
    };
    let fn;
    try {
      fn = require(path.join(dir, "index.js"));
    } finally {
      Module._load = originalLoad;
    }
    const result = await fn.main({ action: "ping" });

    assert.equal(result.ok, true);
    assert.equal(result.error, null);
    assert.equal(result.data.functionName, name);
    assert.equal(result.data.action, "ping");
  }
});

test("shared domain modules expose Sprint 0 pure functions", () => {
  const domain = require("../src/shared/domain");
  const activeMember = { role: "member", status: "active" };
  const admin = { role: "admin", status: "active" };
  const pending = { role: "member", status: "pending" };

  assert.equal(domain.canReadSpace(activeMember), true);
  assert.equal(domain.canCreateRecord(pending), false);
  assert.equal(domain.canEditRecord(admin, { createdBy: "u_other" }, "u_me"), true);
  assert.equal(domain.canEditRecord(activeMember, { createdBy: "u_me" }, "u_me"), true);
  assert.deepEqual(domain.calculateCurrentState([{ _id: "r1", type: "sleep", endTime: null }]), {
    awakeState: "sleeping",
    sleepingRecordId: "r1"
  });
  assert.deepEqual(domain.normalizeRecordInput({ type: "diaper", diaperType: "both" }, "2026-06-26T00:00:00.000Z"), {
    type: "diaper",
    diaperType: "both",
    startTime: "2026-06-26T00:00:00.000Z",
    endTime: null,
    note: ""
  });
  assert.deepEqual(
    domain.aggregateDailyStats(
      [
        { type: "bottleFeed", startTime: "2026-06-26T01:00:00.000Z", amountMl: 120 },
        { type: "diaper", startTime: "2026-06-26T02:00:00.000Z", diaperType: "both" },
        { type: "sleep", startTime: "2026-06-26T03:00:00.000Z", durationMinutes: 45 },
        { type: "bottleFeed", startTime: "2026-06-26T04:00:00.000Z", amountMl: 90, deletedAt: "x" }
      ],
      "2026-06-26"
    ),
    {
      feedAmountMl: 120,
      feedCount: 1,
      sleepMinutes: 45,
      sleepCount: 1,
      peeCount: 1,
      poopCount: 1
    }
  );
  assert.deepEqual(
    domain.aggregateDailyStats(
      [
        { type: "bottleFeed", startTime: "2026-06-30T16:01:00.000Z", amountMl: 80 },
        { type: "bottleFeed", startTime: "2026-07-01T16:01:00.000Z", amountMl: 120 },
        { type: "diaper", startTime: "2026-07-01T15:59:00.000Z", diaperType: "pee" }
      ],
      "2026-07-01"
    ),
    {
      feedAmountMl: 80,
      feedCount: 1,
      sleepMinutes: 0,
      sleepCount: 0,
      peeCount: 1,
      poopCount: 0
    }
  );
});

test("database collection and index checklist covers MVP collections", () => {
  const indexes = readJson("src/database/indexes.json");
  const readme = fs.readFileSync(path.join(rootDir, "src/database/README.md"), "utf8");
  const collections = ["users", "babySpaces", "members", "records", "invites", "auditLogs"];

  for (const collection of collections) {
    assert.ok(indexes[collection], `${collection} indexes missing`);
    assert.match(readme, new RegExp(`\\\`${collection}\\\``));
  }
});
