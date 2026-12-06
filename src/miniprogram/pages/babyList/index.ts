const { deleteBabySpace, listBabySpaces, updateBabySpace } = require("../../services/babySpaceService");
const { getCachedEntry } = require("../../services/dataCache");
const { clearPreferredBabySpaceId, readPreferredBabySpaceId, savePreferredBabySpaceId } = require("../../services/currentBabyPreference");
const { createLogger } = require("../../services/logger");
const Dialog = require("../../services/dialog");
const Toast = require("../../services/toast");

type BabyGender = "unknown" | "female" | "male";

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
  monthAgeText: string;
};

const genderValues = ["unknown", "female", "male"] as const;
const genderColumns = ["暂不填写", "女宝", "男宝"];
const termGestationalWeekColumns = Array.from({ length: 6 }, (_, index) => `${37 + index}周`);
const pretermGestationalWeekColumns = Array.from({ length: 9 }, (_, index) => `${36 - index}周`);
const gestationalDayColumns = Array.from({ length: 7 }, (_, index) => `${index}天`);
const log = createLogger("page.babyList");
const genderLabels: Record<string, string> = {
  unknown: "暂不填写",
  female: "女宝",
  male: "男宝"
};
const BABY_LIST_SWR_MS = 5 * 60 * 1000;
const SLOW_LOAD_MS = 8000;

function firstNameChar(name?: string): string {
  return Array.from(String(name || "").trim())[0] || "宝";
}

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

