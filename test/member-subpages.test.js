const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const pagePath = path.join(root, "src/miniprogram/pages/member/index.ts");
let app;
let page;
let accessImpl;
let overviewImpl;
let deniedImpl = () => false;
let cacheEntryImpl = () => null;
let inviteByBaby = {};
let approveImpl = async () => {};
let createInviteImpl = async () => ({ invite: { id: "new-invite", token: "new-token", expiresAt: "2026-09-26" } });
let savedInvite;
let revokeImpl = async () => ({ invite: { id: "invite-a", status: "revoked", revokedAt: "2026-09-25" } });
let rejectImpl = async () => {};
let roleImpl = async () => {};
let relationImpl = async () => {};
let removeImpl = async () => {};
let clearedInvite;

global.getApp = () => app;

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function space(id, role = "admin") {
  return { id, memberRole: role };
}

function loadPage() {
  const originalLoad = Module._load;
  global.Page = (definition) => { page = definition; };
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== pagePath) return originalLoad.call(this, request, parent, isMain);
    if (request === "../../services/inviteService") return {
      createInvite: (...args) => createInviteImpl(...args),
      revokeInvite: (...args) => revokeImpl(...args),
      saveInvite: (...args) => { savedInvite = args; },
      readInvite: (id) => inviteByBaby[id] || null,
      clearInvite: (id) => { clearedInvite = id; }
    };
    if (request === "../../services/dataCache") return { getCachedEntry: (...args) => cacheEntryImpl(...args) };
    if (request === "../../services/currentBabySpace") return {
      resolveAccessibleBabySpace: (...args) => accessImpl(...args),
      handleAccessDenied: (...args) => deniedImpl(...args),
      readBabySpaceCandidate: (currentApp) => ({ babySpaceId: String(currentApp.globalData.defaultBabySpaceId || ""), source: currentApp.globalData.defaultBabySpaceId ? "global" : "none" })
    };
    if (request === "../../services/memberService") return {
      getFamilyOverview: (...args) => overviewImpl(...args),
      approveJoinRequest: (...args) => approveImpl(...args),
      rejectJoinRequest: (...args) => rejectImpl(...args),
      removeMember: (...args) => removeImpl(...args),
      updateRelation: (...args) => relationImpl(...args),
      updateRole: (...args) => roleImpl(...args)
    };
    if (request === "../../services/logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    if (request === "../../services/dialog") return { confirm: async () => {} };
    if (request === "../../services/toast") return { fail() {}, success() {} };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(pagePath)];
    require(pagePath);
  } finally {
    Module._load = originalLoad;
    delete global.Page;
  }
}

function context() {
  const instance = {
    data: { ...page.data },
    reloadSeq: 0,
    setData(patch) { Object.assign(this.data, patch); }
  };
  for (const [name, value] of Object.entries(page)) {
    if (typeof value === "function") instance[name] = value.bind(instance);
  }
  return instance;
}

loadPage();

test("member subpage loads current baby, role, requests and saved invite", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  accessImpl = async () => ({ babySpaceId: "baby-a", babySpaces: [space("baby-a")] });
  overviewImpl = async () => ({
    members: [{ _id: "m1", babySpaceId: "baby-a", userId: "me", displayName: "妈妈", role: "admin", status: "active" }],
    joinRequests: [{ _id: "r1", babySpaceId: "baby-a", userId: "other", displayName: "爸爸", role: "member", status: "pending" }]
  });
  inviteByBaby = { "baby-a": { id: "invite-a", token: "token-a" } };
  const instance = context();
  await instance.reload();

  assert.equal(instance.data.babySpaceId, "baby-a");
  assert.equal(instance.data.canManageCurrentBaby, true);
  assert.equal(instance.data.displayMembers[0].isCurrentUser, true);
  assert.equal(instance.data.requests[0].displayName, "爸爸");
  assert.equal(instance.data.invitePath, "/pages/invite/index?token=token-a");
  assert.equal(instance.onShareAppMessage().path, instance.data.invitePath);
});

test("member overview displays while baby space lookup is pending", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  const pendingAccess = deferred();
  const requested = [];
  accessImpl = () => pendingAccess.promise;
  overviewImpl = async (id) => {
    requested.push(id);
    return { members: [{ _id: "m1", babySpaceId: id, userId: "me", displayName: "妈妈", role: "admin", status: "active" }], joinRequests: [] };
  };
  const instance = context();
  const loading = instance.reload();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requested, ["baby-a"]);
  assert.equal(instance.data.displayMembers[0]._id, "m1");
  assert.equal(instance.data.canManageCurrentBaby, true);
  await loading;
});

