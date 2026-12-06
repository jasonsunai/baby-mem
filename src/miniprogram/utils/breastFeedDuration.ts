function roundBreastDurationMinutes(seconds) {
  const safeSeconds = Math.max(0, Number(seconds || 0));
  if (safeSeconds > 0 && safeSeconds < 60) return 1;
  const wholeMinutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = safeSeconds - wholeMinutes * 60;
  return wholeMinutes + (remainingSeconds >= 30 ? 1 : 0);
}

module.exports = {
  roundBreastDurationMinutes
};
