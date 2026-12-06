const { updateProfile } = require("../../services/authService");
const { deleteBabySpace, listBabySpaces, updateBabySpace } = require("../../services/babySpaceService");
const { handleAccessDenied } = require("../../services/currentBabySpace");
const { clearPreferredBabySpaceId, readPreferredBabySpaceId, savePreferredBabySpaceId } = require("../../services/currentBabyPreference");
const { navigateToLegalDocument } = require("../../services/legalConsent");
const { createLogger } = require("../../services/logger");
const Dialog = require("../../services/dialog");
const Toast = require("../../services/toast");
const { startAuthBootstrap } = require("../../services/sessionBootstrap");
const { invalidateMemberCache } = require("../../services/memberService");

type BabyGender = "unknown" | "female" | "male";

type SessionProfile = {
  userId?: string;
  openid?: string;
  unionid?: string;
  defaultBabySpaceId?: string | null;
  nickname?: string;
  avatarUrl?: string;
  avatarFileId?: string;
  avatarDisplayUrl?: string;
  updatedAt?: string;
  babySpaces?: BabySpaceSource[];
};
type ReloadOptions = {
  preferCache?: boolean;
  forceRefresh?: boolean;
  profileSaveFollowup?: boolean;
};

type ProfileEvent = {
  detail?: {
    value?: string | { nickname?: string };
    nickname?: string;
  };
};

type PrivacyAuthorizationResult = { event: "agree" | "disagree"; buttonId?: string };
type PrivacyAuthorizationResolver = (result: PrivacyAuthorizationResult) => void;
type PrivacyAuthorizationListener = (resolve: PrivacyAuthorizationResolver) => void;

type BabySpaceItem = {
  id: string;
  name: string;
  birthday: string;
  gender: string;
  gestationalAgeDays: number | null;
  gestationalAgeText: string;
  avatarFileId: string;
  avatarUrl?: string;
  avatarText: string;
  memberRole: "admin" | "member";
  canManage: boolean;
  active: boolean;
  monthAgeText?: string;
};

type BabySpaceSource = {
  id: string;
  name: string;
  birthday: string;
  gender?: string;
  gestationalAgeDays?: number | null;
  avatarFileId?: string;
  avatarUrl?: string;
  memberRole: "admin" | "member";
};

const genderValues = ["unknown", "female", "male"] as const;
const genderColumns = ["暂不填写", "女宝", "男宝"];
const termGestationalWeekColumns = Array.from({ length: 6 }, (_, index) => `${37 + index}周`);
const pretermGestationalWeekColumns = Array.from({ length: 9 }, (_, index) => `${36 - index}周`);
const gestationalDayColumns = Array.from({ length: 7 }, (_, index) => `${index}天`);
const log = createLogger("page.mine");
const MINE_SWR_MS = 5 * 60 * 1000;
const genderLabels: Record<string, string> = {
  unknown: "暂不填写",
  female: "女宝",
  male: "男宝"
};

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateTimestamp(dateText: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText || "");
  if (!match) {
    return Date.now();
  }

  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
}

function formatMonthDayAge(birthday?: string): string {
  if (!birthday) {
    return "月龄未知";
  }

  const birth = new Date(`${birthday}T00:00:00`);
  const now = new Date();
  if (!Number.isFinite(birth.getTime()) || birth.getTime() > now.getTime()) {
    return "月龄未知";
  }

  let months = (now.getFullYear() - birth.getFullYear()) * 12 + now.getMonth() - birth.getMonth();
  let anchor = new Date(birth);
  anchor.setMonth(anchor.getMonth() + months);
  if (anchor.getTime() > now.getTime()) {
    months -= 1;
    anchor = new Date(birth);
    anchor.setMonth(anchor.getMonth() + months);
  }

  const days = Math.max(0, Math.floor((now.getTime() - anchor.getTime()) / 86400000));
  return `${Math.max(0, months)}月${days}天`;
}

function normalizeGestationalAgeDays(value: unknown): number | null {
  const days = Number(value);
  return Number.isInteger(days) && days >= 28 * 7 && days <= 42 * 7 + 6 ? days : null;
}

function formatGestationalAge(value: unknown): string {
  const days = normalizeGestationalAgeDays(value);
  if (days === null) {
    return "足月 · 胎龄待补充（当前按40周计算）";
  }
  return `${days < 37 * 7 ? "早产" : "足月"} · ${Math.floor(days / 7)}周${days % 7}天`;
}

function firstChar(text?: string): string {
  return String(text || "").trim().slice(0, 1) || "员";
}

function babyAvatarText(name?: string): string {
  return String(name || "").trim().slice(0, 1) || "宝";
}

function isCloudFileId(value?: string): boolean {
  return /^cloud:\/\//.test(String(value || ""));
}