test("missing candidate uses accessible baby lookup", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "", session: { userId: "me" } } };
  const requested = [];
  accessImpl = async () => ({ babySpaceId: "baby-b", babySpaces: [space("baby-b", "member")] });
  overviewImpl = async (id) => {
    requested.push(id);
    return { members: [{ _id: "new", babySpaceId: id, userId: "me", displayName: "新成员", role: "member", status: "active" }], joinRequests: [] };
  };
  const instance = context();
  await instance.reload();
  assert.deepEqual(requested, ["baby-b"]);
  assert.equal(instance.data.babySpaceId, "baby-b");
  assert.equal(instance.data.displayMembers[0]._id, "new");
});

test("late overview response cannot replace another baby's member data", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  const oldOverview = deferred();
  accessImpl = async () => {
    const id = app.globalData.defaultBabySpaceId;
    return { babySpaceId: id, babySpaces: [space(id, id === "baby-a" ? "admin" : "member")] };
  };
  overviewImpl = (id) => id === "baby-a" ? oldOverview.promise : Promise.resolve({
    members: [{ _id: "new", babySpaceId: "baby-b", userId: "me", displayName: "新成员", role: "member", status: "active" }],
    joinRequests: []
  });
  inviteByBaby = { "baby-a": { id: "invite-a", token: "token-a" } };
  const instance = context();
  const oldLoad = instance.reload();
  await new Promise((resolve) => setImmediate(resolve));

  app.globalData.defaultBabySpaceId = "baby-b";
  await instance.reload();
  oldOverview.resolve({
    members: [{ _id: "old", babySpaceId: "baby-a", userId: "me", displayName: "旧成员", role: "admin", status: "active" }],
    joinRequests: []
  });
  await oldLoad;

  assert.equal(instance.data.babySpaceId, "baby-b");
  assert.equal(instance.data.displayMembers[0]._id, "new");
  assert.equal(instance.data.canManageCurrentBaby, false);
  assert.equal(instance.data.invitePath, "");
});

test("returning to member subpage clears another baby's data before reload", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "", session: { userId: "me" } } };
  const pendingAccess = deferred();
  accessImpl = () => pendingAccess.promise;
  overviewImpl = async () => { throw new Error("overview should not run without a baby"); };
  const instance = context();
  Object.assign(instance.data, {
    babySpaceId: "baby-a", displayMembers: [{ _id: "old" }], requests: [{ _id: "old-request" }],
    invitePath: "/pages/invite/index?token=old", canManageCurrentBaby: true
  });
  instance.onShow();
  assert.equal(instance.data.babySpaceId, "");
  assert.deepEqual(instance.data.displayMembers, []);
  assert.equal(instance.data.invitePath, "");
  pendingAccess.resolve({ babySpaceId: "", babySpaces: [] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(instance.data.loading, false);
});

