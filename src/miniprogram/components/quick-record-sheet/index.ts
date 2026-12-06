const { createRecord, endSleep, updateRecord } = require("../../services/recordService");
const { selectAndUploadNotePhoto: uploadQuickNotePhoto } = require("../../services/cloudFile");
const { handleAccessDenied } = require("../../services/currentBabySpace");
const { createLogger } = require("../../services/logger");
const { hasFutureRecordTime, recordTimeErrorMessage } = require("../../utils/recordTimeValidation");
const { roundBreastDurationMinutes } = require("../../utils/breastFeedDuration");
const Dialog = require("../../services/dialog");
const Toast = require("../../services/toast");

type FeedType = "formula" | "breastMilk";
type DiaperType = "pee" | "poop" | "both";
type SupplementType = "ad" | "d3" | "probiotic" | "dha" | "iron" | "calcium";
type BreastSide = "left" | "right";
type BreastFeedOrder = "leftToRight" | "rightToLeft" | "leftOnly" | "rightOnly";
type QuickNotePhotoData = {
  otherPhotoFileId: string;
  otherPhotoTempPath: string;
  otherPhotoUploading: boolean;
};
type QuickNotePhotoContext = {
  data: QuickNotePhotoData & { savingAction: string };
  ensureCanSave(): string | null;
  setData(patch: Partial<QuickNotePhotoData>): void;
};
type QuickSleepData = {
  babySpaceId: string;
  home?: { currentState?: { sleepingRecordId?: string | null } };
  sleepActive: boolean;
  sleepSeconds: number;
  sleepElapsedText: string;
  sleepRecordId: string;
  sleepStartText: string;
  savingAction: string;
};
type QuickSleepContext = {
  data: QuickSleepData;
  ensureCanSave(): string | null;
  setData(patch: Partial<QuickSleepData>): void;
  currentSleepSeconds(): number;
  startSleepTimer(initialSeconds?: number): void;
  stopSleepTimer(): void;
  completeSave(record: unknown, message?: string): void;
  failSave(error: unknown): void;
};
const quickNotePhotoDrafts = new WeakMap<object, { babySpaceId: string }>();
const BREAST_FEED_LONG_SECONDS = 7200;
const SLEEP_LONG_SECONDS = 57600;
const TIMER_RENDER_INTERVAL_MS = 1000;
const log = createLogger("quickRecord");

let breastTimer: number | null = null;
let sleepTimer: number | null = null;
const timerRuntime = {
  breastActiveSide: "" as "" | BreastSide,
  breastLeftSeconds: 0,
  breastRightSeconds: 0,
  breastStartedAt: 0,
  breastSessionStartedAt: 0,
  breastLastActiveEndedAt: 0,
  sleepSeconds: 0,
  sleepStartedAt: 0
};

function formatSeconds(seconds: number): string {
  const safe = Math.max(0, Number(seconds || 0));
  return `${Math.floor(safe / 60)}分${String(safe % 60).padStart(2, "0")}秒`;
}

function normalizeMeasurement(value: number, max: number): number {
  return Math.min(max, Math.max(0, Math.round(Number(value || 0) * 100) / 100));
}

