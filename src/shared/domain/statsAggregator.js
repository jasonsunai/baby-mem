const BUSINESS_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

function businessDate(isoTime) {
  const timestamp = new Date(isoTime || "").getTime();
  if (!Number.isFinite(timestamp)) {
    return "";
  }

  return new Date(timestamp + BUSINESS_TIMEZONE_OFFSET_MS).toISOString().slice(0, 10);
}

function isSameLocalDate(isoTime, date) {
  if (!isoTime || !date) {
    return false;
  }

  return businessDate(isoTime) === date;
}

function aggregateDailyStats(records, date) {
  return records
    .filter((record) => !record.deletedAt && isSameLocalDate(record.startTime, date))
    .reduce(
      (summary, record) => {
        if (record.type === "breastFeed" || record.type === "bottleFeed") {
          summary.feedCount += 1;
        }

        if (record.type === "bottleFeed") {
          summary.feedAmountMl += Number(record.amountMl || 0);
        }

        if (record.type === "sleep") {
          summary.sleepCount += 1;
          summary.sleepMinutes += Number(record.durationMinutes || 0);
        }

        if (record.type === "diaper" && (record.diaperType === "pee" || record.diaperType === "both")) {
          summary.peeCount += 1;
        }

        if (record.type === "diaper" && (record.diaperType === "poop" || record.diaperType === "both")) {
          summary.poopCount += 1;
        }

        return summary;
      },
      {
        feedAmountMl: 0,
        feedCount: 0,
        sleepMinutes: 0,
        sleepCount: 0,
        peeCount: 0,
        poopCount: 0
      }
    );
}

module.exports = {
  aggregateDailyStats
};