function resolveDisplayAvatarUrl(value?: string, urls: Record<string, string> = {}): string {
  const avatarUrl = String(value || "");
  if (!avatarUrl) {
    return "";
  }
  if (!isCloudFileId(avatarUrl)) {
    return avatarUrl;
  }

  const resolved = String(urls[avatarUrl] || "");
  return resolved && !isCloudFileId(resolved) ? resolved : "";
}

function currentSession(): SessionProfile {
  const app = getApp();
  return (app.globalData.session as SessionProfile | undefined) || {};
}

function requireWechatPrivacyAuthorization(onComplete: (authorized: boolean) => void) {
  if (typeof wx.requirePrivacyAuthorize !== "function") {
    onComplete(true);
    return;
  }

  wx.requirePrivacyAuthorize({
    success: () => {
      log.info("mine.profile.privacy_authorized", "wechat privacy authorization confirmed");
      onComplete(true);
    },
    fail: (error) => {
      log.warn("mine.profile.privacy_denied", "wechat privacy authorization was not confirmed", {
        errMsg: error?.errMsg || error?.message || "PRIVACY_AUTHORIZATION_FAILED"
      });
      onComplete(false);
    }
  });
}

function sessionAvatarFileId(session: SessionProfile): string {
  return String(session.avatarFileId || session.avatarUrl || "").trim();
}

function sessionAvatarDisplayUrl(session: SessionProfile): string {
  return resolveDisplayAvatarUrl(session.avatarDisplayUrl) || resolveDisplayAvatarUrl(sessionAvatarFileId(session));
}

function mapBabySpaces(spaces: BabySpaceSource[], currentBabySpaceId: string): BabySpaceItem[] {
  return (spaces || []).map((space) => ({
    id: space.id,
    name: space.name,
    birthday: space.birthday,
    gender: space.gender || "unknown",
    gestationalAgeDays: normalizeGestationalAgeDays(space.gestationalAgeDays),
    gestationalAgeText: formatGestationalAge(space.gestationalAgeDays),
    avatarFileId: space.avatarFileId || "",
    avatarUrl: space.avatarUrl || "",
    avatarText: babyAvatarText(space.name),
    memberRole: space.memberRole,
    canManage: space.memberRole === "admin",
    active: space.id === currentBabySpaceId,
    monthAgeText: formatMonthDayAge(space.birthday)
  }));
}

function chooseBabySpaceId(spaces: BabySpaceSource[], candidates: string[]): string {
  return candidates.find((candidate) => candidate && spaces.some((space) => space.id === candidate)) || spaces[0]?.id || "";
}

function settle<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );
}

let mineReloadSeq = 0;

