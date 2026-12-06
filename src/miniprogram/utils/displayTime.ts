function timestampOf(isoTime) {
  const timestamp = new Date(isoTime || "").getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function breastFeedDurationMinutes(record) {
  const sideMinutes = Number(record.breastLeftDurationMinutes || 0) + Number(record.breastRightDurationMinutes || 0);
  return sideMinutes > 0 ? sideMinutes : Number(record.durationMinutes || 0);
}

function recordFinishedAt(record) {
  if (!record) {
    return "";
  }

  if (record.type === "sleep") {
    return record.endTime || "";
  }

  if (record.type === "breastFeed") {
    if (record.endTime) {
      return record.endTime;
    }
    const start = timestampOf(record.startTime);
    if (start === null) {
      return "";
    }

    return new Date(start + breastFeedDurationMinutes(record) * 60000).toISOString();
  }

  return record.startTime || "";
}

function isFinishedDisplayRecord(record) {
  if (!record) {
    return false;
  }

  if (record.type === "sleep") {
    return Boolean(record.endTime);
  }

  return Boolean(recordFinishedAt(record));
}

function formatRelativeTimeFromIso(isoTime, nowMs, compact) {
  const timestamp = timestampOf(isoTime);
  if (timestamp === null) {
    return "暂无时间";
  }

  const current = Number.isFinite(nowMs) ? nowMs : Date.now();
  const diffMinutes = Math.max(0, Math.floor((current - timestamp) / 60000));
  if (diffMinutes < 1) {
    return compact ? "不到1分钟前" : "不到 1 分钟前";
  }

  if (diffMinutes < 60) {
    return compact ? `${diffMinutes}分钟前` : `${diffMinutes} 分钟前`;
  }

  const hours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;
  if (hours < 24) {
    if (compact) {
      return minutes > 0 ? `${hours}小时${minutes}分前` : `${hours}小时前`;
    }

    return minutes > 0 ? `${hours} 小时 ${minutes} 分前` : `${hours} 小时前`;
  }

  const days = Math.floor(hours / 24);
  return compact ? `${days}天前` : `${days} 天前`;
}

function formatRecordRelativeTime(record, nowMs) {
  return formatRelativeTimeFromIso(recordFinishedAt(record), nowMs, false);
}

function formatRecordCompactRelativeTime(record, nowMs) {
  return formatRelativeTimeFromIso(recordFinishedAt(record), nowMs, true);
}

module.exports = {
  formatRecordCompactRelativeTime,
  formatRecordRelativeTime,
  isFinishedDisplayRecord,
  recordFinishedAt
};
