const { resolveAccessibleBabySpace, handleAccessDenied } = require("../../services/currentBabySpace");
const { createLogger } = require("../../services/logger");
const { ageAtDate, ageLabel, dateAtAge, emptyState, paidItems, readState, writeState } = require("../../utils/vaccinePlan");
const Toast = require("../../services/toast");
export {};

type PaidItem = {
  id: string;
  name: string;
  dose: number;
  totalDoses: number;
  ageMonths: number;
  date: string;
  note: string;
  added: boolean;
};
type PaidGroup = { ageMonths: number; label: string; date: string; items: PaidItem[] };
type VaccineState = { paidIds: string[]; hiddenFreeIds: string[]; overrides: Record<string, unknown> };
type BabySpace = { id: string; name: string; birthday: string };
const log = createLogger("page.vaccineAdd");

function groupPaid(items: PaidItem[], birthday: string): PaidGroup[] {
  const groups = new Map<number, PaidGroup>();
  items.forEach((item) => {
    const ageMonths = ageAtDate(birthday, item.date) ?? item.ageMonths;
    if (!groups.has(ageMonths)) {
      groups.set(ageMonths, {
        ageMonths,
        label: ageLabel(ageMonths),
        date: dateAtAge(birthday, ageMonths),
        items: []
      });
    }
    groups.get(ageMonths)!.items.push(item);
  });
  return Array.from(groups.values()).sort((left, right) => left.ageMonths - right.ageMonths);
}

Page({
  data: {
    loading: true,
    loadError: false,
    babySpaceId: "",
    babyName: "",
    birthday: "",
    state: emptyState() as VaccineState,
    groups: [] as PaidGroup[]
  },

  loadSeq: 0,

  onShow() {
    const seq = ++this.loadSeq;
    this.setData({ loading: true, loadError: false, babySpaceId: "", groups: [] });
    const app = getApp();
    resolveAccessibleBabySpace(app)
      .then((result: { babySpaceId: string; babySpaces: BabySpace[] }) => {
        if (seq !== this.loadSeq) return;
        const baby = result.babySpaces.find((space) => space.id === result.babySpaceId);
        if (!baby) {
          this.setData({ loading: false });
          return;
        }
        const state = readState(baby.id) as VaccineState;
        this.setData({ loading: false, babySpaceId: baby.id, babyName: baby.name, birthday: baby.birthday, state });
        this.refreshCatalog();
      })
      .catch((error: unknown) => {
        if (seq !== this.loadSeq) return;
        handleAccessDenied(app, error);
        log.error("vaccineAdd.load.failed", "paid vaccine catalog load failed", { error });
        this.setData({ loading: false, loadError: true });
      });
  },

  onHide() { this.loadSeq += 1; },
  onUnload() { this.loadSeq += 1; },
  retryLoad() { this.onShow(); },

  refreshCatalog() {
    const items = paidItems(this.data.birthday, this.data.state) as PaidItem[];
    this.setData({ groups: groupPaid(items, this.data.birthday) });
  },

  addVaccine(event: { currentTarget: { dataset: { id: string } } }) {
    const id = event.currentTarget.dataset.id;
    const state = this.data.state as VaccineState;
    if (!this.data.babySpaceId || state.paidIds.includes(id)) return;
    const exists = (paidItems(this.data.birthday, state) as PaidItem[]).some((item) => item.id === id);
    if (!exists) return;
    const next = { ...state, paidIds: state.paidIds.concat(id) };
    try {
      writeState(this.data.babySpaceId, next);
      this.setData({ state: next });
      this.refreshCatalog();
      Toast.success("已加入接种计划");
    } catch (error) {
      log.error("vaccineAdd.storage.write_failed", "paid vaccine local save failed", { babySpaceId: this.data.babySpaceId, id, error });
      Toast.fail("添加失败，请重试");
    }
  }
} as any);