test("member actions keep their baby scope and refresh the member page", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  const approved = [];
  approveImpl = async (...args) => { approved.push(args); };
  savedInvite = null;
  const instance = context();
  instance.data.babySpaceId = "baby-a";
  const refreshes = [];
  instance.reload = (options) => { refreshes.push(options); };

  instance.approve({ currentTarget: { dataset: { id: "request-a" } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(approved, [["baby-a", "request-a"]]);
  assert.deepEqual(refreshes, [{ forceRefresh: true }]);

  instance.createInvite();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(savedInvite, ["baby-a", { token: "new-token", id: "new-invite", expiresAt: "2026-09-26" }]);
  assert.equal(instance.data.invitePath, "/pages/invite/index?token=new-token");
});

test("remaining member actions retain their original service arguments and confirmations", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  const calls = [];
  rejectImpl = async (...args) => { calls.push(["reject", ...args]); };
  roleImpl = async (...args) => { calls.push(["role", ...args]); };
  relationImpl = async (...args) => { calls.push(["relation", ...args]); };
  removeImpl = async (...args) => { calls.push(["remove", ...args]); };
  revokeImpl = async (...args) => { calls.push(["revoke", ...args]); return { invite: { id: "invite-a", status: "revoked", revokedAt: "2026-09-25" } }; };
  clearedInvite = null;
  const instance = context();
  Object.assign(instance.data, { babySpaceId: "baby-a", inviteId: "invite-a", inviteToken: "token-a" });
  const refreshes = [];
  instance.reload = (options) => { refreshes.push(options); };
  const event = { currentTarget: { dataset: { id: "member-a", relation: "mother" } } };
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  instance.reject(event);
  await settle();
  instance.data.selectedMember = { role: "member" };
  instance.makeAdmin(event);
  await settle();
  instance.data.selectedMember = { role: "admin" };
  instance.makeMember(event);
  await settle();
  instance.changeMemberRelation(event);
  await settle();
  instance.remove(event);
  await settle();
  Object.assign(instance.data, { inviteId: "invite-a", inviteToken: "token-a" });
  instance.revokeCurrentInvite();
  await settle();

  assert.deepEqual(calls, [
    ["reject", "baby-a", "member-a"],
    ["role", "baby-a", "member-a", "admin"],
    ["role", "baby-a", "member-a", "member"],
    ["relation", "baby-a", "member-a", "mother"],
    ["remove", "baby-a", "member-a"],
    ["revoke", "invite-a", "token-a"]
  ]);
  assert.equal(refreshes.length, 5);
  assert.equal(refreshes.every((options) => options.forceRefresh === true), true);
  assert.equal(clearedInvite, "baby-a");
  assert.equal(instance.data.invitePath, "");
});

test("member page stops loading and reports a failed overview", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  accessImpl = async () => ({ babySpaceId: "baby-a", babySpaces: [space("baby-a")] });
  overviewImpl = async () => { throw new Error("network failed"); };
  const instance = context();
  await instance.reload();
  assert.equal(instance.data.loading, false);
  assert.equal(instance.data.babySpaceId, "baby-a");
  assert.deepEqual(instance.data.displayMembers, []);
  assert.equal(instance.data.loadFailed, true);
});

test("cached members render without waiting for baby list and survive background network failure", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  inviteByBaby = {};
  cacheEntryImpl = () => ({ hasValue: true, expiresAt: Date.now() - 1000 });
  accessImpl = () => { throw new Error("baby list must not run"); };
  let options;
  overviewImpl = async (_id, value) => {
    options = value;
    return { members: [{ _id: "m1", babySpaceId: "baby-a", userId: "me", role: "admin", status: "active" }], joinRequests: [] };
  };
  const instance = context();
  await instance.reload();
  assert.equal(instance.data.displayMembers[0]._id, "m1");
  assert.equal(instance.data.canManageCurrentBaby, true);
  assert.equal(instance.data.refreshing, true);
  assert.equal(options.staleWhileRevalidateMs, 300000);
  options.onRevalidateError(new Error("timeout"));
  assert.equal(instance.data.displayMembers[0]._id, "m1");
  assert.equal(instance.data.loadFailed, true);
  assert.equal(instance.data.invitePath, "");
  cacheEntryImpl = () => null;
});

test("member initial load keeps requests pending until overview succeeds", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  const pending = deferred();
  accessImpl = () => { throw new Error("baby list must not run"); };
  overviewImpl = () => pending.promise;
  const instance = context();
  const loading = instance.reload();
  assert.equal(instance.data.loading, true);
  assert.equal(instance.data.loaded, false);
  const wxml = fs.readFileSync(path.join(root, "src/miniprogram/pages/member/index.wxml"), "utf8");
  assert.match(wxml, /loaded && requests.length === 0/);
  pending.resolve({ members: [{ _id: "m1", babySpaceId: "baby-a", userId: "me", role: "member", status: "active" }], joinRequests: [] });
  await loading;
  assert.equal(instance.data.loaded, true);
  assert.equal(instance.data.canManageCurrentBaby, false);
});

test("member slow load offers one guarded force retry and ignores first response", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  accessImpl = () => { throw new Error("baby list must not run"); };
  const first = deferred();
  const second = deferred();
  const calls = [];
  overviewImpl = (_id, options) => { calls.push(options); return calls.length === 1 ? first.promise : second.promise; };
  const instance = context();
  const originalSetTimeout = global.setTimeout;
  let slowCallback;
  global.setTimeout = (callback, ms) => { assert.equal(ms, 8000); slowCallback = callback; return 1; };
  let loading;
  try { loading = instance.reload(); } finally { global.setTimeout = originalSetTimeout; }
  slowCallback();
  assert.equal(instance.data.slowLoading, true);
  const retry = instance.retryReload();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].forceRefresh, true);
  assert.equal(instance.retryReload(), undefined);
  second.resolve({ members: [{ _id: "new", babySpaceId: "baby-a", userId: "me", role: "member", status: "active" }], joinRequests: [] });
  await retry;
  first.resolve({ members: [{ _id: "old", babySpaceId: "baby-a", userId: "me", role: "admin", status: "active" }], joinRequests: [] });
  await loading;
  assert.equal(instance.data.displayMembers[0]._id, "new");
  assert.equal(instance.data.slowLoading, false);
});

