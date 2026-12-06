const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const pagePath = path.join(root, "src/miniprogram/pages/mine/index.ts");
let page;
let app;
let updateProfileImpl;
let listBabySpacesImpl;
let getFamilyOverviewImpl;
let invalidationCount;
let toastMessages;

global.getApp = () => app;

function loadPage() {
  const originalLoad = Module._load;
  global.Page = (definition) => { page = definition; };
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== pagePath) return originalLoad.call(this, request, parent, isMain);
    if (request === "../../services/authService") return { updateProfile: (...args) => updateProfileImpl(...args) };
    if (request === "../../services/sessionBootstrap") return { startAuthBootstrap: () => Promise.resolve(null) };
    if (request === "../../services/inviteService") return { createInvite() {}, revokeInvite() {}, saveInvite() {}, readInvite: () => null, clearInvite() {} };
    if (request === "../../services/babySpaceService") return { deleteBabySpace() {}, listBabySpaces: (...args) => listBabySpacesImpl(...args), updateBabySpace() {} };
    if (request === "../../services/currentBabyPreference") return { clearPreferredBabySpaceId() {}, readPreferredBabySpaceId: () => "", savePreferredBabySpaceId() {} };
    if (request === "../../services/currentBabySpace") return { handleAccessDenied: () => false };
    if (request === "../../services/legalConsent") return { navigateToLegalDocument() {} };
    if (request === "../../services/logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    if (request === "../../services/summaryService") return { getHome: async () => ({ currentState: { awakeState: "awake" } }) };
    if (request === "../../services/dialog") return {};
    if (request === "../../services/toast") return { fail() {}, success() {}, show(message) { toastMessages.push(message); } };
    if (request === "../../services/memberService") return {
      approveJoinRequest() {},
      getFamilyOverview: (...args) => getFamilyOverviewImpl(...args),
      invalidateMemberCache: () => { invalidationCount += 1; },
      rejectJoinRequest() {},
      removeMember() {},
      updateRelation() {},
      updateRole() {}
    };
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

function createContext() {
  const context = {
    data: { ...page.data, babySpaces: [], currentBaby: null, members: [], displayMembers: [], requests: [] },
    setData(patch) { Object.assign(this.data, patch); }
  };
  for (const [name, value] of Object.entries(page)) {
    if (typeof value === "function") context[name] = value.bind(context);
  }
  return context;
}

test.beforeEach(() => {
  invalidationCount = 0;
  toastMessages = [];
  updateProfileImpl = () => Promise.resolve({
    confirmed: true,
    memberMirrorSynced: true,
    user: {
      userId: "u_1",
      nickname: "微信昵称",
      avatarUrl: "cloud://new",
      avatarFileId: "cloud://new",
      avatarDisplayUrl: "https://temp.example/new.jpg",
      updatedAt: "2026-08-29T10:00:00.000Z"
    }
  });
  listBabySpacesImpl = () => Promise.resolve({ babySpaces: [] });
  getFamilyOverviewImpl = () => Promise.resolve({ members: [], joinRequests: [] });
  app = { globalData: { authReadyDone: true, authLoadState: "ready", defaultBabySpaceId: "", session: { userId: "u_1", nickname: "", avatarFileId: "", avatarUrl: "", babySpaces: [] } } };
  global.wx = { hideTabBar() {}, cloud: { uploadFile(options) { options.success({ fileID: "cloud://new" }); } } };
  loadPage();
});

test("nickname input updates page data and direct save submits nickname", async () => {
  const context = createContext();
  context.openProfileEditor();
  context.onProfileNicknameInput({ detail: { value: "微信昵称" } });
  context.saveProfile();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(context.data.profileNickname, "微信昵称");
  assert.equal(app.globalData.session.nickname, "微信昵称");
  assert.equal(context.data.profileEditing, false);
  assert.equal(invalidationCount, 1);
});

test("nickname-only form submit saves the current native input value before bindinput settles", async () => {
  let patch;
  updateProfileImpl = (value) => {
    patch = value;
    return Promise.resolve({
      confirmed: true,
      memberMirrorSynced: true,
      user: {
        userId: "u_1",
        nickname: "微信昵称",
        avatarUrl: "",
        avatarFileId: "",
        avatarDisplayUrl: "",
        updatedAt: "2026-08-29T10:00:00.000Z"
      }
    });
  };
  const context = createContext();
  context.openProfileEditor();

  context.saveProfile({ detail: { value: { nickname: "微信昵称" } } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(patch, { nickname: "微信昵称" });
  assert.equal(app.globalData.session.nickname, "微信昵称");
  assert.equal(app.globalData.session.avatarFileId, "");
  assert.equal(context.data.profileEditing, false);
});

test("nickname-only submit remains saveable when selected WeChat nickname matches saved nickname", async () => {
  app.globalData.session = {
    ...app.globalData.session,
    nickname: "微信昵称",
    avatarFileId: "",
    avatarUrl: ""
  };
  let patch;
  updateProfileImpl = (value) => {
    patch = value;
    return Promise.resolve({
      confirmed: true,
      memberMirrorSynced: true,
      user: {
        userId: "u_1",
        nickname: "微信昵称",
        avatarUrl: "",
        avatarFileId: "",
        avatarDisplayUrl: "",
        updatedAt: "2026-08-29T10:00:00.000Z"
      }
    });
  };
  const context = createContext();
  context.openProfileEditor();

  context.saveProfile({ detail: { value: { nickname: "微信昵称" } } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(patch, { nickname: "微信昵称" });
  assert.equal(context.data.profileEditing, false);
  assert.equal(context.data.profileNeedsSetup, true);
});

test("avatar-only save preserves saved nickname", async () => {
  app.globalData.session = { ...app.globalData.session, nickname: "旧昵称", avatarFileId: "cloud://old", avatarUrl: "cloud://old" };
  const avatarContext = createContext();
  avatarContext.openProfileEditor();
  avatarContext.onChooseWechatAvatar({ detail: { avatarUrl: "/tmp/avatar.jpg" } });
  await new Promise((resolve) => setImmediate(resolve));
  let patch;
  updateProfileImpl = (value) => { patch = value; return Promise.resolve({
    confirmed: true,
    user: { userId: "u_1", nickname: "旧昵称", avatarUrl: "cloud://new", avatarFileId: "cloud://new", avatarDisplayUrl: "https://temp.example/new.jpg", updatedAt: "2026-08-29T10:00:00.000Z" }
  }); };
  avatarContext.saveProfile();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(patch, { avatarFileId: "cloud://new" });
  assert.equal(app.globalData.session.nickname, "旧昵称");
});

test("avatar-only first profile save succeeds while nickname remains optional", async () => {
  let patch;
  updateProfileImpl = (value) => {
    patch = value;
    return Promise.resolve({
      confirmed: true,
      memberMirrorSynced: true,
      user: {
        userId: "u_1",
        nickname: "",
        avatarUrl: "cloud://new",
        avatarFileId: "cloud://new",
        avatarDisplayUrl: "https://temp.example/new.jpg",
        updatedAt: "2026-08-29T10:00:00.000Z"
      }
    });
  };
  const context = createContext();
  context.openProfileEditor();
  context.onChooseWechatAvatar({ detail: { avatarUrl: "/tmp/avatar.jpg" } });
  await new Promise((resolve) => setImmediate(resolve));

  context.saveProfile({ detail: { value: { nickname: "" } } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(patch, { avatarFileId: "cloud://new" });
  assert.equal(app.globalData.session.nickname, "");
  assert.equal(app.globalData.session.avatarFileId, "cloud://new");
  assert.equal(context.data.profileEditing, false);
});

test("profile editor submits nickname through a native form instead of button tap timing", () => {
  const template = fs.readFileSync(path.join(root, "src/miniprogram/pages/mine/index.wxml"), "utf8");

  assert.match(template, /<form[^>]*class="profile-editor"[^>]*bindsubmit="saveProfile"/);
  assert.match(template, /<input[^>]*name="nickname"[^>]*type="nickname"/);
  assert.match(template, /class="profile-save-button"[^>]*form-type="submit"/);
  assert.doesNotMatch(template, /class="profile-save-button"[^>]*bindtap="saveProfile"/);
});

test("unconfirmed profile save keeps editor and input content", async () => {
  const context = createContext();
  context.openProfileEditor();
  context.onProfileNicknameInput({ detail: { value: "待确认" } });
  const error = new Error("PROFILE_SAVE_UNCONFIRMED");
  error.code = "PROFILE_SAVE_UNCONFIRMED";
  updateProfileImpl = () => Promise.reject(error);

  context.saveProfile();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(context.data.profileSaving, false);
  assert.equal(context.data.profileEditing, true);
  assert.equal(context.data.profileNickname, "待确认");
});

test("avatar upload failure restores the previous preview and does not create a patch", async () => {
  app.globalData.session = {
    ...app.globalData.session,
    nickname: "旧昵称",
    avatarFileId: "cloud://old",
    avatarUrl: "cloud://old",
    avatarDisplayUrl: "https://temp.example/old.jpg"
  };
  global.wx.cloud.uploadFile = (options) => options.fail({ errMsg: "upload:fail cancelled" });
  const context = createContext();
  context.openProfileEditor();
  context.onChooseWechatAvatar({ detail: { avatarUrl: "/tmp/new-avatar.jpg" } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(context.data.profileAvatarFileId, "cloud://old");
  assert.equal(context.data.profileAvatarUrl, "https://temp.example/old.jpg");
  assert.equal(context.data.profileAvatarUploading, false);
});

test("opening profile editor clears nickname input so WeChat can offer quick fill", () => {
  app.globalData.session = { ...app.globalData.session, nickname: "原昵称" };
  const context = createContext();
  context.data.profileNickname = "原昵称";
  context.openProfileEditor();

  assert.equal(context.data.profileNickname, "");
  assert.equal(app.globalData.session.nickname, "原昵称");
  assert.equal(context.data.profileEditing, true);
});

test("opening profile editor requests WeChat privacy authorization before showing nickname input", () => {
  let privacyOptions;
  global.wx.requirePrivacyAuthorize = (options) => { privacyOptions = options; };
  const context = createContext();

  context.openProfileEditor();
  assert.equal(context.data.profileEditing, false);

  privacyOptions.success();
  assert.equal(context.data.profileEditing, true);
  assert.equal(context.data.profileNickname, "");
});

test("privacy authorization failure keeps profile editor closed with a clear hint", () => {
  let privacyOptions;
  global.wx.requirePrivacyAuthorize = (options) => { privacyOptions = options; };
  const context = createContext();

  context.openProfileEditor();
  privacyOptions.fail({ errMsg: "requirePrivacyAuthorize:fail privacy permission is not authorized" });

  assert.equal(context.data.profileEditing, false);
  assert.deepEqual(toastMessages, ["需要同意微信隐私保护指引后才能选择微信昵称"]);
});

test("WeChat privacy listener shows the agreement dialog and resolves user choice", () => {
  let privacyListener;
  let resolvedValue;
  global.wx.onNeedPrivacyAuthorization = (listener) => { privacyListener = listener; };
  const context = createContext();

  context.registerWechatPrivacyAuthorizationListener();
  privacyListener((value) => { resolvedValue = value; });
  assert.equal(context.data.wechatPrivacyVisible, true);

  context.agreeWechatPrivacyAuthorization();
  assert.equal(context.data.wechatPrivacyVisible, false);
  assert.deepEqual(resolvedValue, { event: "agree", buttonId: "profile-privacy-agree" });
});

test("privacy listener follows tab visibility and pending authorization survives a temporary hide", () => {
  const registered = [];
  const unregistered = [];
  let resolvedValue;
  global.wx.onNeedPrivacyAuthorization = (listener) => { registered.push(listener); };
  global.wx.offNeedPrivacyAuthorization = (listener) => { unregistered.push(listener); };
  const context = createContext();

  context.onShow();
  assert.equal(registered.length, 1);
  registered[0]((value) => { resolvedValue = value; });

  context.onHide();
  assert.deepEqual(unregistered, [registered[0]]);
  assert.equal(context.data.wechatPrivacyVisible, true);
  assert.equal(resolvedValue, undefined);

  context.onShow();
  assert.equal(registered.length, 2);
  context.agreeWechatPrivacyAuthorization();
  assert.deepEqual(resolvedValue, { event: "agree", buttonId: "profile-privacy-agree" });
});

test("unloading mine rejects an unresolved privacy request", () => {
  let privacyListener;
  let resolvedValue;
  global.wx.onNeedPrivacyAuthorization = (listener) => { privacyListener = listener; };
  global.wx.offNeedPrivacyAuthorization = () => {};
  const context = createContext();

  context.onShow();
  privacyListener((value) => { resolvedValue = value; });
  context.onUnload();

  assert.deepEqual(resolvedValue, { event: "disagree" });
  assert.equal(context.wechatPrivacyAuthorizationListener, null);
  assert.equal(context.wechatPrivacyAuthorizationResolver, null);
});

test("WeChat privacy dialog buttons share the available width without overflowing", () => {
  const stylesheet = fs.readFileSync(path.join(root, "src/miniprogram/pages/mine/index.wxss"), "utf8");
  const actionsRule = stylesheet.match(/\.wechat-privacy-actions\s*\{([^}]*)\}/)?.[1] || "";
  const buttonRule = stylesheet.match(/\.wechat-privacy-button\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(actionsRule, /display:\s*flex/);
  assert.match(actionsRule, /width:\s*100%/);
  assert.match(buttonRule, /flex:\s*1 1 0/);
  assert.match(buttonRule, /width:\s*0/);
  assert.match(buttonRule, /min-width:\s*0/);
});

test("profile editor actions keep cancel and save buttons in separate equal-width columns", () => {
  const stylesheet = fs.readFileSync(path.join(root, "src/miniprogram/pages/mine/index.wxss"), "utf8");
  const actionsRule = stylesheet.match(/\.profile-editor-actions\s*\{([^}]*)\}/)?.[1] || "";
  const buttonRule = stylesheet.match(/\.profile-editor-actions \.profile-cancel-button,\s*\.profile-editor-actions \.profile-save-button\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(actionsRule, /display:\s*flex/);
  assert.match(actionsRule, /width:\s*100%/);
  assert.match(buttonRule, /flex:\s*1 1 0/);
  assert.match(buttonRule, /width:\s*0/);
  assert.match(buttonRule, /min-width:\s*0/);
});
