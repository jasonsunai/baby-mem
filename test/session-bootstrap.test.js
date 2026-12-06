const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const bootstrapPath = path.join(root, "src/miniprogram/services/sessionBootstrap.ts");
let bootstrapImpl;
let preloadCalls;
let resolveAccessImpl;
let sessionBootstrap;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flush() {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function loadModule() {
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== bootstrapPath) return originalLoad.call(this, request, parent, isMain);
    if (request === "./authService") return { bootstrap: (...args) => bootstrapImpl(...args) };
    if (request === "./babySpaceService") return { preloadBabySpaces: (spaces) => preloadCalls.push(spaces) };
    if (request === "./currentBabySpace") return { resolveAccessibleBabySpace: (...args) => resolveAccessImpl(...args) };
    if (request === "./logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(bootstrapPath)];
    sessionBootstrap = require(bootstrapPath);
  } finally {
    Module._load = originalLoad;
  }
}

test.beforeEach(() => {
  preloadCalls = [];
  bootstrapImpl = () => Promise.resolve(null);
  resolveAccessImpl = () => Promise.resolve({ babySpaceId: "", babySpaces: [], accessDenied: false });
  loadModule();
});

test("sessionSeedReady publishes bootstrap babies before final access resolution", async () => {
  const bootstrap = deferred();
  const access = deferred();
  let bootstrapCalls = 0;
  bootstrapImpl = () => {
    bootstrapCalls += 1;
    return bootstrap.promise;
  };
  resolveAccessImpl = () => access.promise;
  const app = { globalData: {} };

  const authReady = sessionBootstrap.startAuthBootstrap(app);
  assert.equal(bootstrapCalls, 1);
  assert.equal(app.globalData.authReadyDone, false);

  bootstrap.resolve({
    defaultBabySpaceId: "baby-1",
    updatedAt: "2026-08-29T00:00:00.000Z",
    babySpaces: [{ id: "baby-1", birthday: "2026-06-13" }]
  });
  await flush();

  const seed = await app.globalData.sessionSeedReady;
  assert.equal(seed.babySpaces[0].id, "baby-1");
  assert.equal(app.globalData.session.babySpaces[0].birthday, "2026-06-13");
  assert.equal(preloadCalls.length, 1);
  assert.equal(app.globalData.authReadyDone, false);
  let authSettled = false;
  authReady.then(() => { authSettled = true; });
  await flush();
  assert.equal(authSettled, false);

  access.resolve({ babySpaceId: "baby-1", babySpaces: [{ id: "baby-1" }], accessDenied: false });
  await authReady;
  assert.equal(app.globalData.authReadyDone, true);
});

test("bootstrap failure safely resolves both readiness promises", async () => {
  bootstrapImpl = () => Promise.reject(new Error("offline"));
  const app = { globalData: {} };
  const authReady = sessionBootstrap.startAuthBootstrap(app);

  assert.equal(await app.globalData.sessionSeedReady, null);
  assert.equal(await authReady, null);
  assert.equal(app.globalData.authReadyDone, true);
  assert.equal(app.globalData.authLoadState, "error");
});

test("invite launch marks seed readiness complete without bootstrap", async () => {
  const app = { globalData: {} };
  sessionBootstrap.completeAuthWithoutBootstrap(app);

  assert.equal(await app.globalData.sessionSeedReady, null);
  assert.equal(await app.globalData.authReady, null);
  assert.equal(app.globalData.authDeferredForInvite, true);
});

test("session merge protects newer profile and keeps all avatar fields from one version", () => {
  const current = {
    defaultBabySpaceId: "baby-1",
    nickname: "刚保存",
    avatarFileId: "cloud://new",
    avatarUrl: "cloud://new",
    avatarDisplayUrl: "https://temp.example/new.jpg",
    updatedAt: "2026-08-29T10:00:00.000Z"
  };
  const incomingOlder = {
    defaultBabySpaceId: "baby-1",
    nickname: "旧资料",
    avatarFileId: "cloud://old",
    avatarUrl: "cloud://old",
    avatarDisplayUrl: "https://temp.example/old.jpg",
    updatedAt: "2026-08-29T09:00:00.000Z"
  };

  const merged = sessionBootstrap.mergeSession(current, incomingOlder);

  assert.equal(merged.nickname, "刚保存");
  assert.equal(merged.avatarFileId, "cloud://new");
  assert.equal(merged.avatarUrl, "cloud://new");
  assert.equal(merged.avatarDisplayUrl, "https://temp.example/new.jpg");
  assert.equal(merged.updatedAt, current.updatedAt);
});
