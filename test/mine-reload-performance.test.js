const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");
const pagePath = path.join(rootDir, "src/miniprogram/pages/mine/index.ts");
let app;
let page;
let preferredBabySpaceId = "";
let listBabySpacesImpl;
let getFamilyOverviewImpl;
let startAuthBootstrapImpl = () => Promise.resolve(null);

global.getApp = () => app;
global.wx = { hideTabBar() {} };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function loadPage() {
  const originalLoad = Module._load;
  global.Page = (definition) => {
    page = definition;
  };
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== pagePath) return originalLoad.call(this, request, parent, isMain);
    if (request === "../../services/authService") return { updateProfile() {} };
    if (request === "../../services/inviteService") return { createInvite() {}, revokeInvite() {}, saveInvite() {}, readInvite: () => null, clearInvite() {} };
    if (request === "../../services/babySpaceService") {
      return {
        deleteBabySpace() {},
        listBabySpaces: (...args) => listBabySpacesImpl(...args),
        updateBabySpace() {}
      };
    }
    if (request === "../../services/currentBabyPreference") {
      return {
        clearPreferredBabySpaceId: () => { preferredBabySpaceId = ""; },
        readPreferredBabySpaceId: () => preferredBabySpaceId,
        savePreferredBabySpaceId: (id) => { preferredBabySpaceId = id; }
      };
    }
    if (request === "../../services/currentBabySpace") return { handleAccessDenied: () => false };
    if (request === "../../services/sessionBootstrap") return { startAuthBootstrap: (...args) => startAuthBootstrapImpl(...args) };
    if (request === "../../services/legalConsent") return { navigateToLegalDocument() {} };
    if (request === "../../services/logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    if (request === "../../services/summaryService") return { getHome: async () => ({ currentState: { awakeState: "awake" } }) };
    if (request === "../../services/dialog") return {};
    if (request === "../../services/toast") return { fail() {}, success() {}, show() {} };
    if (request === "../../services/memberService") {
      return {
        approveJoinRequest() {},
        getFamilyOverview: (...args) => getFamilyOverviewImpl(...args),
        invalidateMemberCache() {},
        rejectJoinRequest() {},
        removeMember() {},
        updateRelation() {},
        updateRole() {}
      };
    }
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

function sourceSpace(id) {
  return {
    id,
    name: id,
    birthday: "2026-01-01",
    gender: "unknown",
    avatarFileId: "",
    avatarUrl: "",
    memberRole: "admin",
    memberRelation: "father",
    joinedAt: null
  };
}

function createContext() {
  const context = {
    data: { ...page.data, babySpaces: [], currentBaby: null, members: [], displayMembers: [], requests: [] },
    patches: [],
    setData(patch) {
      this.patches.push(patch);
      Object.assign(this.data, patch);
    }
  };
  for (const [name, value] of Object.entries(page)) {
    if (typeof value === "function") context[name] = value.bind(context);
  }
  return context;
}

loadPage();

test("session baby is displayed immediately without loading hidden member data", async () => {
  const auth = deferred();
  const spaces = deferred();
  const overviewCalls = [];
  app = {
    globalData: {
      authReadyDone: false,
      authReady: auth.promise,
      defaultBabySpaceId: "baby-a",
      session: { userId: "user-1", babySpaces: [sourceSpace("baby-a")] }
    }
  };
  preferredBabySpaceId = "baby-a";
  listBabySpacesImpl = () => spaces.promise;
  getFamilyOverviewImpl = (babySpaceId) => {
    overviewCalls.push(babySpaceId);
    return Promise.resolve({ members: [], joinRequests: [] });
  };
  const context = createContext();

  const completion = context.reload({ preferCache: true });
  await flushPromises();

  assert.equal(context.data.currentBaby.id, "baby-a");
  assert.equal(context.data.loading, false);
  assert.deepEqual(overviewCalls, []);
  spaces.resolve({ babySpaces: [sourceSpace("baby-a")] });
  await completion;
  auth.resolve(null);
});

test("fresh list switches the baby without loading member data on mine", async () => {
  const overviewCalls = [];
  app = {
    globalData: {
      authReadyDone: true,
      defaultBabySpaceId: "baby-a",
      session: { userId: "user-1", babySpaces: [sourceSpace("baby-a")] }
    }
  };
  preferredBabySpaceId = "baby-a";
  listBabySpacesImpl = () => Promise.resolve({ babySpaces: [sourceSpace("baby-b")] });
  getFamilyOverviewImpl = (babySpaceId) => {
    overviewCalls.push(babySpaceId);
    return Promise.resolve({ members: [], joinRequests: [] });
  };
  const context = createContext();
  const completion = context.reload({ preferCache: true });
  await flushPromises();

  assert.deepEqual(overviewCalls, []);
  await completion;

  assert.equal(context.data.currentBaby.id, "baby-b");
  assert.equal(app.globalData.defaultBabySpaceId, "baby-b");
});

test("full-screen loading is used only when neither page nor session has displayable babies", async () => {
  const spaces = deferred();
  app = { globalData: { authReadyDone: true, defaultBabySpaceId: "", session: { userId: "user-1", babySpaces: [] } } };
  preferredBabySpaceId = "";
  listBabySpacesImpl = () => spaces.promise;
  getFamilyOverviewImpl = () => Promise.resolve({ members: [], joinRequests: [] });
  const context = createContext();

  const completion = context.reload({ preferCache: true });
  await flushPromises();
  assert.equal(context.data.loading, true);

  spaces.resolve({ babySpaces: [] });
  await completion;
  assert.equal(context.data.loading, false);
});

test("auth bootstrap failure exposes retry state instead of default user state", async () => {
  app = {
    globalData: {
      authReadyDone: false,
      authReady: Promise.resolve(null),
      authLoadState: "error",
      authErrorCode: "AUTH_BOOTSTRAP_FAILED",
      defaultBabySpaceId: "",
      session: {}
    }
  };
  listBabySpacesImpl = () => { throw new Error("must not load without auth"); };
  const context = createContext();

  await context.reload();

  assert.equal(context.data.authLoadFailed, true);
  assert.equal(context.data.profileLoaded, false);
});

test("overview completion re-reads the latest confirmed profile before rendering", async () => {
  const spaces = deferred();
  const overview = deferred();
  app = {
    globalData: {
      authReadyDone: true,
      authLoadState: "ready",
      defaultBabySpaceId: "baby-a",
      session: {
        userId: "user-1",
        nickname: "旧昵称",
        avatarFileId: "cloud://old",
        avatarUrl: "cloud://old",
        avatarDisplayUrl: "https://temp.example/old.jpg",
        babySpaces: [sourceSpace("baby-a")]
      }
    }
  };
  preferredBabySpaceId = "baby-a";
  listBabySpacesImpl = () => spaces.promise;
  getFamilyOverviewImpl = () => overview.promise;
  const context = createContext();

  const completion = context.reload({ forceRefresh: true });
  await flushPromises();
  app.globalData.session = {
    ...app.globalData.session,
    nickname: "新昵称",
    avatarFileId: "cloud://new",
    avatarUrl: "cloud://new",
    avatarDisplayUrl: "https://temp.example/new.jpg",
    updatedAt: "2026-08-29T10:00:00.000Z"
  };
  spaces.resolve({ babySpaces: [sourceSpace("baby-a")] });
  await flushPromises();
  overview.resolve({ members: [], joinRequests: [] });
  await completion;

  assert.equal(context.data.profileDisplayName, "新昵称");
  assert.equal(context.data.profileAvatarFileId, "cloud://new");
  assert.equal(context.data.profileAvatarUrl, "https://temp.example/new.jpg");
});