Page({
  data: {
    babySpaces: [] as BabySpaceItem[],
    currentBaby: null as BabySpaceItem | null,
    currentRole: "member",
    canManageCurrentBaby: false,
    editingBaby: null as BabySpaceItem | null,
    editBabyVisible: false,
    editBabyName: "",
    editBirthday: "",
    editBirthdayTimestamp: Date.now(),
    maxBirthdayDate: Date.now(),
    editBirthdayPickerVisible: false,
    editGender: "unknown" as BabyGender,
    editGenderLabel: "暂不填写",
    genderColumns,
    editGenderPickerVisible: false,
    editGestationalAgeOriginalDays: null as number | null,
    editGestationalAgeType: "term" as "term" | "preterm",
    editGestationalAgeWeeks: 40,
    editGestationalAgeExtraDays: 0,
    editGestationalAgeLabel: "足月 · 40周0天",
    editGestationalAgeColumns: [{ values: termGestationalWeekColumns }, { values: gestationalDayColumns }],
    editGestationalAgePickerVisible: false,
    editAvatarFileId: "",
    editAvatarTempPath: "",
    editAvatarUploading: false,
    editAvatarText: "宝",
    profileNickname: "",
    profileAvatarFileId: "",
    profileAvatarUrl: "",
    editAvatarUrl: "",
    profileDisplayName: "微信用户",
    profileAvatarText: "微",
    profileNeedsSetup: true,
    profileLoaded: false,
    profileEditing: false,
    profileAvatarUploading: false,
    profileSaving: false,
    wechatPrivacyVisible: false,
    authLoadFailed: false,
    loading: false
  },

  wechatPrivacyAuthorizationResolver: null as PrivacyAuthorizationResolver | null,
  wechatPrivacyAuthorizationListener: null as PrivacyAuthorizationListener | null,

  registerWechatPrivacyAuthorizationListener() {
    if (this.wechatPrivacyAuthorizationListener || typeof wx.onNeedPrivacyAuthorization !== "function") {
      return;
    }

    const listener: PrivacyAuthorizationListener = (resolve) => {
      const pendingResolve = this.wechatPrivacyAuthorizationResolver as PrivacyAuthorizationResolver | null;
      if (pendingResolve && pendingResolve !== resolve) {
        pendingResolve({ event: "disagree" });
      }
      this.wechatPrivacyAuthorizationResolver = resolve;
      this.setData({ wechatPrivacyVisible: true });
    };
    this.wechatPrivacyAuthorizationListener = listener;
    wx.onNeedPrivacyAuthorization(listener);
  },

  unregisterWechatPrivacyAuthorizationListener() {
    const listener = this.wechatPrivacyAuthorizationListener as PrivacyAuthorizationListener | null;
    if (listener && typeof wx.offNeedPrivacyAuthorization === "function") {
      wx.offNeedPrivacyAuthorization(listener);
    }
    this.wechatPrivacyAuthorizationListener = null;
  },

  onShow() {
    this.registerWechatPrivacyAuthorizationListener();
    if (wx.hideTabBar) {
      wx.hideTabBar({ animation: false });
    }
    const app = getApp();
    log.info("mine.onShow", "mine page shown", {
      defaultBabySpaceId: app.globalData.defaultBabySpaceId,
      authReadyDone: app.globalData.authReadyDone,
      currentBabyId: (this.data.currentBaby as BabySpaceItem | null)?.id || "",
      babyCount: (this.data.babySpaces as BabySpaceItem[]).length
    });
    this.reload({ preferCache: true });
  },

  onHide() {
    this.unregisterWechatPrivacyAuthorizationListener();
  },

  onUnload() {
    mineReloadSeq += 1;
    this.unregisterWechatPrivacyAuthorizationListener();
    const resolve = this.wechatPrivacyAuthorizationResolver as PrivacyAuthorizationResolver | null;
    this.wechatPrivacyAuthorizationResolver = null;
    resolve?.({ event: "disagree" });
  },

  getBabySpaceId(): string | null {
    const app = getApp();
    return (app.globalData.defaultBabySpaceId as string | undefined) || null;
  },

  async reload(options?: ReloadOptions) {
    const app = getApp();
    const reloadSeq = ++mineReloadSeq;
    const startedAt = Date.now();
    let authWaitMs = 0;
    const existingSpaces = (this.data.babySpaces as BabySpaceItem[]) || [];
    const initialSession = currentSession();
    const hasSeedBeforeAuth = Boolean(existingSpaces.length || initialSession.babySpaces?.length);
    const shouldShowLoading = !hasSeedBeforeAuth;
    log.info("mine.reload.start", "mine reload start", {
      preferCache: Boolean(options?.preferCache),
      forceRefresh: Boolean(options?.forceRefresh),
      shouldShowLoading,
      defaultBabySpaceId: app.globalData.defaultBabySpaceId,
      authReadyDone: app.globalData.authReadyDone
    });
    if (app.globalData.authReadyDone && app.globalData.authLoadState === "error") {
      const session = currentSession();
      this.setData({
        loading: false,
        authLoadFailed: true,
        profileLoaded: Boolean(session.nickname || sessionAvatarFileId(session))
      });
      log.warn("mine.reload.auth_failed", "auth bootstrap previously failed", { errorCode: app.globalData.authErrorCode || "AUTH_BOOTSTRAP_FAILED" });
      return;
    }
    if (!hasSeedBeforeAuth && !app.globalData.authReadyDone && app.globalData.authReady) {
      if (shouldShowLoading) {
        this.setData({ loading: true });
      }
      log.info("mine.reload.wait_auth", "mine reload waits for auth bootstrap");
      const authWaitStartedAt = Date.now();
      await app.globalData.authReady;
      authWaitMs = Date.now() - authWaitStartedAt;
      if (reloadSeq !== mineReloadSeq) return;
      if (app.globalData.authLoadState === "error") {
        const failedSession = currentSession();
      this.setData({
          loading: false,
          authLoadFailed: true,
          profileLoaded: Boolean(failedSession.nickname || sessionAvatarFileId(failedSession))
        });
        log.warn("mine.reload.auth_failed", "auth bootstrap failed during mine reload", { errorCode: app.globalData.authErrorCode || "AUTH_BOOTSTRAP_FAILED" });
        return;
      }
      log.info("mine.reload.auth_done", "auth bootstrap resolved during mine reload", { defaultBabySpaceId: app.globalData.defaultBabySpaceId });
    }

    const session = currentSession();
    const sessionSpaces = (session.babySpaces || []) as BabySpaceSource[];
    const seedSource = existingSpaces.length ? existingSpaces : sessionSpaces;
    const preferredBabySpaceId = readPreferredBabySpaceId() || String(app.globalData.defaultBabySpaceId || "") || String(session.defaultBabySpaceId || "");
    const seedBabySpaceId = chooseBabySpaceId(seedSource, [preferredBabySpaceId]);
    const seedSpaces = mapBabySpaces(seedSource, seedBabySpaceId);
    const seedCurrent = seedSpaces.find((space) => space.id === seedBabySpaceId) || null;
    const usedSessionSpaces = !existingSpaces.length && sessionSpaces.length > 0;
    this.setData({
      loading: shouldShowLoading,
      ...(seedSpaces.length ? {
        babySpaces: seedSpaces,
        currentBaby: seedCurrent,
        currentRole: seedCurrent?.memberRole || "member",
        canManageCurrentBaby: seedCurrent?.canManage || false
      } : {}),
      profileNickname: session.nickname || "",
      profileAvatarFileId: sessionAvatarFileId(session),
      profileAvatarUrl: sessionAvatarDisplayUrl(session),
      profileDisplayName: session.nickname || "微信用户",
      profileAvatarText: firstChar(session.nickname || "微信用户"),
      profileNeedsSetup: !session.nickname || !sessionAvatarFileId(session),
      profileLoaded: true,
      authLoadFailed: false
    });
    if (seedBabySpaceId) {
      app.globalData.defaultBabySpaceId = seedBabySpaceId;
    }

    const forceRefresh = Boolean(options?.forceRefresh);
    const spaceWaitStartedAt = Date.now();
    const spacesPromise = settle(listBabySpaces({
      forceRefresh,
      staleWhileRevalidateMs: forceRefresh ? 0 : MINE_SWR_MS,
      onRevalidated: () => {
        if (reloadSeq === mineReloadSeq) this.reload({ preferCache: true });
      },
      onRevalidateError: (error) => {
        if (reloadSeq !== mineReloadSeq) return;
        if (handleAccessDenied(app, error)) this.reload({ forceRefresh: true });
        else log.warn("mine.reload.spaces_revalidate_failed", "baby space background refresh failed", { error });
      }
    }));

    try {
      const spaceResult = await spacesPromise;
      const spaceWaitMs = Date.now() - spaceWaitStartedAt;
      if (reloadSeq !== mineReloadSeq) return;

      let babySpaces = seedSpaces;
      let currentBabySpaceId = seedBabySpaceId;
      if (spaceResult.ok) {
        const freshSource = spaceResult.value.babySpaces as BabySpaceSource[];
        currentBabySpaceId = chooseBabySpaceId(freshSource, [readPreferredBabySpaceId(), String(app.globalData.defaultBabySpaceId || ""), seedBabySpaceId]);
        babySpaces = mapBabySpaces(freshSource, currentBabySpaceId);
        if (currentBabySpaceId) {
          app.globalData.defaultBabySpaceId = currentBabySpaceId;
          savePreferredBabySpaceId(currentBabySpaceId);
        } else {
          app.globalData.defaultBabySpaceId = "";
          clearPreferredBabySpaceId();
        }
      } else if (!currentBabySpaceId) {
        throw spaceResult.error;
      } else {
        log.warn("mine.reload.spaces_failed", "baby space refresh failed; retaining seed data", { error: spaceResult.error });
      }

      const currentSpace = babySpaces.find((space) => space.id === currentBabySpaceId) || null;
      this.setData({
        babySpaces,
        currentBaby: currentSpace,
        currentRole: currentSpace?.memberRole || "member",
        canManageCurrentBaby: currentSpace?.canManage || false,
        loading: false
      });

      if (!currentBabySpaceId) {
        log.warn("mine.reload.no_space", "mine reload found no active baby space", { durationMs: Date.now() - startedAt });
        return;
      }

      const latestSession = currentSession();
      const profileNickname = latestSession.nickname || "";
      const profileAvatarFileId = sessionAvatarFileId(latestSession);
      const profileAvatarUrl = sessionAvatarDisplayUrl(latestSession);
      this.setData({
        profileNickname,
        profileAvatarFileId,
        profileAvatarUrl,
        profileDisplayName: profileNickname || "微信用户",
        profileAvatarText: firstChar(profileNickname || "微信用户"),
        profileNeedsSetup: !profileNickname || !profileAvatarFileId,
        loading: false
      });
      log.info("mine.reload.ok", "mine reload ok", {
        durationMs: Date.now() - startedAt,
        babyCount: babySpaces.length,
        currentBabySpaceId,
        canManageCurrentBaby: currentSpace?.canManage || false,
        authWaitMs,
        spaceWaitMs,
        usedSessionSpaces
      });
    } catch (error) {
      if (reloadSeq !== mineReloadSeq) return;
      console.error("mine.reload failed", error);
      log.error("mine.reload.failed", "mine reload failed", { durationMs: Date.now() - startedAt, error });
      this.setData({ loading: false });
      Toast.fail(options?.profileSaveFollowup ? "资料已保存，刷新失败" : "加载失败");
    }
  },

  onProfileAvatarError() {
    this.setData({ profileAvatarUrl: "" });
  },

  onProfileNicknameInput(event: { detail: { value: string } }) {
    const nickname = String(event.detail.value || "");
    this.setData({
      profileNickname: nickname,
      profileAvatarText: firstChar(nickname || this.data.profileDisplayName)
    });
  },

  openProfileEditor() {
    requireWechatPrivacyAuthorization((authorized) => {
      if (!authorized) {
        Toast.show("需要同意微信隐私保护指引后才能选择微信昵称");
        return;
      }
      const session = currentSession();
      const avatarFileId = sessionAvatarFileId(session);
      this.setData({
        profileEditing: true,
        profileNickname: "",
        profileAvatarFileId: avatarFileId,
        profileAvatarUrl: sessionAvatarDisplayUrl(session)
      });
    });
  },

  agreeWechatPrivacyAuthorization() {
    const resolve = this.wechatPrivacyAuthorizationResolver as PrivacyAuthorizationResolver | null;
    this.wechatPrivacyAuthorizationResolver = null;
    this.setData({ wechatPrivacyVisible: false });
    resolve?.({ event: "agree", buttonId: "profile-privacy-agree" });
  },

  rejectWechatPrivacyAuthorization() {
    const resolve = this.wechatPrivacyAuthorizationResolver as PrivacyAuthorizationResolver | null;
    this.wechatPrivacyAuthorizationResolver = null;
    this.setData({ wechatPrivacyVisible: false });
    resolve?.({ event: "disagree" });
  },

  closeProfileEditor() {
    const session = currentSession();
    const avatarFileId = sessionAvatarFileId(session);
    this.setData({
      profileNickname: session.nickname || "",
      profileAvatarFileId: avatarFileId,
      profileAvatarUrl: sessionAvatarDisplayUrl(session),
      profileDisplayName: session.nickname || "微信用户",
      profileAvatarText: firstChar(session.nickname || "微信用户"),
      profileNeedsSetup: !session.nickname || !avatarFileId,
      profileEditing: false,
      profileAvatarUploading: false
    });
  },

  onChooseWechatAvatar(event: { detail?: { avatarUrl?: string } }) {
    const avatarUrl = String(event.detail?.avatarUrl || "");
    if (!avatarUrl) {
      log.warn("mine.profileAvatar.choose.empty", "profile avatar choose returned empty path", { stage: "chooseAvatar" });
      Toast.fail("没有选择头像");
      return;
    }

    const previousAvatarUrl = this.data.profileAvatarUrl || sessionAvatarDisplayUrl(currentSession());
    if (!wx.cloud) {
      this.setData({ profileAvatarUrl: previousAvatarUrl });
      log.error("mine.profileAvatar.cloud_unavailable", "cloud unavailable for profile avatar upload", { stage: "upload" });
      Toast.fail("云开发未初始化，无法保存头像");
      return;
    }

    this.setData({ profileAvatarUploading: true, profileAvatarUrl: avatarUrl });
    const startedAt = Date.now();
    log.info("mine.profileAvatar.upload.start", "profile avatar upload start");
    wx.cloud.uploadFile({
      cloudPath: `member-avatars/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
      filePath: avatarUrl,
      success: (uploadResult) => {
        const avatarFileId = String(uploadResult?.fileID || "");
        if (!avatarFileId) {
          this.setData({ profileAvatarUploading: false, profileAvatarUrl: previousAvatarUrl });
          log.error("mine.profileAvatar.upload.empty_file_id", "profile avatar upload returned empty file id", { stage: "upload", durationMs: Date.now() - startedAt });
          Toast.fail("头像上传失败");
          return;
        }
        this.setData({
          profileAvatarFileId: avatarFileId,
          profileAvatarUrl: avatarUrl,
          profileAvatarUploading: false
        });
        log.info("mine.profileAvatar.upload.ok", "profile avatar upload ok", { stage: "upload", durationMs: Date.now() - startedAt });
        Toast.success("头像已选择");
      },
      fail: (error: { errMsg?: string; message?: string }) => {
        this.setData({ profileAvatarUploading: false, profileAvatarUrl: previousAvatarUrl });
        log.error("mine.profileAvatar.upload.failed", "profile avatar upload failed", {
          stage: "upload",
          durationMs: Date.now() - startedAt,
          errMsg: error?.errMsg || error?.message || "UNKNOWN_UPLOAD_ERROR"
        });
        Toast.fail("头像上传失败");
      }
    });
  },

  saveProfile(event?: ProfileEvent) {
    if (this.data.profileSaving) return;
    if (this.data.profileAvatarUploading) {
      Toast.show("头像上传中，请稍后保存");
      return;
    }

    const submittedValue = event?.detail?.value;
    const formNickname = submittedValue && typeof submittedValue === "object" ? submittedValue.nickname : submittedValue;
    const submittedNickname = String(event?.detail?.nickname ?? formNickname ?? this.data.profileNickname ?? "").trim();
    const session = currentSession();
    const savedNickname = String(session.nickname || "").trim();
    const savedAvatarFileId = sessionAvatarFileId(session);
    const avatarFileId = String(this.data.profileAvatarFileId || "").trim();
    const avatarChanged = avatarFileId !== savedAvatarFileId;

    const profilePatch = {} as { nickname?: string; avatarFileId?: string };
    if (submittedNickname) {
      profilePatch.nickname = submittedNickname;
    }
    if (avatarChanged && avatarFileId) {
      profilePatch.avatarFileId = avatarFileId;
    }
    if (!Object.keys(profilePatch).length) {
      Toast.show("请填写昵称或选择头像");
      return;
    }

    this.setData({ profileSaving: true, profileNickname: submittedNickname || savedNickname });
    log.info("mine.profile.save", "save profile", {
      hasNickname: Boolean(profilePatch.nickname),
      hasAvatarFileId: Boolean(profilePatch.avatarFileId)
    });
    updateProfile(profilePatch)
      .then((result: { confirmed: boolean; memberMirrorSynced?: boolean; user: SessionProfile }) => {
        const app = getApp();
        const user = result.user;
        const confirmedAvatarFileId = sessionAvatarFileId(user);
        app.globalData.session = {
          ...(app.globalData.session || {}),
          ...user,
          avatarFileId: confirmedAvatarFileId,
          avatarUrl: user.avatarUrl || confirmedAvatarFileId,
          avatarDisplayUrl: user.avatarDisplayUrl || ""
        };
        this.setData({
          profileSaving: false,
          profileEditing: false,
          profileAvatarFileId: confirmedAvatarFileId,
          profileAvatarUrl: resolveDisplayAvatarUrl(user.avatarDisplayUrl) || this.data.profileAvatarUrl,
          profileDisplayName: user.nickname || "微信用户",
          profileAvatarText: firstChar(user.nickname || "微信用户"),
          profileNeedsSetup: !user.nickname || !confirmedAvatarFileId,
          profileLoaded: true
        });
        if (result.memberMirrorSynced === false) {
          log.warn("mine.profile.save.member_mirror_failed", "profile users save confirmed but member mirror failed");
        }
        invalidateMemberCache();
        Toast.success("已保存");
        log.info("mine.profile.save.ok", "profile saved", { hasNickname: Boolean(user.nickname), hasAvatarFileId: Boolean(confirmedAvatarFileId) });
        this.reload({ forceRefresh: true, profileSaveFollowup: true });
      })
      .catch((error: unknown) => {
        log.error("mine.profile.save.failed", "profile save failed", { error });
        this.setData({ profileSaving: false });
        Toast.fail(error && (error as { code?: string }).code === "PROFILE_SAVE_UNCONFIRMED" ? "保存结果未确认，请重试" : "保存失败");
      });
  },

  retryAuthBootstrap() {
    const app = getApp();
    this.setData({ loading: true, authLoadFailed: false });
    startAuthBootstrap(app)
      .then((session: SessionProfile | null) => {
        if (!session || app.globalData.authLoadState === "error") {
          this.setData({ loading: false, authLoadFailed: true });
          return;
        }
        return this.reload({ forceRefresh: true });
      })
      .catch(() => {
        this.setData({ loading: false, authLoadFailed: true });
      });
  },

  goCreateBaby() {
    wx.navigateTo({ url: "/pages/onboarding/index" });
  },

  goBabyList() {
    wx.navigateTo({ url: "/pages/babyList/index" });
  },

  goMemberPage() {
    wx.navigateTo({ url: "/pages/member/index" });
  },

  goVaccinePage() {
    wx.navigateTo({ url: "/pages/vaccine/index" });
  },

  goAboutPage() {
    wx.navigateTo({ url: "/pages/about/index" });
  },

  openPrivacyPolicy() {
    navigateToLegalDocument("privacy");
  },

  setCurrentBaby(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = event.currentTarget.dataset.id;
    if (!babySpaceId || babySpaceId === this.getBabySpaceId()) {
      return;
    }

    const app = getApp();
    app.globalData.defaultBabySpaceId = babySpaceId;
    savePreferredBabySpaceId(babySpaceId);
    log.info("mine.baby.set_current", "set current baby", { babySpaceId });
    this.reload({ forceRefresh: true });
  },

  openEditBaby(event: { currentTarget: { dataset: { id: string } } }) {
    const baby = (this.data.babySpaces as BabySpaceItem[]).find((space) => space.id === event.currentTarget.dataset.id);
    if (!baby || !baby.canManage) {
      return;
    }

    const storedGestationalAgeDays = normalizeGestationalAgeDays(baby.gestationalAgeDays);
    const effectiveGestationalAgeDays = storedGestationalAgeDays === null ? 40 * 7 : storedGestationalAgeDays;
    const gestationalAgeType = effectiveGestationalAgeDays < 37 * 7 ? "preterm" : "term";
    this.setData({
      editingBaby: baby,
      editBabyName: baby.name,
      editBirthday: baby.birthday,
      editBirthdayTimestamp: parseDateTimestamp(baby.birthday),
      editBirthdayPickerVisible: false,
      editGender: (baby.gender || "unknown") as BabyGender,
      editGenderLabel: genderLabels[baby.gender || "unknown"] || genderLabels.unknown,
      editGenderPickerVisible: false,
      editGestationalAgeOriginalDays: storedGestationalAgeDays,
      editGestationalAgeType: gestationalAgeType,
      editGestationalAgeWeeks: Math.floor(effectiveGestationalAgeDays / 7),
      editGestationalAgeExtraDays: effectiveGestationalAgeDays % 7,
      editGestationalAgeLabel: storedGestationalAgeDays === null
        ? "足月 · 胎龄待补充（当前按40周计算）"
        : formatGestationalAge(storedGestationalAgeDays),
      editGestationalAgeColumns: [{ values: gestationalAgeType === "preterm" ? pretermGestationalWeekColumns : termGestationalWeekColumns }, { values: gestationalDayColumns }],
      editGestationalAgePickerVisible: false,
      editAvatarFileId: baby.avatarFileId || "",
      editAvatarUrl: baby.avatarUrl || "",
      editAvatarTempPath: "",
      editAvatarText: baby.avatarText || babyAvatarText(baby.name),
      editAvatarUploading: false,
      editBabyVisible: true
    });
  },

  closeEditBaby() {
    this.setData({
      editingBaby: null,
      editBabyVisible: false,
      editBirthdayPickerVisible: false,
      editGenderPickerVisible: false,
      editGestationalAgePickerVisible: false,
      editAvatarUrl: "",
      editAvatarText: "宝"
    });
  },

  onBabyEditInput(event: { currentTarget: { dataset: { field: string } }; detail: { value: string } }) {
    const field = event.currentTarget.dataset.field;
    const patch = { [field]: event.detail.value } as Record<string, string>;
    if (field === "editBabyName") {
      patch.editAvatarText = babyAvatarText(event.detail.value);
    }
    this.setData(patch);
  },

  openEditBirthdayPicker() {
    this.setData({ editBirthdayPickerVisible: true });
  },

  closeEditBirthdayPicker() {
    this.setData({ editBirthdayPickerVisible: false });
  },

  onEditBirthdayConfirm(event: { detail: number }) {
    this.setData({
      editBirthday: formatDate(event.detail),
      editBirthdayTimestamp: event.detail,
      editBirthdayPickerVisible: false
    });
  },

  openEditGenderPicker() {
    this.setData({ editGenderPickerVisible: true });
  },

  closeEditGenderPicker() {
    this.setData({ editGenderPickerVisible: false });
  },

  onEditGenderConfirm(event: { detail: { index: number; value: string } }) {
    const index = event.detail.index;
    this.setData({
      editGender: genderValues[index],
      editGenderLabel: event.detail.value,
      editGenderPickerVisible: false
    });
  },

  selectEditGestationalAgeType(event: { currentTarget: { dataset: { type: "term" | "preterm" } } }) {
    const type = event.currentTarget.dataset.type;
    const isPreterm = type === "preterm";
    const weeks = isPreterm ? 36 : 40;
    this.setData({
      editGestationalAgeType: type,
      editGestationalAgeWeeks: weeks,
      editGestationalAgeExtraDays: 0,
      editGestationalAgeLabel: `${isPreterm ? "早产" : "足月"} · ${weeks}周0天`,
      editGestationalAgeColumns: [{ values: isPreterm ? pretermGestationalWeekColumns : termGestationalWeekColumns }, { values: gestationalDayColumns }]
    });
  },

  openEditGestationalAgePicker() {
    this.setData({ editGestationalAgePickerVisible: true });
    wx.nextTick(() => {
      const picker = this.selectComponent("#mine-edit-gestational-age-picker") as { setIndexes?: (indexes: number[]) => void | Promise<void> } | null;
      try {
        const result = picker?.setIndexes?.([
          this.data.editGestationalAgeType === "preterm" ? 36 - Number(this.data.editGestationalAgeWeeks) : Number(this.data.editGestationalAgeWeeks) - 37,
          Number(this.data.editGestationalAgeExtraDays)
        ]);
        void Promise.resolve(result).catch((error: unknown) => {
          log.warn("mine.gestationalAgePicker.setIndexes.failed", "gestational age picker index update failed", { error });
        });
      } catch (error) {
        log.warn("mine.gestationalAgePicker.setIndexes.failed", "gestational age picker index update failed", { error });
      }
    });
  },

  closeEditGestationalAgePicker() {
    this.setData({ editGestationalAgePickerVisible: false });
  },

  onEditGestationalAgeConfirm(event: { detail: { value: string[] } }) {
    const values = event.detail.value || [];
    const weeks = Number.parseInt(values[0], 10);
    const extraDays = Number.parseInt(values[1], 10);
    if (!Number.isInteger(weeks) || !Number.isInteger(extraDays)) {
      Toast.fail("请选择出生胎龄");
      return;
    }
    this.setData({
      editGestationalAgeWeeks: weeks,
      editGestationalAgeExtraDays: extraDays,
      editGestationalAgeLabel: `${this.data.editGestationalAgeType === "preterm" ? "早产" : "足月"} · ${weeks}周${extraDays}天`,
      editGestationalAgePickerVisible: false
    });
  },

  chooseEditAvatar() {
    if (!wx.cloud) {
      log.error("mine.babyAvatar.cloud_unavailable", "cloud unavailable for baby avatar upload");
      Toast.fail("云开发未初始化，无法上传头像");
      return;
    }

    log.info("mine.babyAvatar.choose", "choose baby avatar from mine page");
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const tempPath = result.tempFiles && result.tempFiles[0] && result.tempFiles[0].tempFilePath;
        if (!tempPath) {
          Toast.fail("没有选择头像");
          return;
        }

        this.setData({ editAvatarUploading: true, editAvatarTempPath: tempPath });
        const startedAt = Date.now();
        log.info("mine.babyAvatar.upload.start", "baby avatar upload start from mine page");
        wx.cloud.uploadFile({
          cloudPath: `baby-avatars/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
          filePath: tempPath,
          success: (uploadResult) => {
            this.setData({
              editAvatarFileId: uploadResult.fileID,
              editAvatarUrl: "",
              editAvatarUploading: false
            });
            log.info("mine.babyAvatar.upload.ok", "baby avatar upload ok from mine page", { durationMs: Date.now() - startedAt, avatarFileId: uploadResult.fileID });
            Toast.success("头像已上传");
          },
          fail: () => {
            this.setData({ editAvatarFileId: "", editAvatarUrl: "", editAvatarTempPath: "", editAvatarUploading: false });
            log.error("mine.babyAvatar.upload.failed", "baby avatar upload failed from mine page", { durationMs: Date.now() - startedAt });
            Toast.fail("头像上传失败，请重试");
          }
        });
      },
      fail: () => {
        log.warn("mine.babyAvatar.choose.failed", "choose baby avatar failed from mine page");
        Toast.fail("头像选择失败");
      }
    });
  },

  saveBabyEdit() {
    const baby = this.data.editingBaby as BabySpaceItem | null;
    if (!baby) {
      return;
    }

    const gestationalAgeDays = Number(this.data.editGestationalAgeWeeks) * 7 + Number(this.data.editGestationalAgeExtraDays);
    const originalDays = this.data.editGestationalAgeOriginalDays as number | null;
    const save = () => updateBabySpace(baby.id, {
      babyName: this.data.editBabyName as string,
      birthday: this.data.editBirthday as string,
      gender: this.data.editGender as BabyGender,
      ...(originalDays !== gestationalAgeDays ? { gestationalAgeDays } : {}),
      avatarFileId: this.data.editAvatarFileId as string
    }).then((result) => {
      if (originalDays !== gestationalAgeDays && Number(result.babySpace?.gestationalAgeDays) !== gestationalAgeDays) {
        throw Object.assign(new Error("BABY_SPACE_UPDATE_UNCONFIRMED"), { code: "BABY_SPACE_UPDATE_UNCONFIRMED" });
      }
      return result;
    });
    const request = originalDays !== gestationalAgeDays
      ? Dialog.confirm({
          title: "确认修改出生胎龄",
          message: "修改出生胎龄会重新计算全部历史成长曲线，是否继续？"
        }).then(save)
      : save();

    request
      .then(() => {
        Toast.success("宝宝资料已更新");
        this.closeEditBaby();
        log.info("mine.baby.update.ok", "baby profile updated", { babySpaceId: baby.id });
        this.reload({ forceRefresh: true });
      })
      .catch((error: unknown) => {
        if (error === "cancel") {
          return;
        }
        log.error("mine.baby.update.failed", "baby profile update failed", { babySpaceId: baby.id, error });
        Toast.fail((error as { code?: string })?.code === "BABY_SPACE_UPDATE_UNCONFIRMED" ? "保存结果未确认，请重试" : "更新失败");
      });
  },

  deleteBaby(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = event.currentTarget.dataset.id;
    const baby = (this.data.babySpaces as BabySpaceItem[]).find((space) => space.id === babySpaceId);
    if (!baby || !baby.canManage) {
      return;
    }

    this.setData({ editBabyVisible: false });
    setTimeout(() => {
      Dialog.confirm({
        title: "删除宝宝资料",
        message: "删除后该宝宝空间、成员访问和统计入口将不可用，确认删除吗？"
      })
        .then(() =>
          deleteBabySpace(babySpaceId).then(() => {
            const app = getApp();
            if (app.globalData.defaultBabySpaceId === babySpaceId) {
              app.globalData.defaultBabySpaceId = "";
              clearPreferredBabySpaceId();
            }
            Toast.success("已删除");
            log.warn("mine.baby.delete.ok", "baby deleted", { babySpaceId });
            this.reload({ forceRefresh: true });
          })
        )
        .catch((error: unknown) => {
          if (error !== "cancel") {
            log.error("mine.baby.delete.failed", "baby delete failed", { babySpaceId, error });
            Toast.fail("删除失败");
          }
        });
    }, 120);
  },

  onShareAppMessage() {
    return { title: "奇宝记｜轻松记录宝宝成长", path: "/pages/records/index" };
  },

  onShareTimeline() {
    return { title: "奇宝记｜轻松记录宝宝成长", query: "" };
  }
});
