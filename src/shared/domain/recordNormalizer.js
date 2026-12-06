const RECORD_TYPES = new Set(["breastFeed", "bottleFeed", "diaper", "sleep", "weight", "height", "headCircumference"]);

function normalizeRecordInput(input, nowIso) {
  if (!input || !RECORD_TYPES.has(input.type)) {
    throw new Error("INVALID_RECORD_TYPE");
  }

  const startTime = input.startTime || nowIso;

  return {
    ...input,
    startTime,
    endTime: input.endTime || null,
    note: input.note || ""
  };
}

module.exports = {
  normalizeRecordInput
};
