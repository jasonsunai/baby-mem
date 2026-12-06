type LogLevel = "info" | "warn" | "error";
type LogPayload = Record<string, unknown> | unknown[] | string | number | boolean | null | undefined;

const LOG_PREFIX = "BM";
const MAX_STRING_LENGTH = 160;
const MAX_ARRAY_ITEMS = 3;
const MAX_OBJECT_KEYS = 12;
const MAX_DEPTH = 2;

let realtimeLogManager: ReturnType<NonNullable<typeof wx.getRealtimeLogManager>> | null | undefined;

function nowIso(): string {
  return new Date().toISOString();
}

function shorten(text: string, limit = MAX_STRING_LENGTH): string {
  return text.length > limit ? `${text.slice(0, limit)}...(${text.length})` : text;
}

function maskId(value: string): string {
  if (!value) {
    return "";
  }
  if (value.length <= 10) {
    return value;
  }
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return /token|openid|unionid|secret|password/.test(normalized);
}

function isHumanTextKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return /nickname|displayname|babyname|note|avatarurl/.test(normalized);
}

function isIdKey(key: string): boolean {
  return /(^|_)(id|userid|babyspaceid|memberid|recordid|inviteid|fileid)$/i.test(key);
}

function summarizeValue(value: unknown, key = "", depth = 0): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: shorten(value.message)
    };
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
    return {
      count: value.length,
      sample: depth >= MAX_DEPTH ? [] : value.slice(0, MAX_ARRAY_ITEMS).map((item) => summarizeValue(item, key, depth + 1))
    };
  }

  if (typeof value === "object") {
    if (depth >= MAX_DEPTH) {
      return "{...}";
    }

    const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_OBJECT_KEYS);
    return entries.reduce((result, [childKey, childValue]) => {
      result[childKey] = summarizeValue(childValue, childKey, depth + 1);
      return result;
    }, {} as Record<string, unknown>);
  }

  return String(value);
}

function summarizePayload(payload: LogPayload): unknown {
  if (payload === undefined) {
    return undefined;
  }
  return summarizeValue(payload);
}

function stringify(payload: unknown): string {
  if (payload === undefined) {
    return "";
  }
  try {
    return shorten(JSON.stringify(payload), 600);
  } catch (error) {
    return "<unserializable>";
  }
}

function getRealtimeLogger() {
  if (realtimeLogManager !== undefined) {
    return realtimeLogManager;
  }

  try {
    realtimeLogManager = wx.getRealtimeLogManager ? wx.getRealtimeLogManager() : null;
    if (realtimeLogManager?.addFilterMsg) {
      realtimeLogManager.addFilterMsg("baby-mem");
    }
  } catch (error) {
    realtimeLogManager = null;
  }

  return realtimeLogManager;
}

function write(level: LogLevel, moduleName: string, code: string, message: string, payload?: LogPayload) {
  const safePayload = summarizePayload(payload);
  const line = `[${LOG_PREFIX}][${nowIso()}][${level.toUpperCase()}][${moduleName}][${code}] ${message}`;
  const consoleWriter = level === "error" ? console.error : level === "warn" ? console.warn : console.info;

  if (safePayload === undefined) {
    consoleWriter(line);
  } else {
    consoleWriter(line, safePayload);
  }

  const realtimeLogger = getRealtimeLogger();
  if (!realtimeLogger) {
    return;
  }

  const realtimeLine = safePayload === undefined ? line : `${line} ${stringify(safePayload)}`;
  if (level === "error") {
    realtimeLogger.error(realtimeLine);
  } else if (level === "warn") {
    realtimeLogger.warn(realtimeLine);
  } else {
    realtimeLogger.info(realtimeLine);
  }
}

function createLogger(moduleName: string) {
  return {
    info(code: string, message: string, payload?: LogPayload) {
      write("info", moduleName, code, message, payload);
    },
    warn(code: string, message: string, payload?: LogPayload) {
      write("warn", moduleName, code, message, payload);
    },
    error(code: string, message: string, payload?: LogPayload) {
      write("error", moduleName, code, message, payload);
    }
  };
}

module.exports = {
  createLogger
};
