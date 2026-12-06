const { resolveAccessibleBabySpace, handleAccessDenied } = require("../../services/currentBabySpace");
const { createLogger } = require("../../services/logger");
const { ageAtDate, ageLabel, dateAtAge, emptyState, planItems, readState, writeState } = require("../../utils/vaccinePlan");
const Dialog = require("../../services/dialog");
const Toast = require("../../services/toast");
export {};

type VaccineItem = {
  id: string;
  name: string;
  dose: number;
  totalDoses: number;
  ageMonths: number;
  paid: boolean;
  price: string;
  date: string;
  defaultDate: string;
  dateCustomized: boolean;
  note: string;
  completed: boolean;
};
type VaccineState = { paidIds: string[]; hiddenFreeIds: string[]; overrides: Record<string, Partial<VaccineItem>> };
type VaccineFilter = { completed: boolean; pending: boolean; paid: boolean; free: boolean };
type VaccineGroup = { key: string; ageMonths: number; label: string; date: string; items: VaccineItem[] };
type BabySpace = { id: string; name: string; birthday: string; gender: string };

const log = createLogger("page.vaccine");

function groupItems(items: VaccineItem[], birthday: string): VaccineGroup[] {
  const groups = new Map<string, VaccineGroup>();
  items.forEach((item) => {
    const ageMonths = ageAtDate(birthday, item.date) ?? item.ageMonths;
    const hpvFollowup = item.id === "hpv-2" && !item.dateCustomized;
    const key = hpvFollowup ? "hpv-followup" : String(ageMonths);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        ageMonths,
        label: hpvFollowup ? "HPV首剂后6个月" : ageLabel(ageMonths),
        date: dateAtAge(birthday, ageMonths),
        items: []
      });
    }
    groups.get(key)!.items.push(item);
  });
  return Array.from(groups.values()).sort((left, right) => left.ageMonths - right.ageMonths || Number(left.key === "hpv-followup") - Number(right.key === "hpv-followup"));
}

