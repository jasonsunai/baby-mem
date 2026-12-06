function calculateCurrentState(records) {
  const activeRecords = records.filter((record) => !record.deletedAt);
  const sleepingRecord = activeRecords.find((record) => record.type === "sleep" && !record.endTime);

  return {
    awakeState: sleepingRecord ? "sleeping" : "awake",
    sleepingRecordId: sleepingRecord ? sleepingRecord._id || null : null
  };
}

module.exports = {
  calculateCurrentState
};
