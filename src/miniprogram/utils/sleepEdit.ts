function prepareSleepEdit(record, nowMs = Date.now()) {
  const ongoing = record?.type === "sleep" && record.endTime === null;
  const storedEndTimestamp = new Date(record?.originalEndTime || record?.endTime || "").getTime();
  return {
    ongoing,
    endTimestamp: ongoing || !Number.isFinite(storedEndTimestamp) ? nowMs : storedEndTimestamp
  };
}

function buildSleepEditPatch({ action, ongoing, startTimestamp, endTimestamp, note }) {
  const startTime = new Date(startTimestamp).toISOString();
  if (ongoing && action === "continue") {
    return { startTime, endTime: null, durationMinutes: 0, note };
  }
  if (Number(endTimestamp) < Number(startTimestamp)) {
    throw new Error("结束时间不能早于开始时间");
  }
  return {
    startTime,
    endTime: new Date(endTimestamp).toISOString(),
    note
  };
}

module.exports = { buildSleepEditPatch, prepareSleepEdit };