function sanitizeDecimalInput(value: string): string {
  const text = String(value || "").replace(/[^\d.]/g, "");
  const dot = text.indexOf(".");
  return dot < 0 ? text : `${text.slice(0, dot).replace(/\./g, "") || "0"}.${text.slice(dot + 1).replace(/\./g, "").slice(0, 2)}`;
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function formatDiaperDateTimeLabel(date: Date) {
  return { year: String(date.getFullYear()), month: String(date.getMonth() + 1).padStart(2, "0"), day: String(date.getDate()).padStart(2, "0"), hour: String(date.getHours()).padStart(2, "0"), minute: String(date.getMinutes()).padStart(2, "0") };
}

function buildLocalDateTimeIso(dateText: string, timeText: string): string {
  const [year, month, day] = dateText.split("-").map(Number);
  const [hour, minute] = timeText.split(":").map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
}

function normalizeDiaperDetailInput(diaperType: DiaperType, detail) {
  const hasPee = diaperType === "pee" || diaperType === "both";
  const hasPoop = diaperType === "poop" || diaperType === "both";
  return { peeColor: hasPee ? detail.peeColor || "" : "", poopColor: hasPoop ? detail.poopColor || "" : "", poopTexture: hasPoop ? detail.poopTexture || "" : "", poopPhotoFileId: hasPoop ? detail.poopPhotoFileId || "" : "" };
}

function resolveLastBreastSide(record): "" | BreastSide {
  if (!record?.breastFeedOrder) return "";
  const sides = { leftToRight: "right", rightToLeft: "left", leftOnly: "left", rightOnly: "right" };
  return sides[record.breastFeedOrder] || "";
}

function sleepStartFromHome(home): Date {
  const state = home?.currentState;
  const record = state?.sleepingRecord
    || (state?.sleepingRecordId && state.sleepingRecordId === state.lastSleep?._id ? state.lastSleep : null);
  return new Date(record?.startTime || "");
}

function sleepSecondsFromHome(home): number {
  const start = sleepStartFromHome(home).getTime();
  return Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0;
}

function formatSleepStart(start: Date): string {
  return Number.isFinite(start.getTime()) ? `${formatDate(start)} ${formatTime(start)}` : "";
}

Component({
  properties: {
    visible: { type: Boolean, value: false },
    babySpaceId: { type: String, value: "" },
    home: { type: Object, value: null }
  },
  data: {
    bottleFeedType: "formula" as FeedType,
    bottleAmountMl: 120,
    bottleAmountInput: "120",
    bottleAmountDirty: false,
    weightKg: 3.5,
    heightCm: 50,
    headCircumferenceCm: 35,
    otherNote: "",
    otherPhotoFileId: "",
    otherPhotoTempPath: "",
    otherPhotoUploading: false,
    supplementType: "" as "" | SupplementType,
    supplementTypeOptions: [
      { value: "ad", label: "AD" },
      { value: "d3", label: "D3" },
      { value: "probiotic", label: "益生菌" },
      { value: "dha", label: "DHA" },
      { value: "iron", label: "铁剂" },
      { value: "calcium", label: "钙" }
    ],
    diaperType: "pee" as DiaperType,
    diaperDetailVisible: false,
    diaperDate: "",
    diaperTime: "",
    diaperTimestamp: Date.now(),
    diaperTimeText: formatDiaperDateTimeLabel(new Date()),
    diaperTimePickerVisible: false,
    diaperEditingRecordId: "",
    peeColor: "无色",
    poopColor: "黄",
    poopTexture: "糊状",
    poopPhotoFileId: "",
    poopPhotoTempPath: "",
    poopPhotoUploading: false,
    diaperNote: "",
    peeColorOptions: ["无色", "淡黄", "深黄", "红"],
    poopColorOptions: ["黄", "绿", "白", "红"],
    poopTextureOptions: ["稀水样", "泡沫状", "糊状", "成形"],
    breastActiveSide: "",
    breastLeftSeconds: 0,
    breastRightSeconds: 0,
    breastFeedOrder: [] as BreastSide[],
    lastBreastSide: "",
    breastLeftText: "0分00秒",
    breastRightText: "0分00秒",
    sleepActive: false,
    sleepSeconds: 0,
    sleepElapsedText: "0分00秒",
    sleepRecordId: "",
    sleepStartText: "",
    savingAction: ""
  },
  observers: {
    "visible,home": function (visible, home) {
      if (!visible) this.setData({ bottleAmountDirty: false });
      if (home) this.hydrateFromHome(home);
      if (visible) this.renderBreastTimer(true);
    },
    babySpaceId(this: QuickNotePhotoContext, babySpaceId: string) {
      const draft = quickNotePhotoDrafts.get(this);
      if (!draft || draft.babySpaceId === babySpaceId) return;
      quickNotePhotoDrafts.delete(this);
      this.setData({ otherPhotoFileId: "", otherPhotoTempPath: "", otherPhotoUploading: false });
    }
  },
  lifetimes: {
    detached() {
      quickNotePhotoDrafts.delete(this);
      this.stopBreastTimer();
      this.stopSleepTimer();
    }
  },
  methods: {
    hydrateFromHome(home) {
      const latestBottle = (home.recentRecords || []).find((record) => record.type === "bottleFeed");
      const latestWeight = home.currentState?.lastWeight || (home.recentRecords || []).find((record) => record.type === "weight");
      const latestHeight = home.currentState?.lastHeight || (home.recentRecords || []).find((record) => record.type === "height");
      const latestHead = home.currentState?.lastHeadCircumference || (home.recentRecords || []).find((record) => record.type === "headCircumference");
      const sleepRecordId = home.currentState?.sleepingRecordId || "";
      const sleepActive = Boolean(sleepRecordId);
      const sleepSeconds = sleepSecondsFromHome(home);
      const sleepStartText = sleepActive ? formatSleepStart(sleepStartFromHome(home)) : "";
      const { sleepActive: wasSleepActive, sleepRecordId: previousSleepId, sleepStartText: previousStartText } = this.data;
      if (sleepActive && (!wasSleepActive || sleepRecordId !== previousSleepId || sleepStartText !== previousStartText)) {
        this.startSleepTimer(sleepSeconds);
      }
      if (!sleepActive && wasSleepActive) {
        this.stopSleepTimer();
        timerRuntime.sleepSeconds = 0;
      }
      this.setData({
        lastBreastSide: resolveLastBreastSide(home.currentState?.lastBreastFeed),
        ...(latestBottle && !this.data.bottleAmountDirty ? { bottleFeedType: latestBottle.feedType || "formula", bottleAmountMl: Number(latestBottle.amountMl || 120), bottleAmountInput: String(latestBottle.amountMl || 120) } : {}),
        ...(latestWeight ? { weightKg: normalizeMeasurement(latestWeight.weightKg ?? 3.5, 100) } : {}),
        ...(latestHeight ? { heightCm: normalizeMeasurement(latestHeight.heightCm ?? 50, 200) } : {}),
        ...(latestHead ? { headCircumferenceCm: normalizeMeasurement(latestHead.headCircumferenceCm ?? 35, 100) } : {}),
        sleepActive,
        sleepSeconds,
        sleepElapsedText: formatSeconds(sleepSeconds),
        sleepRecordId,
        sleepStartText
      });
    },
    completeSave(record, message = "已保存") {
      this.setData({ savingAction: "" });
      Toast.success(message);
      this.triggerEvent("saved", { record });
      this.triggerEvent("close");
    },
    failSave(error) {
      this.setData({ savingAction: "" });
      if (handleAccessDenied(getApp(), error)) {
        this.triggerEvent("accessdenied");
        return;
      }
      log.error("quickRecord.save.failed", "record save failed", { error });
      Toast.fail(recordTimeErrorMessage(error) || "保存失败");
    },
    ensureCanSave() {
      const babySpaceId = String(this.data.babySpaceId || "");
      if (babySpaceId) return babySpaceId;
      this.triggerEvent("requirespace");
      return null;
    },
    close() { this.triggerEvent("close"); },
    goVaccine() {
      if (!this.ensureCanSave()) return;
      this.triggerEvent("close");
      wx.navigateTo({ url: "/pages/vaccine/index" });
    },
    setBottleFeedType(event) { this.setData({ bottleFeedType: event.currentTarget.dataset.type }); },
    setBottleAmountValue(amount: number) {
      this.setData({ bottleAmountMl: amount, bottleAmountInput: String(amount), bottleAmountDirty: true });
    },
    onBottleAmountInput(event) {
      const value = String(event.detail.value);
      const amount = Number(value);
      this.setData({
        bottleAmountInput: value,
        bottleAmountDirty: true,
        ...(/^\d+$/.test(value) && Number.isInteger(amount) && amount >= 0 && amount <= 240 ? { bottleAmountMl: amount } : {})
      });
      return value;
    },
    setBottleAmount(event) { this.setBottleAmountValue(Number(event.currentTarget.dataset.amount)); },
    stepBottleAmount(event) { this.setBottleAmountValue(Math.min(240, Math.max(0, Number(this.data.bottleAmountMl || 0) + Number(event.currentTarget.dataset.delta || 0)))); },
    onBottleAmountChange(event) {
      const value = Number(typeof event.detail === "number" ? event.detail : event.detail.value);
      if (!Number.isFinite(value)) return;
      this.setBottleAmountValue(Math.min(240, Math.max(0, Math.round(value / 10) * 10)));
    },
    onWeightInput(event) { const value = sanitizeDecimalInput(event.detail.value); this.setData({ weightKg: value }); return value; },
    onHeightInput(event) { const value = sanitizeDecimalInput(event.detail.value); this.setData({ heightCm: value }); return value; },
    onHeadCircumferenceInput(event) { const value = sanitizeDecimalInput(event.detail.value); this.setData({ headCircumferenceCm: value }); return value; },
    onOtherNoteInput(event) { this.setData({ otherNote: event.detail.value }); },
    async chooseOtherPhoto(this: QuickNotePhotoContext) {
      if (this.data.otherPhotoUploading || this.data.savingAction) return;
      const babySpaceId = this.ensureCanSave();
      if (!babySpaceId) return;

      const retryPath = this.data.otherPhotoFileId ? "" : this.data.otherPhotoTempPath;
      const draft = { babySpaceId };
      quickNotePhotoDrafts.set(this, draft);
      this.setData({ otherPhotoUploading: true });
      try {
        const photo = await uploadQuickNotePhoto(babySpaceId, (tempPath: string) => {
          if (quickNotePhotoDrafts.get(this) !== draft) return false;
          this.setData({ otherPhotoFileId: "", otherPhotoTempPath: tempPath });
        }, retryPath);
        if (quickNotePhotoDrafts.get(this) === draft && photo) {
          this.setData({ otherPhotoFileId: photo.fileId, otherPhotoTempPath: photo.tempPath });
        }
      } catch (error) {
        if (quickNotePhotoDrafts.get(this) === draft) Toast.fail(error instanceof Error ? error.message : "照片上传失败，请重试");
      } finally {
        if (quickNotePhotoDrafts.get(this) === draft) {
          this.setData({ otherPhotoUploading: false });
        }
      }
    },
    removeOtherPhoto(this: QuickNotePhotoContext) {
      if (this.data.otherPhotoUploading || this.data.savingAction) return;
      quickNotePhotoDrafts.delete(this);
      this.setData({ otherPhotoFileId: "", otherPhotoTempPath: "" });
    },
    saveMetric(type, value, max, field, savingAction) {
      const babySpaceId = this.ensureCanSave();
      const text = String(value ?? "").trim();
      const number = Number(text);
      if (!babySpaceId || this.data.savingAction) return;
      if (!text || !Number.isFinite(number)) { Toast.show(`请填写${type === "weight" ? "体重" : type === "height" ? "身高" : "头围"}`); return; }
      if (number < 0 || number > max || Math.abs(Math.round(number * 100) - number * 100) > 1e-8) { Toast.show(`请输入0-${max}范围内的数字，最多2位小数`); return; }
      const normalized = normalizeMeasurement(number, max);
      this.setData({ savingAction, [field]: normalized });
      createRecord({ babySpaceId, type, startTime: new Date().toISOString(), [field]: normalized })
        .then((result) => this.completeSave(result.record))
        .catch((error) => this.failSave(error));
    },
    saveWeight() { this.saveMetric("weight", this.data.weightKg, 100, "weightKg", "weight"); },
    saveHeight() { this.saveMetric("height", this.data.heightCm, 200, "heightCm", "height"); },
    saveHeadCircumference() { this.saveMetric("headCircumference", this.data.headCircumferenceCm, 100, "headCircumferenceCm", "headCircumference"); },
    saveOther() {
      const babySpaceId = this.ensureCanSave();
      const { otherNote, otherPhotoFileId, otherPhotoTempPath, otherPhotoUploading } = this.data as QuickNotePhotoData & { otherNote: string };
      const note = String(otherNote || "").trim();
      if (!babySpaceId || this.data.savingAction) return;
      if (otherPhotoUploading) { Toast.show("照片上传中，请稍后保存"); return; }
      if (otherPhotoTempPath && !otherPhotoFileId) { Toast.show("请重试上传或移除照片"); return; }
      if (!note) { Toast.show("请填写记录内容"); return; }
      if (note.length > 200) { Toast.show("记录内容最多200字"); return; }
      this.setData({ savingAction: "other" });
      return createRecord({ babySpaceId, type: "other", note, notePhotoFileId: otherPhotoFileId, startTime: new Date().toISOString() })
        .then((result) => {
          const record = result.record;
          const showLocalPhoto = otherPhotoFileId && record.notePhotoFileId === otherPhotoFileId && !record.notePhotoUrl;
          quickNotePhotoDrafts.delete(this);
          this.setData({ otherNote: "", otherPhotoFileId: "", otherPhotoTempPath: "" });
          this.completeSave(showLocalPhoto ? { ...record, notePhotoUrl: otherPhotoTempPath } : record);
        })
        .catch((error) => this.failSave(error));
    },
    setSupplementType(event) {
      this.setData({ supplementType: event.currentTarget.dataset.value });
    },
    saveSupplement() {
      const babySpaceId = this.ensureCanSave();
      const supplementType = this.data.supplementType as SupplementType;
      if (!babySpaceId || this.data.savingAction) return;
      if (!["ad", "d3", "probiotic", "dha", "iron", "calcium"].includes(supplementType)) {
        Toast.show("请选择补剂");
        return;
      }
      this.setData({ savingAction: "supplement" });
      createRecord({ babySpaceId, type: "supplement", supplementType, startTime: new Date().toISOString() })
        .then((result) => { this.setData({ supplementType: "" }); this.completeSave(result.record); })
        .catch((error) => this.failSave(error));
    },
    saveBottleFeed() {
      const babySpaceId = this.ensureCanSave();
      if (!babySpaceId || this.data.savingAction) return;
      const amountMl = Number(this.data.bottleAmountInput);
      if (!/^\d+$/.test(this.data.bottleAmountInput) || !Number.isInteger(amountMl) || amountMl < 1 || amountMl > 240) {
        Toast.show("请输入 1–240 ml 的整数奶量");
        return;
      }
      this.setData({ savingAction: "bottle", bottleAmountMl: amountMl });
      createRecord({ babySpaceId, type: "bottleFeed", startTime: new Date().toISOString(), feedType: this.data.bottleFeedType, amountMl })
        .then((result) => this.completeSave(result.record))
        .catch((error) => this.failSave(error));
    },
    setDiaperType(event) { this.setData({ diaperType: event.currentTarget.dataset.type }); },
    openDiaperDetail(event) {
      const now = new Date();
      this.setData({ diaperType: event.currentTarget.dataset.type, diaperDate: formatDate(now), diaperTime: formatTime(now), diaperTimestamp: now.getTime(), diaperTimeText: formatDiaperDateTimeLabel(now), diaperTimePickerVisible: false, diaperEditingRecordId: "", poopPhotoFileId: "", poopPhotoTempPath: "", poopPhotoUploading: false, diaperNote: "", diaperDetailVisible: true });
    },
    closeDiaperDetail() { this.setData({ diaperDetailVisible: false, diaperTimePickerVisible: false, poopPhotoUploading: false }); },
    openDiaperTimePicker() { this.setData({ diaperTimePickerVisible: true }); },
    closeDiaperTimePicker() { this.setData({ diaperTimePickerVisible: false }); },
    onDiaperDateChange(event) { this.setData({ diaperDate: event.detail.value }); },
    onDiaperTimeChange(event) { this.setData({ diaperTime: event.detail.value }); },
    onDiaperDateTimeConfirm(event) { const date = new Date(event.detail); this.setData({ diaperTimestamp: event.detail, diaperDate: formatDate(date), diaperTime: formatTime(date), diaperTimeText: formatDiaperDateTimeLabel(date), diaperTimePickerVisible: false }); },
    onDiaperDateTimeCancel() { this.closeDiaperTimePicker(); },
    setPeeColor(event) { this.setData({ peeColor: event.currentTarget.dataset.value }); },
    setPoopColor(event) { this.setData({ poopColor: event.currentTarget.dataset.value }); },
    setPoopTexture(event) { this.setData({ poopTexture: event.currentTarget.dataset.value }); },
    onDiaperNoteInput(event) { this.setData({ diaperNote: event.detail.value }); },
    previewPoopPhoto(event) { const url = event.currentTarget.dataset.url; if (url && !/^cloud:\/\//.test(url)) wx.previewImage({ current: url, urls: [url] }); },
    removePoopPhoto() { this.setData({ poopPhotoFileId: "", poopPhotoTempPath: "", poopPhotoUploading: false }); },
    uploadPoopPhoto(filePath) {
      this.setData({ poopPhotoUploading: true, poopPhotoTempPath: filePath });
      wx.cloud.uploadFile({
        cloudPath: `diaper-poop-photos/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
        filePath,
        success: (result) => { this.setData({ poopPhotoFileId: result.fileID, poopPhotoUploading: false }); Toast.success("照片已上传"); },
        fail: () => { this.removePoopPhoto(); Toast.fail("照片上传失败，请重试"); }
      });
    },
    choosePoopPhoto() {
      if (!wx.cloud) { Toast.fail("云开发未初始化，无法上传照片"); return; }
      wx.chooseMedia({ count: 1, mediaType: ["image"], sourceType: ["album", "camera"], success: (result) => {
        const path = result.tempFiles?.[0]?.tempFilePath;
        if (!path) { Toast.fail("没有选择照片"); return; }
        if (wx.compressImage) wx.compressImage({ src: path, quality: 82, success: (compressed) => this.uploadPoopPhoto(compressed.tempFilePath || path), fail: () => this.uploadPoopPhoto(path) });
        else this.uploadPoopPhoto(path);
      }, fail: () => Toast.fail("照片选择失败") });
    },
    async saveDiaper() {
      const babySpaceId = this.ensureCanSave();
      if (!babySpaceId || this.data.savingAction) return;
      if (this.data.poopPhotoUploading) { Toast.show("照片上传中，请稍后保存"); return; }
      const diaperType = this.data.diaperType as DiaperType;
      const patch = { diaperType, startTime: buildLocalDateTimeIso(this.data.diaperDate, this.data.diaperTime), ...normalizeDiaperDetailInput(diaperType, this.data), note: this.data.diaperNote };
      if (hasFutureRecordTime(patch)) {
        try {
          await Dialog.confirm({
            title: "未来时间",
            message: "所选时间晚于当前时间，是否仍要保存？",
            confirmButtonText: "继续保存",
            cancelButtonText: "重新输入"
          });
        } catch (_) {
          return;
        }
      }
      this.setData({ savingAction: "diaper" });
      const request = this.data.diaperEditingRecordId ? updateRecord(babySpaceId, this.data.diaperEditingRecordId, patch) : createRecord({ babySpaceId, type: "diaper", ...patch });
      return request.then((result) => { this.setData({ diaperDetailVisible: false, diaperEditingRecordId: "" }); this.completeSave(result.record); }).catch((error) => this.failSave(error));
    },
    currentBreastSeconds() {
      const elapsed = timerRuntime.breastStartedAt ? Math.floor((Date.now() - timerRuntime.breastStartedAt) / 1000) : 0;
      return { left: timerRuntime.breastLeftSeconds + (timerRuntime.breastActiveSide === "left" ? elapsed : 0), right: timerRuntime.breastRightSeconds + (timerRuntime.breastActiveSide === "right" ? elapsed : 0) };
    },
    renderBreastTimer(force) {
      if (!this.data.visible) return;
      const seconds = this.currentBreastSeconds();
      if (force || this.data.visible) this.setData({ breastLeftSeconds: seconds.left, breastRightSeconds: seconds.right, breastLeftText: formatSeconds(seconds.left), breastRightText: formatSeconds(seconds.right) });
    },
    commitBreastRuntime() { const seconds = this.currentBreastSeconds(); timerRuntime.breastLeftSeconds = seconds.left; timerRuntime.breastRightSeconds = seconds.right; timerRuntime.breastStartedAt = 0; },
    resetBreastRuntime() { timerRuntime.breastActiveSide = ""; timerRuntime.breastLeftSeconds = 0; timerRuntime.breastRightSeconds = 0; timerRuntime.breastStartedAt = 0; timerRuntime.breastSessionStartedAt = 0; timerRuntime.breastLastActiveEndedAt = 0; },
    startBreastLeft() { this.toggleBreastTimer("left"); },
    startBreastRight() { this.toggleBreastTimer("right"); },
    toggleBreastTimer(side) { if (this.data.breastActiveSide === side && breastTimer !== null) { this.stopBreastTimer(); this.setData({ breastActiveSide: "" }); return; } this.startBreastTimer(side); },
    rememberBreastSide(side) { const order = this.data.breastFeedOrder || []; if (!order.includes(side)) this.setData({ breastFeedOrder: [...order, side] }); },
    startBreastTimer(side) { this.stopBreastTimer(); this.rememberBreastSide(side); const startedAt = Date.now(); if (!timerRuntime.breastSessionStartedAt) timerRuntime.breastSessionStartedAt = startedAt; timerRuntime.breastActiveSide = side; timerRuntime.breastStartedAt = startedAt; this.setData({ breastActiveSide: side }); this.renderBreastTimer(true); breastTimer = setInterval(() => this.renderBreastTimer(), TIMER_RENDER_INTERVAL_MS) as unknown as number; },
    stopBreastTimer() { const wasActive = Boolean(timerRuntime.breastActiveSide && timerRuntime.breastStartedAt); if (breastTimer !== null) { clearInterval(breastTimer); breastTimer = null; } this.commitBreastRuntime(); if (wasActive) timerRuntime.breastLastActiveEndedAt = Date.now(); timerRuntime.breastActiveSide = ""; this.renderBreastTimer(); },
    resolveBreastFeedOrder(left, right): BreastFeedOrder { if (left > 0 && right <= 0) return "leftOnly"; if (right > 0 && left <= 0) return "rightOnly"; return (this.data.breastFeedOrder || [])[0] === "right" ? "rightToLeft" : "leftToRight"; },
    async finishBreastFeed() {
      const babySpaceId = this.ensureCanSave();
      if (!babySpaceId || this.data.savingAction) return;
      const activeSide = this.data.breastActiveSide;
      const seconds = this.currentBreastSeconds();
      const left = roundBreastDurationMinutes(seconds.left); const right = roundBreastDurationMinutes(seconds.right); const totalSeconds = seconds.left + seconds.right;
      if (left <= 0 && right <= 0) { Toast.show("请先开始计时"); return; }
      if (totalSeconds >= BREAST_FEED_LONG_SECONDS) { try { await Dialog.confirm({ title: "亲喂计时较长", message: "这次亲喂计时已经超过 2 小时，是否忘记结束？确认后继续保存。" }); } catch (_) { return; } }
      this.stopBreastTimer();
      const endTime = timerRuntime.breastLastActiveEndedAt || Date.now();
      this.setData({ savingAction: "breast" });
      createRecord({ babySpaceId, type: "breastFeed", startTime: new Date(timerRuntime.breastSessionStartedAt).toISOString(), endTime: new Date(endTime).toISOString(), breastLeftDurationMinutes: left, breastRightDurationMinutes: right, breastFeedOrder: this.resolveBreastFeedOrder(left, right) })
        .then((result) => { this.resetBreastRuntime(); this.setData({ breastActiveSide: "", breastLeftSeconds: 0, breastRightSeconds: 0, breastFeedOrder: [], breastLeftText: "0分00秒", breastRightText: "0分00秒" }); this.completeSave(result.record); })
        .catch((error) => { if (activeSide) this.startBreastTimer(activeSide); this.failSave(error); });
    },
    currentSleepSeconds() { const elapsed = timerRuntime.sleepStartedAt ? Math.floor((Date.now() - timerRuntime.sleepStartedAt) / 1000) : 0; return timerRuntime.sleepSeconds + elapsed; },
    renderSleepTimer() { if (!this.data.visible) return; const seconds = this.currentSleepSeconds(); this.setData({ sleepSeconds: seconds, sleepElapsedText: formatSeconds(seconds) }); },
    commitSleepRuntime() { timerRuntime.sleepSeconds = this.currentSleepSeconds(); timerRuntime.sleepStartedAt = 0; },
    startSleepTimer(initialSeconds = 0) { this.stopSleepTimer(); timerRuntime.sleepSeconds = Number(initialSeconds || 0); timerRuntime.sleepStartedAt = Date.now(); this.setData({ sleepActive: true, sleepSeconds: timerRuntime.sleepSeconds, sleepElapsedText: formatSeconds(timerRuntime.sleepSeconds) }); sleepTimer = setInterval(() => this.renderSleepTimer(), TIMER_RENDER_INTERVAL_MS) as unknown as number; },
    stopSleepTimer() { if (sleepTimer !== null) { clearInterval(sleepTimer); sleepTimer = null; } this.commitSleepRuntime(); },
    startSleep(this: QuickSleepContext) {
      const babySpaceId = this.ensureCanSave();
      if (!babySpaceId || this.data.savingAction) return;
      const input = { babySpaceId, type: "sleep", startTime: new Date().toISOString(), endTime: null };
      this.startSleepTimer(0);
      this.setData({ savingAction: "sleep", sleepStartText: formatSleepStart(new Date(input.startTime)) });
      return createRecord(input)
        .then((result) => {
          this.setData({ sleepRecordId: result.record.id || result.record._id || "" });
          this.completeSave(result.record, "已开始睡眠");
        })
        .catch((error) => {
          this.stopSleepTimer();
          timerRuntime.sleepSeconds = 0;
          this.setData({ sleepActive: false, sleepSeconds: 0, sleepElapsedText: "0分00秒", sleepRecordId: "", sleepStartText: "" });
          if (error?.code !== "SLEEP_ALREADY_OPEN") {
            this.failSave(error);
            return;
          }

          this.setData({ savingAction: "" });
          if (this.data.babySpaceId !== babySpaceId) return;

          const { recordId, startTime } = error.details || {};
          const openStart = new Date(typeof startTime === "string" ? startTime : "");
          const startText = formatSleepStart(openStart);
          const elapsedMs = Date.now() - openStart.getTime();
          if (typeof recordId === "string" && recordId && elapsedMs >= 0) {
            this.startSleepTimer(Math.floor(elapsedMs / 1000));
            this.setData({ sleepRecordId: recordId, sleepStartText: startText });
          }
          Toast.show(startText ? `${startText} 开始的睡眠还未结束` : "有睡眠未结束，请到记录页查看");
        });
    },
    async finishSleep(this: QuickSleepContext) {
      const babySpaceId = this.ensureCanSave();
      if (!babySpaceId || this.data.savingAction) return;
      const sleepRecordId = this.data.sleepRecordId;
      const recordId = sleepRecordId || this.data.home?.currentState?.sleepingRecordId || undefined;
      const seconds = this.currentSleepSeconds();
      if (seconds >= SLEEP_LONG_SECONDS) {
        const startText = this.data.sleepStartText;
        const message = startText
          ? `${startText} 开始的睡眠已超过 16 小时。确认后将以当前时间结束，也可以返回记录页编辑时间。`
          : "这次睡眠已超过 16 小时，确认后将以当前时间结束。";
        try { await Dialog.confirm({ title: "睡眠计时较长", message }); } catch (_) { return; }
        if (this.data.babySpaceId !== babySpaceId || this.data.sleepRecordId !== sleepRecordId || this.data.savingAction) return;
      }
      this.stopSleepTimer(); this.setData({ savingAction: "sleep" });
      endSleep(babySpaceId, recordId, new Date().toISOString())
        .then((result) => { timerRuntime.sleepSeconds = 0; timerRuntime.sleepStartedAt = 0; this.setData({ sleepActive: false, sleepSeconds: 0, sleepElapsedText: "0分00秒", sleepRecordId: "", sleepStartText: "" }); this.completeSave(result.record); })
        .catch((error) => { this.startSleepTimer(timerRuntime.sleepSeconds); this.failSave(error); });
    }
  }
});
