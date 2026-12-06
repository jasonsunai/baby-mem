const { createBabySpace } = require("../../services/babySpaceService");
const { savePreferredBabySpaceId } = require("../../services/currentBabyPreference");
const { navigateToLegalDocument } = require("../../services/legalConsent");
const { createLogger } = require("../../services/logger");
const Toast = require("../../services/toast");

type CreatorRelation = "father" | "mother" | "grandpa" | "grandma" | "maternalGrandma" | "maternalGrandpa" | "nanny";

const genderValues = ["unknown", "female", "male"] as const;
const genderColumns = ["暂不填写", "女宝", "男宝"];
const relationValues: CreatorRelation[] = ["father", "mother", "grandpa", "grandma", "maternalGrandma", "maternalGrandpa", "nanny"];
const relationColumns = ["爸爸", "妈妈", "爷爷", "奶奶", "姥姥", "姥爷", "姨姨"];
const termGestationalWeekColumns = Array.from({ length: 6 }, (_, index) => `${37 + index}周`);
const pretermGestationalWeekColumns = Array.from({ length: 9 }, (_, index) => `${36 - index}周`);
const gestationalDayColumns = Array.from({ length: 7 }, (_, index) => `${index}天`);
const log = createLogger("page.onboarding");

function firstNameChar(name?: string): string {
  return Array.from(String(name || "").trim())[0] || "宝";
}