Page({
  data: {
    loading: true,
    loadError: false,
    babySpaceId: "",
    birthday: "",
    gender: "unknown",
    state: emptyState() as VaccineState,
    groups: [] as VaccineGroup[],
    filters: { completed: true, pending: true, paid: true, free: true } as VaccineFilter,
    editorVisible: false,
    editingItem: null as VaccineItem | null,
    editorConfirming: false,
    editorName: "",
    editorDose: "1",
    editorTotalDoses: "1",
    editorPaid: false,
    editorPrice: "",
    editorDate: "",
    editorAgeLabel: "",
    editorNote: "",
    editorCompleted: false
  },

  loadSeq: 0,

  onShow() {
    const seq = ++this.loadSeq;
    this.setData({ loading: true, loadError: false, babySpaceId: "", groups: [], editorVisible: false });
    const app = getApp();
    resolveAccessibleBabySpace(app)
      .then((result: { babySpaceId: string; babySpaces: BabySpace[] }) => {
        if (seq !== this.loadSeq) return;
        const baby = result.babySpaces.find((space) => space.id === result.babySpaceId);
        if (!baby) {
          this.setData({ loading: false, babySpaceId: "", groups: [] });
          return;
        }
        const state = readState(baby.id) as VaccineState;
        this.setData({
          loading: false,
          babySpaceId: baby.id,
          birthday: baby.birthday,
          gender: baby.gender || "unknown",
          state
        });
        this.refreshPlan();
      })
      .catch((error: unknown) => {
        if (seq !== this.loadSeq) return;
        handleAccessDenied(app, error);
        log.error("vaccine.load.failed", "vaccine plan load failed", { error });
        this.setData({ loading: false, loadError: true, babySpaceId: "", groups: [] });
      });
  },

  onHide() { this.loadSeq += 1; },
  onUnload() { this.loadSeq += 1; },

  retryLoad() { this.onShow(); },

  refreshPlan(filters: VaccineFilter = this.data.filters) {
    const items = planItems(this.data.birthday, this.data.gender, this.data.state) as VaccineItem[];
    const visible = items.filter((item) => (item.completed ? filters.completed : filters.pending) && (item.paid ? filters.paid : filters.free));
    this.setData({ groups: groupItems(visible, this.data.birthday) });
  },

  toggleFilter(event: { currentTarget: { dataset: { filter: keyof VaccineFilter } } }) {
    const key = event.currentTarget.dataset.filter;
    if (!["completed", "pending", "paid", "free"].includes(key)) return;
    const filters = { ...this.data.filters, [key]: !this.data.filters[key] };
    this.setData({ filters });
    this.refreshPlan(filters);
  },

  saveState(state: VaccineState): boolean {
    try {
      writeState(this.data.babySpaceId, state);
      this.setData({ state });
      this.refreshPlan();
      return true;
    } catch (error) {
      log.error("vaccine.storage.write_failed", "vaccine plan local save failed", { babySpaceId: this.data.babySpaceId, error });
      Toast.fail("保存失败，请重试");
      return false;
    }
  },

  goAddPaid() {
    if (!this.data.babySpaceId) return;
    wx.navigateTo({ url: "/pages/vaccineAdd/index" });
  },

  openEditor(event: { currentTarget: { dataset: { id: string } } }) {
    this.showEditor(event.currentTarget.dataset.id, false);
  },

  showEditor(id: string, confirming: boolean) {
    const item = (planItems(this.data.birthday, this.data.gender, this.data.state) as VaccineItem[]).find((entry) => entry.id === id);
    if (!item) return;
    const age = ageAtDate(this.data.birthday, item.date);
    this.setData({
      editingItem: item,
      editorVisible: true,
      editorConfirming: confirming,
      editorName: item.name,
      editorDose: String(item.dose),
      editorTotalDoses: String(item.totalDoses),
      editorPaid: item.paid,
      editorPrice: item.price,
      editorDate: item.date,
      editorAgeLabel: age === null ? "无法计算月龄" : ageLabel(age),
      editorNote: item.note,
      editorCompleted: confirming ? true : item.completed
    });
  },

  closeEditor() {
    this.setData({ editorVisible: false, editingItem: null, editorConfirming: false });
  },

  onEditorInput(event: { currentTarget: { dataset: { field: string } }; detail: { value: string } }) {
    const field = event.currentTarget.dataset.field;
    if (!["editorName", "editorDose", "editorTotalDoses", "editorPrice", "editorNote"].includes(field)) return;
    this.setData({ [field]: event.detail.value });
  },

  onEditorDateChange(event: { detail: { value: string } }) {
    const date = event.detail.value;
    const age = ageAtDate(this.data.birthday, date);
    this.setData({ editorDate: date, editorAgeLabel: age === null ? "早于出生日期" : ageLabel(age) });
  },

  selectFee(event: { currentTarget: { dataset: { paid: string } } }) {
    this.setData({ editorPaid: event.currentTarget.dataset.paid === "true" });
  },

  selectStatus(event: { currentTarget: { dataset: { completed: string } } }) {
    this.setData({ editorCompleted: event.currentTarget.dataset.completed === "true" });
  },

  saveEditor() {
    const item = this.data.editingItem as VaccineItem | null;
    if (!item) return;
    const name = String(this.data.editorName).trim();
    const dose = Number(this.data.editorDose);
    const totalDoses = Number(this.data.editorTotalDoses);
    const date = String(this.data.editorDate);
    const price = String(this.data.editorPrice).trim();
    if (!name) { Toast.fail("请填写疫苗名称"); return; }
    if (!Number.isInteger(dose) || !Number.isInteger(totalDoses) || dose < 1 || totalDoses < dose) {
      Toast.fail("请填写正确针次"); return;
    }
    if (!date || dateAtAge(date, 0) !== date) { Toast.fail("请选择接种日期"); return; }
    if (ageAtDate(this.data.birthday, date) === null) { Toast.fail("接种日期不能早于出生日期"); return; }
    if (this.data.editorPaid && price && !/^\d+(\.\d{1,2})?$/.test(price)) {
      Toast.fail("价格最多保留两位小数"); return;
    }
    const state = this.data.state as VaccineState;
    const next: VaccineState = {
      ...state,
      overrides: {
        ...state.overrides,
        [item.id]: {
          name,
          dose,
          totalDoses,
          paid: this.data.editorPaid,
          price: this.data.editorPaid ? price : "",
          date,
          dateCustomized: date !== item.defaultDate,
          note: String(this.data.editorNote).trim(),
          completed: this.data.editorCompleted
        }
      }
    };
    if (this.saveState(next)) {
      this.closeEditor();
      Toast.success("已保存");
    }
  },

  deleteEditor() {
    const item = this.data.editingItem as VaccineItem | null;
    if (!item) return;
    Dialog.confirm({ title: "删除疫苗", message: `确认从计划中删除「${item.name}」第${item.dose}针吗？` })
      .then(() => {
        const state = this.data.state as VaccineState;
        const overrides = { ...state.overrides };
        delete overrides[item.id];
        const next: VaccineState = item.id.startsWith("hpv-") || !state.paidIds.includes(item.id)
          ? { ...state, hiddenFreeIds: Array.from(new Set(state.hiddenFreeIds.concat(item.id))), overrides }
          : { ...state, paidIds: state.paidIds.filter((id) => id !== item.id), overrides };
        if (this.saveState(next)) {
          this.closeEditor();
          Toast.success("已删除");
        }
      })
      .catch((error: unknown) => { if (error !== "cancel") log.warn("vaccine.delete.cancel_failed", "vaccine delete dialog failed", { error }); });
  },

  toggleCompleted(event: { currentTarget: { dataset: { id: string } } }) {
    const id = event.currentTarget.dataset.id;
    const item = (planItems(this.data.birthday, this.data.gender, this.data.state) as VaccineItem[]).find((entry) => entry.id === id);
    if (!item) return;
    if (!item.completed) {
      this.showEditor(id, true);
      return;
    }
    Dialog.confirm({ title: "取消已接种", message: `确认取消「${item.name}」第${item.dose}针的已接种标记吗？` })
      .then(() => {
        const state = this.data.state as VaccineState;
        const next: VaccineState = {
          ...state,
          overrides: { ...state.overrides, [id]: { ...state.overrides[id], completed: false } }
        };
        if (this.saveState(next)) Toast.success("已改为未接种");
      })
      .catch((error: unknown) => { if (error !== "cancel") log.warn("vaccine.uncheck.cancel_failed", "vaccine uncheck dialog failed", { error }); });
  }
} as any);
