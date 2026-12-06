const { acceptInvite, resolveInvite } = require("../../services/inviteService");
const { savePreferredBabySpaceId } = require("../../services/currentBabyPreference");
const { navigateToLegalDocument } = require("../../services/legalConsent");
const { startAuthBootstrap } = require("../../services/sessionBootstrap");
const { createLogger } = require("../../services/logger");
const Toast = require("../../services/toast");

type MemberRelation = "father" | "mother" | "grandpa" | "grandma" | "maternalGrandma" | "maternalGrandpa" | "nanny";
type ResolvedInvite = {
  valid: boolean;
  status: string;
  babySpaceId: string | null;
  memberStatus: "none" | "pending" | "active" | "removed" | "rejected";
  profileRequired?: boolean;
};

const relationValues: MemberRelation[] = ["father", "mother", "grandpa", "grandma", "maternalGrandma", "maternalGrandpa", "nanny"];
const relationColumns = ["爸爸", "妈妈", "爷爷", "奶奶", "姥姥", "姥爷", "姨姨"];
const log = createLogger("page.invite");

Page({
  data: {
    token: "",
    invite: null as ResolvedInvite | null,
    relation: "father" as MemberRelation,
    relationLabel: "爸爸",
    relationColumns,
    relationPickerVisible: false,
    legalConsentAccepted: false,
    canApply: false,
    statusText: "加载中"
  },

  async onLoad(options: { token?: string }) {
    const token = options.token || "";
    this.setData({ token });
    log.info("invite.onLoad", "invite page loaded", { hasToken: Boolean(token) });

    if (!token) {
      this.setData({ statusText: "邀请链接无效" });
      log.warn("invite.load.no_token", "invite page opened without token");
      this.refreshAuthSessionInBackground();
      return;
    }

    await this.waitForExistingAuthBootstrap();

    resolveInvite(token)
      .then((result) => {
        this.refreshAuthSessionInBackground();
        log.info("invite.resolve.ok", "invite resolved on page", {
          valid: result.invite.valid,
          status: result.invite.status,
          memberStatus: result.invite.memberStatus,
          babySpaceId: result.invite.babySpaceId
        });
        if (result.invite.memberStatus === "active" && result.invite.babySpaceId) {
          this.setData({
            invite: result.invite,
            statusText: "已加入，正在进入记录页"
          });
          this.redirectToJoinedBaby(result.invite.babySpaceId);
          return;
        }

        this.setData({
          invite: result.invite,
          canApply: this.canApplyJoin(result.invite),
          statusText: this.inviteDisplayText(result.invite)
        });
      })
      .catch((error: unknown) => {
        this.refreshAuthSessionInBackground();
        log.error("invite.resolve.failed", "invite resolve failed on page", { hasToken: Boolean(token), error });
        this.setData({ statusText: "邀请不可用" });
      });
  },

  async waitForExistingAuthBootstrap() {
    const app = getApp();
    if (app.globalData.authDeferredForInvite) {
      log.info("invite.auth.deferred", "existing auth bootstrap deferred for invite");
      return;
    }
    if (!app.globalData.authReadyDone && app.globalData.authReady) {
      log.info("invite.auth.wait", "invite waits for existing auth bootstrap");
      await app.globalData.authReady;
      log.info("invite.auth.wait_done", "existing auth bootstrap resolved for invite");
    }
  },

  refreshAuthSessionInBackground() {
    const app = getApp();
    if (!app.globalData.authDeferredForInvite || !app.globalData.authReadyDone) {
      return;
    }

    log.info("invite.auth.background", "start background auth bootstrap after invite resolve");
    startAuthBootstrap(app);
  },

  inviteStatusText(status: string): string {
    const labels: Record<string, string> = {
      expired: "邀请已过期",
      revoked: "邀请已撤销",
      usedUp: "邀请使用次数已达上限",
      invalid: "邀请不可用"
    };
    return labels[status] || "邀请不可用";
  },

  canApplyJoin(invite: ResolvedInvite): boolean {
    return Boolean(invite.valid && (invite.memberStatus === "none" || invite.memberStatus === "rejected" || invite.memberStatus === "removed"));
  },

  inviteDisplayText(invite: ResolvedInvite): string {
    if (!invite.valid) {
      return this.inviteStatusText(invite.status);
    }
    if (invite.memberStatus === "pending") {
      return "已申请，等待管理员确认";
    }
    if (invite.memberStatus === "rejected") {
      return "申请已被拒绝，可重新申请";
    }
    if (invite.memberStatus === "removed") {
      return "已被移除，可重新申请";
    }
    return "可申请加入";
  },

  redirectToJoinedBaby(babySpaceId: string) {
    const app = getApp();
    app.globalData.defaultBabySpaceId = babySpaceId;
    savePreferredBabySpaceId(babySpaceId);
    log.info("invite.redirect.joined", "redirect active invite user to records page", { babySpaceId });
    wx.switchTab({ url: "/pages/records/index" });
  },

  openRelationPicker() {
    this.setData({ relationPickerVisible: true });
  },

  closeRelationPicker() {
    this.setData({ relationPickerVisible: false });
  },

  onRelationConfirm(event: { detail: { index: number; value: string } }) {
    this.setData({
      relation: relationValues[event.detail.index],
      relationLabel: event.detail.value,
      relationPickerVisible: false
    });
  },

  toggleLegalConsent() {
    this.setData({ legalConsentAccepted: !this.data.legalConsentAccepted });
  },

  openUserAgreement() {
    navigateToLegalDocument("agreement");
  },

  openPrivacyPolicy() {
    navigateToLegalDocument("privacy");
  },

  applyJoin() {
    const token = this.data.token as string;
    if (!token) {
      return;
    }
    if (!this.data.canApply) {
      return;
    }
    if (!this.data.legalConsentAccepted) {
      Toast.show("请先阅读并同意用户协议和隐私政策");
      return;
    }
    const invite = this.data.invite as ResolvedInvite | null;
    if (invite?.profileRequired) {
      Toast.show("已先提交申请，之后可完善资料");
    }

    acceptInvite(token, this.data.relation as MemberRelation, this.data.legalConsentAccepted as boolean)
      .then(() => {
        this.setData({ statusText: "已申请，等待管理员确认", canApply: false });
        log.info("invite.apply.ok", "invite join request submitted", { relation: this.data.relation });
        Toast.success("已申请");
      })
      .catch((error: unknown) => {
        log.error("invite.apply.failed", "invite join request failed", { relation: this.data.relation, error });
        Toast.fail("申请失败");
      });
  }
});
