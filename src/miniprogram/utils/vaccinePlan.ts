// 接种计划的资料来源见仓库根目录的 THIRD_PARTY.md。
export {};
type VaccineTemplate = {
  id: string;
  name: string;
  dose: number;
  totalDoses: number;
  ageMonths: number;
  paid: boolean;
  note: string;
};

type VaccineItem = VaccineTemplate & {
  price: string;
  date: string;
  defaultDate: string;
  dateCustomized: boolean;
  completed: boolean;
};

type VaccineState = {
  paidIds: string[];
  hiddenFreeIds: string[];
  overrides: Record<string, Partial<VaccineItem>>;
};

// 保留既有条目的 ID，确保当前设备已保存的编辑与勾选状态继续对应原条目。
const VACCINE_TEMPLATES: VaccineTemplate[] = [
  ["hepb-1", "乙肝疫苗", 1, 3, 0, false, ""],
  ["bcg-1", "卡介苗", 1, 1, 0, false, ""],
  ["hepb-2", "乙肝疫苗", 2, 3, 1, false, ""],
  ["rota-1", "五价轮状病毒疫苗", 1, 3, 1.5, true, ""],
  ["pcv-1", "13价肺炎疫苗", 1, 4, 1.5, true, ""],
  ["polio-1", "脊灰灭活疫苗", 1, 4, 2, false, ""],
  ["dtap-1", "百白破疫苗", 1, 5, 2, false, ""],
  ["hib-1", "Hib疫苗", 1, 4, 2, true, ""],
  ["pentavalent-1", "五联疫苗", 1, 4, 2, true, "替代相应剂次的百白破、脊灰和Hib疫苗"],
  ["rota-2", "五价轮状病毒疫苗", 2, 3, 2.5, true, ""],
  ["polio-2", "脊灰灭活疫苗", 2, 4, 3, false, ""],
  ["hib-2", "Hib疫苗", 2, 4, 3, true, ""],
  ["pentavalent-2", "五联疫苗", 2, 4, 3, true, "替代相应单苗剂次"],
  ["quadrivalent-1", "四联疫苗", 1, 4, 3, true, "替代相应剂次的百白破和Hib疫苗"],
  ["men-ac-conj-1", "A+C流脑结合疫苗", 1, 3, 3, true, ""],
  ["rota-3", "五价轮状病毒疫苗", 3, 3, 3.5, true, ""],
  ["pcv-2", "13价肺炎疫苗", 2, 4, 3.5, true, ""],
  ["polio-3", "脊灰减毒活疫苗", 3, 4, 4, false, ""],
  ["dtap-2", "百白破疫苗", 2, 5, 4, false, ""],
  ["hib-3", "Hib疫苗", 3, 4, 4, true, ""],
  ["pentavalent-3", "五联疫苗", 3, 4, 4, true, "替代相应单苗剂次"],
  ["quadrivalent-2", "四联疫苗", 2, 4, 4, true, "替代相应单苗剂次"],
  ["men-ac-conj-2", "A+C流脑结合疫苗", 2, 3, 4, true, ""],
  ["quadrivalent-3", "四联疫苗", 3, 4, 5, true, ""],
  ["men-ac-conj-3", "A+C流脑结合疫苗", 3, 3, 5, true, ""],
  ["pcv-3", "13价肺炎疫苗", 3, 4, 5.5, true, ""],
  ["hepb-3", "乙肝疫苗", 3, 3, 6, false, ""],
  ["dtap-3", "百白破疫苗", 3, 5, 6, false, ""],
  ["men-a-1", "A群流脑多糖疫苗", 1, 4, 6, false, ""],
  ["ev71-1", "手足口EV71疫苗", 1, 2, 6, true, ""],
  ["flu-1", "流感疫苗", 1, 2, 6, true, "文章所列首次接种"],
  ["ev71-2", "手足口EV71疫苗", 2, 2, 7, true, ""],
  ["flu-2", "流感疫苗", 2, 2, 7, true, "文章所列首次接种"],
  ["mmr-1", "麻腮风疫苗", 1, 2, 8, false, ""],
  ["je-live-1", "乙脑减毒活疫苗", 1, 2, 8, false, ""],
  ["je-inactive-1", "乙脑灭活疫苗", 1, 4, 8, false, "当地免费提供时适用"],
  ["je-inactive-paid-1", "乙脑灭活疫苗", 1, 4, 8, true, "腾讯文章的自费替代方案"],
  ["je-inactive-2", "乙脑灭活疫苗", 2, 4, 8.25, false, "官方程序为间隔7—10天"],
  ["je-inactive-paid-2", "乙脑灭活疫苗", 2, 4, 8.25, true, "腾讯文章写首剂后第7天"],
  ["men-a-2", "A群流脑多糖疫苗", 2, 4, 9, false, ""],
  ["pcv-4", "13价肺炎疫苗", 4, 4, 12, true, ""],
  ["varicella-1", "水痘减毒活疫苗", 1, 2, 12, true, ""],
  ["hepa-inactive-paid-1", "甲肝灭活疫苗", 1, 2, 12, true, "腾讯文章的自费程序"],
  ["mmr-2", "麻腮风疫苗", 2, 2, 18, false, ""],
  ["dtap-4", "百白破疫苗", 4, 5, 18, false, ""],
  ["hepa-live-1", "甲肝减毒活疫苗", 1, 1, 18, false, ""],
  ["hepa-inactive-1", "甲肝灭活疫苗", 1, 2, 18, false, "官方表中的替代程序；当地免费提供时适用"],
  ["hepa-inactive-paid-2", "甲肝灭活疫苗", 2, 2, 18, true, "腾讯文章的12月龄首剂自费程序"],
  ["hib-4", "Hib疫苗", 4, 4, 18, true, ""],
  ["pentavalent-4", "五联疫苗", 4, 4, 18, true, "替代相应单苗剂次"],
  ["quadrivalent-4", "四联疫苗", 4, 4, 18, true, "替代相应单苗剂次"],
  ["je-live-2", "乙脑减毒活疫苗", 2, 2, 24, false, ""],
  ["je-inactive-3", "乙脑灭活疫苗", 3, 4, 24, false, "当地免费提供时适用"],
  ["je-inactive-paid-3", "乙脑灭活疫苗", 3, 4, 24, true, "腾讯文章的自费替代方案"],
  ["hepa-inactive-2", "甲肝灭活疫苗", 2, 2, 24, false, "官方表中的18月龄首剂替代程序"],
  ["men-ac-1", "A群C群流脑多糖疫苗", 3, 4, 36, false, ""],
  ["polio-4", "脊灰减毒活疫苗", 4, 4, 48, false, ""],
  ["varicella-2", "水痘减毒活疫苗", 2, 2, 48, true, ""],
  ["dtap-5", "百白破疫苗", 5, 5, 72, false, ""],
  ["men-ac-2", "A群C群流脑多糖疫苗", 4, 4, 72, false, ""],
  ["je-inactive-4", "乙脑灭活疫苗", 4, 4, 72, false, "当地免费提供时适用"],
  ["je-inactive-paid-4", "乙脑灭活疫苗", 4, 4, 72, true, "腾讯文章的自费替代方案"],
  ["hpv-1", "双价人乳头瘤病毒疫苗", 1, 2, 156, false, "符合国家免疫规划条件的女孩"],
  ["hpv-2", "双价人乳头瘤病毒疫苗", 2, 2, 162, false, "符合国家免疫规划条件的女孩"],
].map(([id, name, dose, totalDoses, ageMonths, paid, note]) => ({
  id: String(id), name: String(name), dose: Number(dose), totalDoses: Number(totalDoses),
  ageMonths: Number(ageMonths), paid: Boolean(paid), note: String(note)
}));

