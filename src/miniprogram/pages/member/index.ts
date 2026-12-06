const { createInvite, revokeInvite, saveInvite, readInvite, clearInvite } = require("../../services/inviteService");
const { getCachedEntry } = require("../../services/dataCache");
const { resolveAccessibleBabySpace, handleAccessDenied, readBabySpaceCandidate } = require("../../services/currentBabySpace");
const { createLogger } = require("../../services/logger");
const Dialog = require("../../services/dialog");
const Toast = require("../../services/toast");
const {
  approveJoinRequest,
  getFamilyOverview,
  rejectJoinRequest,
  removeMember,
  updateRelation,
  updateRole
} = require("../../services/memberService");

type MemberRelation = "father" | "mother" | "grandpa" | "grandma" | "maternalGrandma" | "maternalGrandpa" | "nanny";
type Member = {
  _id: string;
  babySpaceId: string;
  userId: string;
  displayName: string;
  nickname?: string;
  avatarUrl?: string;
  relation?: string;
  role: "admin" | "member";
  status: "pending" | "active" | "removed" | "rejected";
  requestedAt?: string;
};
type DisplayMember = Member & {
  relationLabel: string;
  roleLabel: string;
  statusLabel: string;
  avatarText: string;
  isCurrentUser: boolean;
};
type DisplayRequest = DisplayMember & { requestedAtText: string };
type ReloadOptions = { forceRefresh?: boolean; recoveryAttempted?: boolean };

const log = createLogger("page.member");
const MEMBER_SWR_MS = 5 * 60 * 1000;
const SLOW_LOAD_MS = 8000;
const relationLabels: Record<string, string> = {
  father: "爸爸", mother: "妈妈", grandpa: "爷爷", grandma: "奶奶",
  maternalGrandma: "姥姥", maternalGrandpa: "姥爷", nanny: "姨姨"
};
const roleLabels: Record<string, string> = { admin: "管理员", member: "成员" };
const statusLabels: Record<string, string> = {
  active: "已加入", pending: "待批准", removed: "已移除", rejected: "已拒绝"
};
const relationOptions = [
  { value: "father", label: "爸爸" }, { value: "mother", label: "妈妈" },
  { value: "grandpa", label: "爷爷" }, { value: "grandma", label: "奶奶" },
  { value: "maternalGrandma", label: "姥姥" }, { value: "maternalGrandpa", label: "姥爷" },
  { value: "nanny", label: "姨姨" }
];
const relationColumns = relationOptions.map((option) => option.label);

function firstChar(text?: string): string {
  return String(text || "").trim().slice(0, 1) || "员";
}

function memberDisplayName(member: Member): string {
  const storedDisplayName = member.displayName && member.displayName !== member.userId ? member.displayName : "";
  return String(storedDisplayName || member.nickname || "").trim() || "微信用户";
}

function clearAvatarUrlById<T extends { _id: string; avatarUrl?: string }>(items: T[], id: string): T[] {
  return items.map((item) => (item._id === id ? { ...item, avatarUrl: "" } : item));
}

