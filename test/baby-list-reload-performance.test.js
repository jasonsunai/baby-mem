const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const filename = path.join(root, "src/miniprogram/pages/babyList/index.ts");
const wxml = fs.readFileSync(path.join(root, "src/miniprogram/pages/babyList/index.wxml"), "utf8");
const flush = () => new Promise((resolve) => setImmediate(resolve));
const baby = (id, name = id) => ({ id, name, birthday: "2026-01-01", gender: "unknown", memberRole: "admin" });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function setup(listBabySpaces, getCachedEntry = () => null, serviceOverrides = {}) {
  const app = { globalData: { defaultBabySpaceId: "a" } };
  const timers = new Map();
  let nextTimer = 0;
  let definition;
  vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync(filename, "utf8")), {
    require(request) {
      if (request.endsWith("babySpaceService")) return { listBabySpaces, ...serviceOverrides };
      if (request.endsWith("dataCache")) return { getCachedEntry };
      if (request.endsWith("currentBabyPreference")) return {
        readPreferredBabySpaceId: () => app.globalData.defaultBabySpaceId,
        savePreferredBabySpaceId: (id) => { app.globalData.defaultBabySpaceId = id; },
        clearPreferredBabySpaceId: () => { app.globalData.defaultBabySpaceId = ""; }
      };
      if (request.endsWith("logger")) return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
      if (request.endsWith("toast")) return { success() {}, fail() {} };
      if (request.endsWith("dialog")) return { confirm: async () => {} };
      throw new Error(request);
    },
    Page(value) { definition = value; },
    getApp: () => app,
    wx: {},
    setTimeout(callback, ms) { const id = ++nextTimer; timers.set(id, { callback, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    console
  }, { filename });
  const page = { ...definition, data: structuredClone(definition.data), setData(patch) { Object.assign(this.data, patch); } };
  const fireTimers = (ms) => { for (const [id, timer] of timers) if (timer.ms === ms) { timers.delete(id); timer.callback(); } };
  return { page, app, timers, fireTimers, fireSlow: () => fireTimers(8000) };
}

test("baby list shows stale cache while one background request hangs", async () => {
  const calls = [];
  const pending = deferred();
  let entry = null;
  const { page } = setup((options) => {
    calls.push(options);
    if (calls.length === 1) return Promise.resolve({ babySpaces: [baby("a")] });
    return Promise.resolve({ babySpaces: [baby("a")] });
  }, () => entry);
  await page.reload();
  entry = { hasValue: true, expiresAt: Date.now() - 1000 };
  const options = calls[0];
  assert.equal(options.staleWhileRevalidateMs, 300000);
  assert.equal(page.data.babySpaces[0].id, "a");
  const second = page.reload();
  await second;
  assert.equal(page.data.babySpaces[0].id, "a");
  assert.equal(page.data.refreshing, true);
  options.onRevalidated({ babySpaces: [baby("a"), baby("b")] });
  assert.equal(page.data.babySpaces.length, 1, "older callback cannot replace newer reload");
  calls[1].onRevalidated({ babySpaces: [baby("a"), baby("b")] });
  assert.equal(page.data.babySpaces.length, 2);
  assert.equal(page.data.refreshing, false);
  calls[1].onRevalidateError(new Error("timeout"));
  assert.equal(page.data.babySpaces.length, 2);
  assert.equal(page.data.loadFailed, true);
  pending.resolve();
});

test("baby list distinguishes first load, empty success, slow load and retry", async () => {
  const first = deferred();
  const second = deferred();
  const calls = [];
  const { page, fireSlow, timers } = setup((options) => { calls.push(options); return calls.length === 1 ? first.promise : second.promise; });
  const initial = page.reload();
  assert.equal(page.data.loading, true);
  assert.equal(page.data.loaded, false);
  fireSlow();
  assert.equal(page.data.slowLoading, true);
  const retry = page.retryReload();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].forceRefresh, true);
  assert.equal(page.retryReload(), undefined, "retry clicks are guarded");
  second.resolve({ babySpaces: [] });
  await retry;
  assert.equal(page.data.loaded, true);
  assert.equal(page.data.loading, false);
  assert.equal(page.data.loadFailed, false);
  assert.equal(timers.size, 0);
  first.resolve({ babySpaces: [baby("old")] });
  await initial;
  assert.equal(page.data.babySpaces.length, 0);
  assert.match(wxml, /loaded && !loadFailed && babySpaces.length === 0/);
});

