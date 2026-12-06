type RecordFilterKey =
  | "all"
  | "breastFeed"
  | "bottleFeed"
  | "sleep"
  | "pee"
  | "poop"
  | "weight"
  | "height"
  | "headCircumference"
  | "other"
  | "supplement";

type FilterableRecord = {
  type?: string;
  diaperType?: string;
};

type FilterableDayGroup<T extends FilterableRecord = FilterableRecord> = {
  date: string;
  records: T[];
  [key: string]: unknown;
};

const RECORD_FILTER_OPTIONS: Array<{ key: RecordFilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "breastFeed", label: "亲喂" },
  { key: "bottleFeed", label: "瓶喂" },
  { key: "sleep", label: "睡眠" },
  { key: "pee", label: "小便" },
  { key: "poop", label: "大便" },
  { key: "weight", label: "体重" },
  { key: "height", label: "身高" },
  { key: "headCircumference", label: "头围" },
  { key: "other", label: "简记" },
  { key: "supplement", label: "补剂" }
];

const FILTER_KEYS = new Set(RECORD_FILTER_OPTIONS.map((option) => option.key));
const CONCRETE_FILTER_KEYS = RECORD_FILTER_OPTIONS.filter((option) => option.key !== "all").map((option) => option.key);

function normalizeRecordFilter(selected: readonly string[] | undefined | null): RecordFilterKey[] {
  const valid = new Set((selected || []).filter((key): key is RecordFilterKey => FILTER_KEYS.has(key as RecordFilterKey) && key !== "all"));
  return CONCRETE_FILTER_KEYS.filter((key) => valid.has(key));
}

function toggleRecordFilter(selected: readonly string[] | undefined | null, key: string): RecordFilterKey[] {
  if (key === "all") return [];
  if (!FILTER_KEYS.has(key as RecordFilterKey)) return normalizeRecordFilter(selected);
  const current = normalizeRecordFilter(selected);
  return current.includes(key as RecordFilterKey)
    ? current.filter((item) => item !== key)
    : CONCRETE_FILTER_KEYS.filter((item) => item === key || current.includes(item));
}

function isFilterSelected(selected: readonly string[] | undefined | null, key: string): boolean {
  const concrete = normalizeRecordFilter(selected);
  return key === "all" ? concrete.length === 0 : concrete.includes(key as RecordFilterKey);
}

function matchesRecordFilter(record: FilterableRecord, key: string): boolean {
  if (key === "all") return true;
  if (key === "pee") return record.type === "diaper" && (record.diaperType === "pee" || record.diaperType === "both");
  if (key === "poop") return record.type === "diaper" && (record.diaperType === "poop" || record.diaperType === "both");
  return record.type === key;
}

function filterRecords<T extends FilterableRecord>(records: T[] | undefined | null, selected: readonly string[] | undefined | null): T[] {
  const concrete = normalizeRecordFilter(selected);
  if (!concrete.length) return [...(records || [])];
  return (records || []).filter((record) => concrete.some((key) => matchesRecordFilter(record, key)));
}

function deriveFilteredDayGroups<T extends FilterableRecord>(
  groups: Array<FilterableDayGroup<T>> | undefined | null,
  selected: readonly string[] | undefined | null,
  requiredDates: readonly string[] = []
): Array<FilterableDayGroup<T>> {
  const concrete = normalizeRecordFilter(selected);
  if (!concrete.length) return (groups || []).map((group) => ({ ...group, records: [...group.records] }));
  const required = new Set(requiredDates);
  return (groups || [])
    .map((group) => ({ ...group, records: filterRecords(group.records, selected) }))
    .filter((group) => group.records.length > 0 || required.has(group.date));
}

module.exports = {
  RECORD_FILTER_OPTIONS,
  deriveFilteredDayGroups,
  filterRecords,
  isFilterSelected,
  matchesRecordFilter,
  normalizeRecordFilter,
  toggleRecordFilter
};
