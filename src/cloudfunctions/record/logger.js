const LOG_PREFIX = "BM";
const MAX_STRING_LENGTH = 160;
const MAX_ARRAY_ITEMS = 3;
const MAX_OBJECT_KEYS = 20;
const MAX_DEPTH = 2;

function shorten(text, limit = MAX_STRING_LENGTH) {
  return text.length > limit ? `${text.slice(0, limit)}...(${text.length})` : text;
}

function maskId(value) {
  if (!value || value.length <= 10) {
    return value || "";
  }
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function isSensitiveKey(key) {
  return /token|openid|unionid|secret|password/i.test(key);
}

function isHumanTextKey(key) {
  return /nickname|displayname|babyname|note|avatarurl/i.test(key);
}

function isIdKey(key) {
  return /(^|_)(id|userid|babyspaceid|memberid|recordid|inviteid|fileid)$/i.test(key);
}

function summarizeValue(value, key = "", depth = 0) {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: shorten(value.message) };
  }
  if (typeof value === "string") {
    if (isSensitiveKey(key)) {
      return "<redacted>";
    }
    if (isHumanTextKey(key)) {
      return `<text:${value.length}>`;
    }
    if (isIdKey(key)) {
      return maskId(value);
    }
    return shorten(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return { count: value.length, sample: depth >= MAX_DEPTH ? [] : value.slice(0, MAX_ARRAY_ITEMS).map((item) => summarizeValue(item, key, depth + 1)) };
  }
  if (typeof value === "object") {
    if (depth >= MAX_DEPTH) {
      return "{...}";
    }
    return Object.entries(value).slice(0, MAX_OBJECT_KEYS).reduce((result, [childKey, childValue]) => {
      result[childKey] = summarizeValue(childValue, childKey, depth + 1);
      return result;
    }, {});
  }
  return String(value);
}

function write(enabled, moduleName, level, code, message, payload) {
  if (!enabled) {
    return;
  }
  const line = `[${LOG_PREFIX}][${new Date().toISOString()}][${level.toUpperCase()}][${moduleName}][${code}] ${message}`;
  const writer = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  const safePayload = payload === undefined ? undefined : summarizeValue(payload);
  if (safePayload === undefined) {
    writer(line);
  } else {
    writer(line, safePayload);
  }
}

function createCloudLogger(moduleName, enabled) {
  return {
    info(code, message, payload) {
      write(enabled, moduleName, "info", code, message, payload);
    },
    warn(code, message, payload) {
      write(enabled, moduleName, "warn", code, message, payload);
    },
    error(code, message, payload) {
      write(enabled, moduleName, "error", code, message, payload);
    }
  };
}

module.exports = {
  createCloudLogger
};