const PAID_VACCINES = VACCINE_TEMPLATES.filter((item) => item.paid);

function emptyState(): VaccineState {
  return { paidIds: [], hiddenFreeIds: [], overrides: {} };
}

function storageKey(babySpaceId: string): string {
  return `vaccine-plan:v1:${babySpaceId}`;
}

function readState(babySpaceId: string): VaccineState {
  const stored = wx.getStorageSync(storageKey(babySpaceId)) as Partial<VaccineState> | null;
  if (!stored || typeof stored !== "object") return emptyState();
  return {
    paidIds: Array.isArray(stored.paidIds) ? stored.paidIds.filter((id: unknown) => typeof id === "string") : [],
    hiddenFreeIds: Array.isArray(stored.hiddenFreeIds) ? stored.hiddenFreeIds.filter((id: unknown) => typeof id === "string") : [],
    overrides: stored.overrides && typeof stored.overrides === "object" && !Array.isArray(stored.overrides) ? stored.overrides : {}
  };
}

function writeState(babySpaceId: string, state: VaccineState): void {
  wx.setStorageSync(storageKey(babySpaceId), state);
}

function dateAtAge(birthday: string, ageMonths: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const birth = new Date(year, month - 1, day);
  if (birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day) return "";
  const wholeMonths = Math.floor(ageMonths);
  // 半月龄按满月后15天；乙脑灭活第二剂默认按首剂后第7天。
  const extraDays = ageMonths % 1 === 0.5 ? 15 : ageMonths % 1 === 0.25 ? 7 : 0;
  const firstOfMonth = new Date(year, month - 1 + wholeMonths, 1);
  const lastDay = new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth() + 1, 0).getDate();
  const date = new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth(), Math.min(day, lastDay));
  date.setDate(date.getDate() + extraDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function ageAtDate(birthday: string, date: string): number | null {
  if (!birthday || !date || dateAtAge(birthday, 0) !== birthday || dateAtAge(date, 0) !== date || date < birthday) return null;
  const [birthYear, birthMonth] = birthday.split("-").map(Number);
  const [dateYear, dateMonth] = date.split("-").map(Number);
  let months = (dateYear - birthYear) * 12 + dateMonth - birthMonth;
  if (date < dateAtAge(birthday, months)) months -= 1;
  return date >= dateAtAge(birthday, months + 0.5) ? months + 0.5 : months;
}

function ageLabel(ageMonths: number): string {
  if (ageMonths === 0) return "出生时";
  if (ageMonths === 12) return "12月龄";
  if (ageMonths <= 18) return `${ageMonths}月龄`;
  if (ageMonths % 12 === 0) return `${ageMonths / 12}周岁`;
  return `${Math.floor(ageMonths / 12)}岁${ageMonths % 12}个月`;
}

function datePlusDays(date: string, days: number): string {
  if (!date || dateAtAge(date, 0) !== date) return "";
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(year, month - 1, day + days);
  return `${result.getFullYear()}-${String(result.getMonth() + 1).padStart(2, "0")}-${String(result.getDate()).padStart(2, "0")}`;
}

function defaultDateFor(template: VaccineTemplate, birthday: string, state: VaccineState): string {
  const firstId = template.id === "je-inactive-2" ? "je-inactive-1"
    : template.id === "je-inactive-paid-2" ? "je-inactive-paid-1" : "";
  if (!firstId) return dateAtAge(birthday, template.ageMonths);
  const firstOverride = state.overrides[firstId];
  const firstDate = firstOverride?.dateCustomized && firstOverride.date && dateAtAge(String(firstOverride.date), 0) === firstOverride.date
    ? String(firstOverride.date) : dateAtAge(birthday, 8);
  return datePlusDays(firstDate, 7);
}

function makeItem(template: VaccineTemplate, birthday: string, state: VaccineState): VaccineItem {
  const override = state.overrides[template.id] || {};
  const defaultDate = defaultDateFor(template, birthday, state);
  return {
    ...template,
    name: override.name === undefined ? template.name : override.name,
    dose: override.dose === undefined ? template.dose : override.dose,
    totalDoses: override.totalDoses === undefined ? template.totalDoses : override.totalDoses,
    ageMonths: override.ageMonths === undefined ? template.ageMonths : override.ageMonths,
    paid: override.paid === undefined ? template.paid : override.paid,
    price: override.price || "",
    date: override.dateCustomized ? String(override.date || "") : defaultDate,
    defaultDate,
    dateCustomized: Boolean(override.dateCustomized),
    note: override.note === undefined ? template.note : override.note,
    completed: Boolean(override.completed)
  };
}

function planItems(birthday: string, gender: string, state: VaccineState): VaccineItem[] {
  return VACCINE_TEMPLATES.filter((item) => item.paid
    ? state.paidIds.includes(item.id)
    : (!state.hiddenFreeIds.includes(item.id) && (!item.id.startsWith("hpv-") || gender === "female")))
    .map((item) => makeItem(item, birthday, state));
}

function paidItems(birthday: string, state: VaccineState): Array<VaccineItem & { added: boolean }> {
  return PAID_VACCINES.map((item) => ({
    ...makeItem(item, birthday, state),
    added: state.paidIds.includes(item.id)
  }));
}

module.exports = { ageAtDate, ageLabel, dateAtAge, emptyState, paidItems, planItems, readState, writeState };