test("permission denial removes members and invite before one recovery", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  inviteByBaby = { "baby-a": { id: "invite-a", token: "token-a" } };
  clearedInvite = null;
  let lookups = 0;
  accessImpl = async () => { lookups += 1; return { babySpaceId: "", babySpaces: [] }; };
  overviewImpl = async () => { throw Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }); };
  deniedImpl = (currentApp, error) => {
    if (error?.code !== "PERMISSION_DENIED") return false;
    currentApp.globalData.defaultBabySpaceId = "";
    return true;
  };
  const instance = context();
  try {
    const loading = instance.reload();
    await loading;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(clearedInvite, "baby-a");
    assert.deepEqual(instance.data.displayMembers, []);
    assert.equal(instance.data.invitePath, "");
    assert.equal(instance.data.canManageCurrentBaby, false);
    assert.equal(lookups, 1);
    assert.equal(instance.data.loading, false);
  } finally {
    deniedImpl = () => false;
    inviteByBaby = {};
  }
});

test("member background result respects unload and baby switch", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  accessImpl = () => { throw new Error("baby list must not run"); };
  let options;
  overviewImpl = async (_id, value) => {
    options = value;
    return { members: [{ _id: "a", babySpaceId: "baby-a", userId: "me", role: "member", status: "active" }], joinRequests: [] };
  };
  const instance = context();
  await instance.reload();
  app.globalData.defaultBabySpaceId = "baby-b";
  options.onRevalidated({ members: [{ _id: "wrong", babySpaceId: "baby-a", userId: "me", role: "admin", status: "active" }], joinRequests: [] });
  assert.equal(instance.data.displayMembers[0]._id, "a");
  instance.onUnload();
  app.globalData.defaultBabySpaceId = "baby-a";
  options.onRevalidated({ members: [], joinRequests: [] });
  assert.equal(instance.data.displayMembers[0]._id, "a");
});

test("confirmed member change removes invalidated snapshot before reload", async () => {
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "baby-a", session: { userId: "me" } } };
  approveImpl = async () => {};
  const instance = context();
  Object.assign(instance.data, {
    babySpaceId: "baby-a", loaded: true, hasOverview: true,
    displayMembers: [{ _id: "old" }], requests: [{ _id: "request" }],
    inviteId: "invite-a", inviteToken: "token-a", invitePath: "/pages/invite/index?token=token-a",
    canManageCurrentBaby: true, memberManageVisible: true
  });
  const calls = [];
  instance.reload = (options) => { calls.push(options); };
  instance.approve({ currentTarget: { dataset: { id: "request" } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ forceRefresh: true }]);
  assert.equal(instance.data.hasOverview, false);
  assert.deepEqual(instance.data.displayMembers, []);
  assert.deepEqual(instance.data.requests, []);
  assert.equal(instance.data.invitePath, "");
  assert.equal(instance.data.memberManageVisible, false);
});

test("mine exposes two secondary-page entries and about keeps existing legal links", () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(root, "src/miniprogram/app.json"), "utf8"));
  const mine = fs.readFileSync(path.join(root, "src/miniprogram/pages/mine/index.wxml"), "utf8");
  const member = fs.readFileSync(path.join(root, "src/miniprogram/pages/member/index.wxml"), "utf8");
  const about = fs.readFileSync(path.join(root, "src/miniprogram/pages/about/index.wxml"), "utf8");
  assert.ok(appJson.pages.includes("pages/member/index"));
  assert.ok(appJson.pages.includes("pages/about/index"));
  assert.deepEqual(appJson.tabBar.list.map((item) => item.pagePath), ["pages/charts/index", "pages/records/index", "pages/mine/index"]);
  assert.match(mine, /bindtap="goMemberPage"/);
  assert.match(mine, /bindtap="goAboutPage"/);
  assert.doesNotMatch(mine, /class="invite-row"|class="member-row mine-list-row"|about-record-number/);
  assert.match(member, /申请列表/);
  assert.match(member, /memberManageVisible/);
  assert.match(about, /用户协议/);
  assert.match(about, /隐私政策/);
  assert.doesNotMatch(about, /about-record-number|ICP备|公网安备/);
});