test("baby list keeps visible data on network failure and ignores callbacks after unload", async () => {
  const pending = deferred();
  const calls = [];
  const { page } = setup((options) => { calls.push(options); return calls.length === 1 ? Promise.resolve({ babySpaces: [baby("a")] }) : pending.promise; }, () => ({ hasValue: true, expiresAt: Date.now() + 60000 }));
  await page.reload();
  const refresh = page.reload({ forceRefresh: true });
  pending.reject(new Error("network"));
  await refresh;
  assert.equal(page.data.babySpaces[0].id, "a");
  assert.equal(page.data.loadFailed, true);
  page.onUnload();
  calls[0].onRevalidated({ babySpaces: [] });
  assert.equal(page.data.babySpaces[0].id, "a");
  assert.match(wxml, /刷新失败，请重试/);
});

test("baby switch cannot be reverted by older background result", async () => {
  const calls = [];
  const { page, app } = setup((options) => { calls.push(options); return Promise.resolve({ babySpaces: [baby("a"), baby("b")] }); }, () => ({ hasValue: true, expiresAt: Date.now() + 60000 }));
  await page.reload();
  page.setCurrentBaby({ currentTarget: { dataset: { id: "b" } } });
  assert.equal(app.globalData.defaultBabySpaceId, "b");
  assert.equal(page.data.babySpaces.find((space) => space.active).id, "b");
  calls[0].onRevalidated({ babySpaces: [baby("a")] });
  assert.equal(page.data.babySpaces.find((space) => space.active).id, "b");
  await flush();
  assert.match(wxml, /babySpaces.length > 0/);
});

test("invalidated baby cache does not keep a page snapshot visible", async () => {
  let entry = { hasValue: true, expiresAt: Date.now() + 60000 };
  const pending = deferred();
  let calls = 0;
  const { page } = setup(() => ++calls === 1 ? Promise.resolve({ babySpaces: [baby("a")] }) : pending.promise, () => entry);
  await page.reload();
  entry = null;
  const loading = page.reload();
  assert.equal(page.data.babySpaces.length, 0);
  assert.equal(page.data.loading, true);
  pending.resolve({ babySpaces: [] });
  await loading;
});

test("confirmed edit and delete discard old list before forced reload", async () => {
  const calls = [];
  const editRefresh = deferred();
  const deleteRefresh = deferred();
  const { page, fireTimers } = setup(
    (options) => {
      calls.push(options);
      if (calls.length === 1) return Promise.resolve({ babySpaces: [baby("a", "旧名")] });
      if (calls.length === 2) return editRefresh.promise;
      return deleteRefresh.promise;
    },
    () => null,
    { updateBabySpace: async () => ({ babySpace: { id: "a" } }), deleteBabySpace: async () => ({}) }
  );
  await page.reload();
  page.setData({
    editingBaby: page.data.babySpaces[0], editBabyName: "新名", editBirthday: "2026-01-01",
    editGender: "unknown", editAvatarFileId: "", editGestationalAgeOriginalDays: 280,
    editGestationalAgeWeeks: 40, editGestationalAgeExtraDays: 0
  });
  page.saveBabyEdit();
  await flush();
  assert.equal(page.data.babySpaces.length, 0);
  assert.equal(calls[1].forceRefresh, true);
  calls[0].onRevalidated({ babySpaces: [baby("a", "旧名")] });
  assert.equal(page.data.babySpaces.length, 0);
  editRefresh.resolve({ babySpaces: [baby("a", "新名")] });
  await flush();
  assert.equal(page.data.babySpaces[0].name, "新名");

  page.setData({ editingBaby: page.data.babySpaces[0] });
  page.deleteBaby();
  fireTimers(120);
  await flush();
  assert.equal(page.data.babySpaces.length, 0);
  assert.equal(calls[2].forceRefresh, true);
  calls[1].onRevalidated({ babySpaces: [baby("a", "新名")] });
  assert.equal(page.data.babySpaces.length, 0);
  deleteRefresh.resolve({ babySpaces: [] });
  await flush();
  assert.equal(page.data.loaded, true);
  assert.equal(page.data.babySpaces.length, 0);
});