Page({
  data: {
    babyName: "",
    avatarText: "宝",
    birthday: "",
    birthdayTimestamp: Date.now(),
    maxBirthdayDate: Date.now(),
    birthdayPickerVisible: false,
    gender: "unknown",
    genderLabel: "暂不填写",
    genderColumns,
    genderPickerVisible: false,
    gestationalAgeType: "term" as "term" | "preterm",
    gestationalAgeWeeks: 40,
    gestationalAgeExtraDays: 0,
    gestationalAgeLabel: "足月 · 40周0天",
    gestationalAgeColumns: [{ values: termGestationalWeekColumns }, { values: gestationalDayColumns }],
    gestationalAgePickerVisible: false,
    creatorRelation: "father" as CreatorRelation,
    creatorRelationLabel: "爸爸",
    relationColumns,
    relationPickerVisible: false,
    avatarFileId: "",
    avatarTempPath: "",
    avatarUploading: false,
    legalConsentAccepted: false,
    submitting: false
  },

  onInput(event: { currentTarget: { dataset: { field: string } }; detail: { value: string } }) {
    const field = event.currentTarget.dataset.field;
    const patch = { [field]: event.detail.value } as Record<string, string>;
    if (field === "babyName") {
      patch.avatarText = firstNameChar(event.detail.value);
    }
    this.setData(patch);
  },

  onGenderChange(event: { detail: { value: string } }) {
    this.setData({
      gender: event.detail.value
    });
  },

  onBirthdayChange(event: { detail: { value: string } }) {
    this.setData({
      birthday: event.detail.value
    });
  },

  onCreatorRelationChange(event: { detail: { value: CreatorRelation } }) {
    this.setData({
      creatorRelation: event.detail.value
    });
  },

  openBirthdayPicker() {
    this.setData({ birthdayPickerVisible: true });
  },

  closeBirthdayPicker() {
    this.setData({ birthdayPickerVisible: false });
  },

  formatDate(timestamp: number): string {
    const date = new Date(timestamp);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  },

  onBirthdayConfirm(event: { detail: number }) {
    this.setData({
      birthday: this.formatDate(event.detail),
      birthdayTimestamp: event.detail,
      birthdayPickerVisible: false
    });
  },

  openGenderPicker() {
    this.setData({ genderPickerVisible: true });
  },

  closeGenderPicker() {
    this.setData({ genderPickerVisible: false });
  },

  onGenderConfirm(event: { detail: { index: number; value: string } }) {
    const index = event.detail.index;
    this.setData({
      gender: genderValues[index],
      genderLabel: event.detail.value,
      genderPickerVisible: false
    });
  },

  selectGestationalAgeType(event: { currentTarget: { dataset: { type: "term" | "preterm" } } }) {
    const type = event.currentTarget.dataset.type;
    const isPreterm = type === "preterm";
    const weeks = isPreterm ? 36 : 40;
    this.setData({
      gestationalAgeType: type,
      gestationalAgeWeeks: weeks,
      gestationalAgeExtraDays: 0,
      gestationalAgeLabel: `${isPreterm ? "早产" : "足月"} · ${weeks}周0天`,
      gestationalAgeColumns: [{ values: isPreterm ? pretermGestationalWeekColumns : termGestationalWeekColumns }, { values: gestationalDayColumns }]
    });
  },

  openGestationalAgePicker() {
    this.setData({ gestationalAgePickerVisible: true });
    wx.nextTick(() => {
      const picker = this.selectComponent("#gestational-age-picker") as { setIndexes?: (indexes: number[]) => void | Promise<void> } | null;
      try {
        const result = picker?.setIndexes?.([
          this.data.gestationalAgeType === "preterm" ? 36 - Number(this.data.gestationalAgeWeeks) : Number(this.data.gestationalAgeWeeks) - 37,
          Number(this.data.gestationalAgeExtraDays)
        ]);
        void Promise.resolve(result).catch((error: unknown) => {
          log.warn("onboarding.gestationalAgePicker.setIndexes.failed", "gestational age picker index update failed", { error });
        });
      } catch (error) {
        log.warn("onboarding.gestationalAgePicker.setIndexes.failed", "gestational age picker index update failed", { error });
      }
    });
  },

  closeGestationalAgePicker() {
    this.setData({ gestationalAgePickerVisible: false });
  },

  onGestationalAgeConfirm(event: { detail: { value: string[] } }) {
    const values = event.detail.value || [];
    const weeks = Number.parseInt(values[0], 10);
    const extraDays = Number.parseInt(values[1], 10);
    if (!Number.isInteger(weeks) || !Number.isInteger(extraDays)) {
      Toast.fail("请选择出生胎龄");
      return;
    }
    this.setData({
      gestationalAgeWeeks: weeks,
      gestationalAgeExtraDays: extraDays,
      gestationalAgeLabel: `${this.data.gestationalAgeType === "preterm" ? "早产" : "足月"} · ${weeks}周${extraDays}天`,
      gestationalAgePickerVisible: false
    });
  },

  openRelationPicker() {
    this.setData({ relationPickerVisible: true });
  },

  closeRelationPicker() {
    this.setData({ relationPickerVisible: false });
  },

  onRelationConfirm(event: { detail: { index: number; value: string } }) {
    const index = event.detail.index;
    this.setData({
      creatorRelation: relationValues[index],
      creatorRelationLabel: event.detail.value,
      relationPickerVisible: false
    });
  },

  chooseAvatar() {
    if (!wx.cloud) {
      log.error("onboarding.avatar.cloud_unavailable", "cloud unavailable for baby avatar upload");
      Toast.fail("云开发未初始化，无法上传头像");
      return;
    }

    log.info("onboarding.avatar.choose", "choose baby avatar");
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

        this.setData({ avatarUploading: true, avatarTempPath: tempPath });
        const startedAt = Date.now();
        log.info("onboarding.avatar.upload.start", "baby avatar upload start");
        wx.cloud.uploadFile({
          cloudPath: `baby-avatars/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
          filePath: tempPath,
          success: (uploadResult) => {
            this.setData({
              avatarFileId: uploadResult.fileID,
              avatarUploading: false
            });
            log.info("onboarding.avatar.upload.ok", "baby avatar upload ok", { durationMs: Date.now() - startedAt, avatarFileId: uploadResult.fileID });
            Toast.success("头像已上传");
          },
          fail: () => {
            this.setData({ avatarFileId: "", avatarTempPath: "", avatarUploading: false });
            log.error("onboarding.avatar.upload.failed", "baby avatar upload failed", { durationMs: Date.now() - startedAt });
            Toast.fail("头像上传失败，请重试");
          }
        });
      },
      fail: () => {
        log.warn("onboarding.avatar.choose.failed", "choose baby avatar failed");
        Toast.fail("头像选择失败");
      }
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

  onSubmit() {
    const data = this.data as {
      babyName: string;
      birthday: string;
      gender: "male" | "female" | "unknown";
      creatorRelation: CreatorRelation;
      gestationalAgeWeeks: number;
      gestationalAgeExtraDays: number;
      avatarFileId: string;
      legalConsentAccepted: boolean;
      submitting: boolean;
    };

    if (!data.babyName || !data.birthday || data.submitting) {
      Toast.show("请填写宝宝昵称和生日");
      return;
    }

    if (!data.legalConsentAccepted) {
      Toast.show("请先阅读并同意用户协议和隐私政策");
      return;
    }

    this.setData({ submitting: true });
    log.info("onboarding.submit.start", "create baby submit", {
      hasBabyName: Boolean(data.babyName),
      birthday: data.birthday,
      gender: data.gender,
      creatorRelation: data.creatorRelation,
      hasAvatarFileId: Boolean(data.avatarFileId)
    });

    createBabySpace({
      babyName: data.babyName,
      birthday: data.birthday,
      gender: data.gender,
      creatorRelation: data.creatorRelation,
      gestationalAgeDays: data.gestationalAgeWeeks * 7 + data.gestationalAgeExtraDays,
      avatarFileId: data.avatarFileId,
      legalConsentAccepted: data.legalConsentAccepted
    })
      .then((result) => {
        const app = getApp();
        app.globalData.defaultBabySpaceId = result.babySpace.id;
        savePreferredBabySpaceId(result.babySpace.id);
        log.info("onboarding.submit.ok", "baby created from onboarding", { babySpaceId: result.babySpace.id });
        Toast.success("已创建");
        wx.switchTab({ url: "/pages/records/index" });
      })
      .catch((error: unknown) => {
        log.error("onboarding.submit.failed", "create baby failed from onboarding", { error });
        Toast.fail("创建失败");
      })
      .finally(() => {
        this.setData({ submitting: false });
      });
  }
});