Page({
  data: {
    babySpaces: [] as BabySpaceItem[],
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
    editAvatarUrl: "",
    editAvatarTempPath: "",
    editAvatarText: "宝",
    editAvatarUploading: false,
    loading: false,
    refreshing: false,
    loaded: false,
    loadFailed: false,
    slowLoading: false
  },

  onShow() {
    log.info("babyList.onShow", "baby list page shown", {
      currentBabySpaceId: this.getBabySpaceId(),
      babyCount: (this.data.babySpaces as BabySpaceItem[]).length
    });
    this.reload();
  },

  getBabySpaceId(): string | null {
    const app = getApp();
    return (app.globalData.defaultBabySpaceId as string | undefined) || null;
  },

  onUnload() {
    this.reloadSeq = (this.reloadSeq || 0) + 1;
    clearTimeout(this.slowLoadTimer);
  },

  reload(options: { forceRefresh?: boolean } = {}) {
    const reloadSeq = this.reloadSeq = (this.reloadSeq || 0) + 1;
    const startedAt = Date.now();
    clearTimeout(this.slowLoadTimer);
    const entry = getCachedEntry("babySpace:list");
    const staleAgeMs = entry?.hasValue ? Date.now() - entry.expiresAt : Number.POSITIVE_INFINITY;
    const hasList = (this.data.babySpaces as BabySpaceItem[]).length > 0 && staleAgeMs <= BABY_LIST_SWR_MS;
    log.info("babyList.reload.start", "baby list reload start", { currentBabySpaceId: this.getBabySpaceId() });
    this.setData({
      babySpaces: hasList ? this.data.babySpaces : [],
      loaded: hasList ? this.data.loaded : false,
      loading: !hasList, refreshing: hasList, loadFailed: false, slowLoading: false
    });
    if (!hasList) {
      this.slowLoadTimer = setTimeout(() => {
        if (reloadSeq === this.reloadSeq && this.data.loading) this.setData({ slowLoading: true });
      }, SLOW_LOAD_MS);
    }
    const usingStale = !options.forceRefresh && staleAgeMs >= 0 && staleAgeMs <= BABY_LIST_SWR_MS;
    let revalidated = false;
    return listBabySpaces({
      forceRefresh: Boolean(options.forceRefresh),
      staleWhileRevalidateMs: options.forceRefresh ? 0 : BABY_LIST_SWR_MS,
      onRevalidated: (result: { babySpaces: BabySpaceItem[] }) => {
        if (reloadSeq === this.reloadSeq) {
          revalidated = true;
          this.applyBabySpaces(result.babySpaces);
        }
      },
      onRevalidateError: (error: unknown) => {
        if (reloadSeq !== this.reloadSeq) return;
        this.setData({ refreshing: false, loadFailed: true });
        log.warn("babyList.reload.revalidate_failed", "baby list background refresh failed", { error });
      }
    })
      .then((result) => {
        if (reloadSeq !== this.reloadSeq || revalidated) return;
        this.applyBabySpaces(result.babySpaces, usingStale);
        log.info("babyList.reload.ok", "baby list reload ok", {
          durationMs: Date.now() - startedAt,
          count: result.babySpaces.length,
          currentBabySpaceId: this.getBabySpaceId()
        });
      })
      .catch((error: unknown) => {
        if (reloadSeq !== this.reloadSeq) return;
        clearTimeout(this.slowLoadTimer);
        this.setData({ loading: false, refreshing: false, loaded: true, loadFailed: true, slowLoading: false });
        log.error("babyList.reload.failed", "baby list reload failed", { durationMs: Date.now() - startedAt, error });
        Toast.fail("加载失败");
      });
  },

  applyBabySpaces(babySpaces: BabySpaceItem[], refreshing = false) {
    clearTimeout(this.slowLoadTimer);
    const app = getApp();
    const preferredBabySpaceId = readPreferredBabySpaceId() || (app.globalData.defaultBabySpaceId as string | undefined) || "";
    const firstBabySpaceId = babySpaces[0]?.id || "";
    const currentBabySpaceId = babySpaces.some((space: BabySpaceItem) => space.id === preferredBabySpaceId)
      ? preferredBabySpaceId
      : firstBabySpaceId;
    if (currentBabySpaceId) {
      app.globalData.defaultBabySpaceId = currentBabySpaceId;
      savePreferredBabySpaceId(currentBabySpaceId);
    } else {
      app.globalData.defaultBabySpaceId = "";
      clearPreferredBabySpaceId();
    }

    this.setData({
      babySpaces: babySpaces.map((space: BabySpaceItem) => ({
        id: space.id,
        name: space.name,
        birthday: space.birthday,
        gender: space.gender || "unknown",
        gestationalAgeDays: normalizeGestationalAgeDays(space.gestationalAgeDays),
        gestationalAgeText: formatGestationalAge(space.gestationalAgeDays),
        avatarFileId: space.avatarFileId || "",
        avatarUrl: space.avatarUrl || "",
        avatarText: firstNameChar(space.name),
        memberRole: space.memberRole,
        canManage: space.memberRole === "admin",
        active: space.id === currentBabySpaceId,
        monthAgeText: formatMonthDayAge(space.birthday)
      })),
      loading: false,
      refreshing,
      loaded: true,
      loadFailed: false,
      slowLoading: false
    });
  },

  retryReload() {
    if ((this.data.loading && !this.data.slowLoading) || this.data.refreshing) return;
    return this.reload({ forceRefresh: true });
  },

  goCreateBaby() {
    wx.navigateTo({ url: "/pages/onboarding/index" });
  },

  setCurrentBaby(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = event.currentTarget.dataset.id;
    if (!babySpaceId || babySpaceId === this.getBabySpaceId()) {
      return;
    }

    const app = getApp();
    app.globalData.defaultBabySpaceId = babySpaceId;
    savePreferredBabySpaceId(babySpaceId);
    log.info("babyList.setCurrent", "current baby changed from baby list", { babySpaceId });
    Toast.success("已设为当前");
    this.reloadSeq = (this.reloadSeq || 0) + 1;
    this.setData({ babySpaces: (this.data.babySpaces as BabySpaceItem[]).map((space) => ({ ...space, active: space.id === babySpaceId })) });
    this.reload();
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
      editAvatarText: firstNameChar(baby.name),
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
      editGestationalAgePickerVisible: false
    });
  },

  onBabyEditInput(event: { currentTarget: { dataset: { field: string } }; detail: { value: string } }) {
    const field = event.currentTarget.dataset.field;
    const patch = { [field]: event.detail.value } as Record<string, string>;
    if (field === "editBabyName") {
      patch.editAvatarText = firstNameChar(event.detail.value);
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
      const picker = this.selectComponent("#edit-gestational-age-picker") as { setIndexes?: (indexes: number[]) => void | Promise<void> } | null;
      try {
        const result = picker?.setIndexes?.([
          this.data.editGestationalAgeType === "preterm" ? 36 - Number(this.data.editGestationalAgeWeeks) : Number(this.data.editGestationalAgeWeeks) - 37,
          Number(this.data.editGestationalAgeExtraDays)
        ]);
        void Promise.resolve(result).catch((error: unknown) => {
          log.warn("babyList.gestationalAgePicker.setIndexes.failed", "gestational age picker index update failed", { error });
        });
      } catch (error) {
        log.warn("babyList.gestationalAgePicker.setIndexes.failed", "gestational age picker index update failed", { error });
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
      log.error("babyList.avatar.cloud_unavailable", "cloud unavailable for baby avatar upload");
      Toast.fail("云开发未初始化，无法上传头像");
      return;
    }

    log.info("babyList.avatar.choose", "choose baby avatar from baby list");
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
        log.info("babyList.avatar.upload.start", "baby avatar upload start from baby list");
        wx.cloud.uploadFile({
          cloudPath: `baby-avatars/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
          filePath: tempPath,
          success: (uploadResult) => {
            this.setData({
              editAvatarFileId: uploadResult.fileID,
              editAvatarUrl: "",
              editAvatarUploading: false
            });
            log.info("babyList.avatar.upload.ok", "baby avatar upload ok from baby list", { durationMs: Date.now() - startedAt, avatarFileId: uploadResult.fileID });
            Toast.success("头像已上传");
          },
          fail: () => {
            this.setData({ editAvatarFileId: "", editAvatarUrl: "", editAvatarTempPath: "", editAvatarUploading: false });
            log.error("babyList.avatar.upload.failed", "baby avatar upload failed from baby list", { durationMs: Date.now() - startedAt });
            Toast.fail("头像上传失败，请重试");
          }
        });
      },
      fail: () => {
        log.warn("babyList.avatar.choose.failed", "choose baby avatar failed from baby list");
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
        this.reloadSeq = (this.reloadSeq || 0) + 1;
        this.setData({ babySpaces: [], loaded: false });
        this.closeEditBaby();
        log.info("babyList.update.ok", "baby updated from baby list", { babySpaceId: baby.id });
        this.reload({ forceRefresh: true });
      })
      .catch((error: unknown) => {
        if (error === "cancel") {
          return;
        }
        log.error("babyList.update.failed", "baby update failed from baby list", { babySpaceId: baby.id, error });
        Toast.fail((error as { code?: string })?.code === "BABY_SPACE_UPDATE_UNCONFIRMED" ? "保存结果未确认，请重试" : "更新失败");
      });
  },

  deleteBaby() {
    const baby = this.data.editingBaby as BabySpaceItem | null;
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
          deleteBabySpace(baby.id).then(() => {
            const app = getApp();
            if (app.globalData.defaultBabySpaceId === baby.id) {
              app.globalData.defaultBabySpaceId = "";
              clearPreferredBabySpaceId();
            }
            Toast.success("已删除");
            this.reloadSeq = (this.reloadSeq || 0) + 1;
            this.setData({ babySpaces: [], loaded: false });
            this.closeEditBaby();
            log.warn("babyList.delete.ok", "baby deleted from baby list", { babySpaceId: baby.id });
            this.reload({ forceRefresh: true });
          })
        )
        .catch((error: unknown) => {
          if (error !== "cancel") {
            log.error("babyList.delete.failed", "baby delete failed from baby list", { babySpaceId: baby.id, error });
            Toast.fail("删除失败");
          }
        });
    }, 120);
  }
});