function formatDateTimeText(isoTime?: string): string {
  const date = new Date(isoTime || "");
  if (!Number.isFinite(date.getTime())) return "时间未知";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hour}:${minute}`;
}

Page({
  data: {
    babySpaceId: "",
    loading: false,
    refreshing: false,
    loaded: false,
    hasOverview: false,
    loadFailed: false,
    slowLoading: false,
    members: [] as Member[],
    displayMembers: [] as DisplayMember[],
    requests: [] as DisplayRequest[],
    selectedMember: null as DisplayMember | null,
    memberManageVisible: false,
    relationColumns,
    relationPickerVisible: false,
    canManageCurrentBaby: false,
    inviteToken: "",
    inviteId: "",
    invitePath: ""
  },

  reloadSeq: 0,

  onShow() {
    const currentBabySpaceId = readBabySpaceCandidate(getApp()).babySpaceId;
    if (this.data.babySpaceId && this.data.babySpaceId !== currentBabySpaceId) {
      this.setData({
        babySpaceId: "",
        loaded: false,
        hasOverview: false,
        members: [],
        displayMembers: [],
        requests: [],
        canManageCurrentBaby: false,
        inviteToken: "",
        inviteId: "",
        invitePath: "",
        selectedMember: null,
        memberManageVisible: false,
        relationPickerVisible: false
      });
    }
    this.reload();
  },

  onUnload() {
    this.reloadSeq += 1;
    clearTimeout(this.slowLoadTimer);
  },

  getBabySpaceId(): string | null {
    return (this.data.babySpaceId as string) || null;
  },

  async reload(options: ReloadOptions = {}) {
    const app = getApp();
    const reloadSeq = ++this.reloadSeq;
    const startedAt = Date.now();
    let authWaitMs = 0;
    clearTimeout(this.slowLoadTimer);
    const candidate = readBabySpaceCandidate(app).babySpaceId;
    const entry = candidate ? getCachedEntry(`member:${candidate}:overview`) : null;
    const staleAgeMs = entry?.hasValue ? Date.now() - entry.expiresAt : Number.POSITIVE_INFINITY;
    const sameBaby = Boolean(candidate && this.data.babySpaceId === candidate && this.data.hasOverview && staleAgeMs <= MEMBER_SWR_MS);
    this.setData({
      babySpaceId: candidate,
      members: sameBaby ? this.data.members : [],
      displayMembers: sameBaby ? this.data.displayMembers : [],
      requests: sameBaby ? this.data.requests : [],
      canManageCurrentBaby: sameBaby ? this.data.canManageCurrentBaby : false,
      inviteToken: sameBaby ? this.data.inviteToken : "",
      inviteId: sameBaby ? this.data.inviteId : "",
      invitePath: sameBaby ? this.data.invitePath : "",
      selectedMember: null,
      memberManageVisible: false,
      relationPickerVisible: false,
      loaded: sameBaby,
      hasOverview: sameBaby,
      loading: !sameBaby,
      refreshing: sameBaby,
      loadFailed: false,
      slowLoading: false
    });
    if (!sameBaby) {
      this.slowLoadTimer = setTimeout(() => {
        if (reloadSeq === this.reloadSeq && this.data.loading) this.setData({ slowLoading: true });
      }, SLOW_LOAD_MS);
    }
    let babySpaceId = candidate;
    try {
      if (!app.globalData.authReadyDone && app.globalData.authReady) {
        const authWaitStartedAt = Date.now();
        await app.globalData.authReady;
        authWaitMs = Date.now() - authWaitStartedAt;
      }
      if (reloadSeq !== this.reloadSeq) return;
      let usingStale = false;
      let revalidated = false;
      const loadOverview = (babySpaceId: string) => {
        const entry = getCachedEntry(`member:${babySpaceId}:overview`);
        const staleAgeMs = entry?.hasValue ? Date.now() - entry.expiresAt : Number.POSITIVE_INFINITY;
        usingStale = !options.forceRefresh && staleAgeMs >= 0 && staleAgeMs <= MEMBER_SWR_MS;
        return getFamilyOverview(babySpaceId, {
          forceRefresh: Boolean(options.forceRefresh),
          staleWhileRevalidateMs: options.forceRefresh ? 0 : MEMBER_SWR_MS,
          onRevalidated: (value: { members: Member[]; joinRequests: Member[] }) => {
            if (reloadSeq === this.reloadSeq && this.getBabySpaceId() === babySpaceId && readBabySpaceCandidate(app).babySpaceId === babySpaceId) {
              revalidated = true;
              this.applyOverview(babySpaceId, value);
            }
          },
          onRevalidateError: (error: unknown) => {
            if (reloadSeq !== this.reloadSeq || this.getBabySpaceId() !== babySpaceId || readBabySpaceCandidate(app).babySpaceId !== babySpaceId) return;
            if (handleAccessDenied(app, error)) {
              clearInvite(babySpaceId);
              this.clearOverview();
              if (!options.recoveryAttempted) void this.reload({ forceRefresh: true, recoveryAttempted: true });
            } else {
              this.setData({ refreshing: false, loadFailed: true });
              log.warn("member.reload.revalidate_failed", "overview background refresh failed", { babySpaceId, error });
            }
          }
        });
      };
      if (!babySpaceId) {
        const access = await resolveAccessibleBabySpace(app, { forceRefresh: Boolean(options.forceRefresh) });
        if (reloadSeq !== this.reloadSeq) return;
        babySpaceId = access.babySpaceId;
        if (babySpaceId) app.globalData.defaultBabySpaceId = babySpaceId;
        this.setData({ babySpaceId });
        if (!babySpaceId) {
          clearTimeout(this.slowLoadTimer);
          this.setData({ loading: false, refreshing: false, loaded: true, slowLoading: false });
          return;
        }
      }
      const overviewWaitStartedAt = Date.now();
      const overview = await loadOverview(babySpaceId);
      const overviewWaitMs = Date.now() - overviewWaitStartedAt;
      if (reloadSeq !== this.reloadSeq || revalidated || this.getBabySpaceId() !== babySpaceId || readBabySpaceCandidate(app).babySpaceId !== babySpaceId) return;
      this.applyOverview(babySpaceId, overview, usingStale);
      log.info("member.reload.ok", "member page loaded", {
        babySpaceId,
        memberCount: overview.members.length,
        requestCount: overview.joinRequests.length,
        authWaitMs,
        overviewWaitMs,
        durationMs: Date.now() - startedAt
      });
    } catch (error) {
      if (reloadSeq !== this.reloadSeq) return;
      if (handleAccessDenied(app, error)) {
        clearInvite(babySpaceId);
        this.clearOverview();
        if (!options.recoveryAttempted) void this.reload({ forceRefresh: true, recoveryAttempted: true });
        else this.setData({ loaded: true, loadFailed: true });
        return;
      }
      log.error("member.reload.failed", "member page load failed", { durationMs: Date.now() - startedAt, error });
      clearTimeout(this.slowLoadTimer);
      this.setData({ loading: false, refreshing: false, loaded: true, loadFailed: true, slowLoading: false });
      Toast.fail("成员信息加载失败");
    }
  },

  applyOverview(babySpaceId: string, overview: { members: Member[]; joinRequests: Member[] }, refreshing = false) {
    clearTimeout(this.slowLoadTimer);
    getApp().globalData.defaultBabySpaceId = babySpaceId;
    const currentUserId = ((getApp().globalData.session as { userId?: string } | undefined)?.userId) || "";
    const currentMember = overview.members.find((member) => member.userId === currentUserId && member.status === "active");
    const storedInvite = readInvite(babySpaceId);
    this.setData({
      babySpaceId,
      members: overview.members,
      displayMembers: this.formatMembers(overview.members),
      requests: this.formatRequests(overview.joinRequests),
      canManageCurrentBaby: currentMember?.role === "admin",
      inviteToken: storedInvite ? storedInvite.token : "",
      inviteId: storedInvite ? storedInvite.id : "",
      invitePath: storedInvite ? `/pages/invite/index?token=${storedInvite.token}` : "",
      loading: false,
      refreshing,
      loaded: true,
      hasOverview: true,
      loadFailed: false,
      slowLoading: false
    });
  },

  clearOverview() {
    clearTimeout(this.slowLoadTimer);
    this.setData({
      babySpaceId: "", members: [], displayMembers: [], requests: [], canManageCurrentBaby: false,
      inviteToken: "", inviteId: "", invitePath: "", selectedMember: null,
      memberManageVisible: false, relationPickerVisible: false,
      loading: false, refreshing: false, loaded: false, hasOverview: false, slowLoading: false
    });
  },

  retryReload() {
    if ((this.data.loading && !this.data.slowLoading) || this.data.refreshing) return;
    return this.reload({ forceRefresh: true });
  },

  reloadAfterMemberChange() {
    const babySpaceId = this.getBabySpaceId();
    this.reloadSeq += 1;
    this.clearOverview();
    this.setData({ babySpaceId });
    return this.reload({ forceRefresh: true });
  },

  formatMembers(members: Member[]): DisplayMember[] {
    const app = getApp();
    const currentUserId = (app.globalData.session as { userId?: string } | undefined)?.userId || "";
    return members.map((member) => {
      const displayName = memberDisplayName(member);
      return {
        ...member,
        displayName,
        relationLabel: relationLabels[member.relation || ""] || "未填写身份",
        roleLabel: roleLabels[member.role] || member.role,
        statusLabel: statusLabels[member.status] || member.status,
        avatarText: firstChar(displayName),
        isCurrentUser: Boolean(currentUserId && member.userId === currentUserId)
      };
    });
  },

  formatRequests(members: Member[]): DisplayRequest[] {
    return this.formatMembers(members).map((member) => ({
      ...member,
      requestedAtText: formatDateTimeText(member.requestedAt)
    }));
  },

  onMemberAvatarError(event: { currentTarget: { dataset: { id?: string; kind?: string } } }) {
    const id = event.currentTarget.dataset.id || "";
    const kind = event.currentTarget.dataset.kind || "";
    if (!id) return;
    if (kind === "request") {
      this.setData({ requests: clearAvatarUrlById(this.data.requests as DisplayRequest[], id) });
      return;
    }
    this.setData({ displayMembers: clearAvatarUrlById(this.data.displayMembers as DisplayMember[], id) });
  },

  openMemberManage(event: { currentTarget: { dataset: { id: string } } }) {
    if (!this.data.canManageCurrentBaby) {
      return;
    }

    const memberId = event.currentTarget.dataset.id;
    const selectedMember = (this.data.displayMembers as DisplayMember[]).find((member) => member._id === memberId) || null;
    this.setData({
      selectedMember,
      memberManageVisible: Boolean(selectedMember)
    });
  },

  closeMemberManage() {
    this.setData({ selectedMember: null, memberManageVisible: false, relationPickerVisible: false });
  },

  openRelationPicker() {
    this.setData({ relationPickerVisible: true });
  },

  closeRelationPicker() {
    this.setData({ relationPickerVisible: false });
  },

  onRelationConfirm(event: { detail: { index: number } }) {
    const selectedMember = this.data.selectedMember as DisplayMember | null;
    if (!selectedMember) {
      this.setData({ relationPickerVisible: false });
      return;
    }

    this.changeMemberRelation({
      currentTarget: {
        dataset: {
          id: selectedMember._id,
          relation: relationOptions[event.detail.index].value as MemberRelation
        }
      }
    });
    this.setData({ relationPickerVisible: false });
  },

  createInvite() {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }

    log.info("member.invite.create", "create invite from member page", { babySpaceId });
    createInvite(babySpaceId)
      .then((result) => {
        const token = result.invite.token;
        saveInvite(babySpaceId, { token, id: result.invite.id, expiresAt: result.invite.expiresAt });
        if (this.getBabySpaceId() !== babySpaceId) return;
        this.setData({
          inviteId: result.invite.id,
          inviteToken: token,
          invitePath: `/pages/invite/index?token=${token}`
        });
        Toast.success("已创建邀请");
        log.info("member.invite.create.ok", "invite created from member page", { babySpaceId, inviteId: result.invite.id });
      })
      .catch((error: unknown) => {
        log.error("member.invite.create.failed", "invite create failed", { babySpaceId, error });
        Toast.fail("创建邀请失败");
      });
  },

  revokeCurrentInvite() {
    if (!this.data.inviteId && !this.data.inviteToken) {
      return;
    }
    const inviteId = this.data.inviteId as string;
    const inviteToken = this.data.inviteToken as string;
    const babySpaceId = this.getBabySpaceId() || "";

    Dialog.confirm({
      title: "撤销邀请",
      message: "撤销后该邀请链接将不可申请加入，确认撤销吗？"
    })
      .then(() =>
        revokeInvite(inviteId, inviteToken).then(() => {
          clearInvite(babySpaceId);
          if (this.getBabySpaceId() !== babySpaceId) return;
          this.setData({ inviteId: "", inviteToken: "", invitePath: "" });
          Toast.success("已撤销邀请");
          log.warn("member.invite.revoke.ok", "invite revoked from member page", { inviteId, hasToken: Boolean(inviteToken) });
        })
      )
      .catch((error: unknown) => {
        if (error !== "cancel") {
          log.error("member.invite.revoke.failed", "invite revoke failed", { inviteId, hasToken: Boolean(inviteToken), error });
          Toast.fail("撤销失败");
        }
      });
  },

  onShareAppMessage() {
    const invitePath = this.data.invitePath as string;
    if (!invitePath) {
      return {
        title: "奇宝记｜轻松记录宝宝成长",
        path: "/pages/records/index"
      };
    }
    return {
      title: "邀请你加入宝宝家庭",
      path: invitePath
    };
  },

  onShareTimeline() {
    return {
      title: "奇宝记｜轻松记录宝宝成长",
      query: ""
    };
  },

  approve(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }

    approveJoinRequest(babySpaceId, event.currentTarget.dataset.id)
      .then(() => {
        Toast.success("已批准");
        log.info("member.approve.ok", "join request approved from member page", { babySpaceId, memberId: event.currentTarget.dataset.id });
        this.reloadAfterMemberChange();
      })
      .catch((error: unknown) => {
        log.error("member.approve.failed", "join request approve failed", { babySpaceId, memberId: event.currentTarget.dataset.id, error });
        Toast.fail("批准失败");
      });
  },

  reject(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }

    Dialog.confirm({
      title: "拒绝申请",
      message: "确认拒绝这位成员加入家庭吗？"
    })
      .then(() =>
        rejectJoinRequest(babySpaceId, event.currentTarget.dataset.id).then(() => {
          Toast.success("已拒绝");
          log.info("member.reject.ok", "join request rejected from member page", { babySpaceId, memberId: event.currentTarget.dataset.id });
          this.reloadAfterMemberChange();
        })
      )
      .catch((error: unknown) => {
        if (error !== "cancel") {
          log.error("member.reject.failed", "join request reject failed", { babySpaceId, memberId: event.currentTarget.dataset.id, error });
          Toast.fail("拒绝失败");
        }
      });
  },

  makeAdmin(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }
    const selectedMember = this.data.selectedMember as DisplayMember | null;
    if (selectedMember?.role === "admin") {
      return;
    }

    Dialog.confirm({
      title: "设置管理员",
      message: "管理员可以管理成员和邀请，确认设置吗？"
    })
      .then(() =>
        updateRole(babySpaceId, event.currentTarget.dataset.id, "admin").then(() => {
          Toast.success("已设置");
          log.info("member.role_admin.ok", "member set as admin", { babySpaceId, memberId: event.currentTarget.dataset.id });
          this.reloadAfterMemberChange();
        })
      )
      .catch((error: unknown) => {
        if (error !== "cancel") {
          log.error("member.role_admin.failed", "set member admin failed", { babySpaceId, memberId: event.currentTarget.dataset.id, error });
          Toast.fail("设置失败");
        }
      });
  },

  makeMember(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }
    const selectedMember = this.data.selectedMember as DisplayMember | null;
    if (selectedMember?.role === "member") {
      return;
    }

    Dialog.confirm({
      title: "取消管理员",
      message: "确认将该成员设为普通成员吗？"
    })
      .then(() =>
        updateRole(babySpaceId, event.currentTarget.dataset.id, "member").then(() => {
          Toast.success("已更新");
          log.info("member.role_member.ok", "member set as member", { babySpaceId, memberId: event.currentTarget.dataset.id });
          this.reloadAfterMemberChange();
        })
      )
      .catch((error: unknown) => {
        if (error !== "cancel") {
          log.error("member.role_member.failed", "set member role failed", { babySpaceId, memberId: event.currentTarget.dataset.id, error });
          Toast.fail("更新失败");
        }
      });
  },

  changeMemberRelation(event: { currentTarget: { dataset: { id: string; relation: MemberRelation } } }) {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }

    updateRelation(babySpaceId, event.currentTarget.dataset.id, event.currentTarget.dataset.relation)
      .then(() => {
        Toast.success("身份已更新");
        log.info("member.relation.ok", "member relation updated", { babySpaceId, memberId: event.currentTarget.dataset.id, relation: event.currentTarget.dataset.relation });
        this.reloadAfterMemberChange();
      })
      .catch((error: unknown) => {
        log.error("member.relation.failed", "member relation update failed", { babySpaceId, memberId: event.currentTarget.dataset.id, relation: event.currentTarget.dataset.relation, error });
        Toast.fail("身份更新失败");
      });
  },

  remove(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) {
      return;
    }

    Dialog.confirm({
      title: "移除成员",
      message: "移除后该成员将不能访问宝宝数据，确认移除吗？"
    })
      .then(() =>
        removeMember(babySpaceId, event.currentTarget.dataset.id).then(() => {
          Toast.success("已移除");
          log.warn("member.remove.ok", "member removed from member page", { babySpaceId, memberId: event.currentTarget.dataset.id });
          this.reloadAfterMemberChange();
        })
      )
      .catch((error: unknown) => {
        if (error !== "cancel") {
          log.error("member.remove.failed", "member remove failed", { babySpaceId, memberId: event.currentTarget.dataset.id, error });
          Toast.fail("移除失败");
        }
      });
  }
});
