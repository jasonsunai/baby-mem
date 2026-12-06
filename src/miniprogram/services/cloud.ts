type CloudResponse<T> = {
  ok: boolean;
  data: T | null;
  error: null | {
    code: string;
    message: string;
    details?: unknown;
  };
};

type CloudFunctionError = Error & {
  code?: string;
  details?: unknown;
};

const { createLogger } = require("./logger");

const log = createLogger("cloud");
let cloudCallSeq = 0;

function inputSummary(input?: Record<string, unknown>) {
  return { keys: Object.keys(input || {}), babySpaceId: typeof input?.babySpaceId === "string" ? input.babySpaceId : undefined };
}

function callCloudFunction<T>(
  name: string,
  action: string,
  input?: Record<string, unknown>
): Promise<T> {
  const label = `${name}.${action}`;
  const traceId = `${Date.now().toString(36)}-${cloudCallSeq++}`;
  const startedAt = Date.now();
  const inputFields = inputSummary(input);

  return new Promise((resolve, reject) => {
    if (!wx.cloud) {
      const error = new Error(`cloud.callFunction unavailable: ${label}`);
      console.error(error.message);
      log.error("cloud.call.unavailable", "cloud call unavailable", { traceId, name, action });
      reject(error);
      return;
    }

    log.info("cloud.call.start", "cloud call start", { traceId, name, action, input: inputFields });
    wx.cloud.callFunction({
      name,
      data: {
        action,
        input
      },
      success: (res) => {
        const sdkRequestID = res.requestID || "";
        const result = res.result as CloudResponse<T>;
        if (!result || !result.ok) {
          const code = result && result.error ? result.error.code : "CLOUD_FUNCTION_FAILED";
          const error = new Error(`cloud.callFunction failed: ${label} ${code}`) as CloudFunctionError;
          error.code = code;
          if (result?.error?.details != null) error.details = result.error.details;
          console.error(error.message, { input: inputFields, sdkRequestID });
          log.error("cloud.call.failed", "cloud call returned failure", {
            traceId,
            name,
            action,
            code,
            sdkRequestID,
            durationMs: Date.now() - startedAt,
            input: inputFields
          });
          reject(error);
          return;
        }

        log.info("cloud.call.ok", "cloud call ok", {
          traceId,
          name,
          action,
          sdkRequestID,
          durationMs: Date.now() - startedAt,
          hasData: result.data !== null
        });
        resolve(result.data as T);
      },
      fail: (error) => {
        const sdkRequestID = typeof error?.requestID === "string" ? error.requestID : "";
        const wrappedError = new Error(`cloud.callFunction transport failed: ${label}: ${error.errMsg || error.message || "UNKNOWN_TRANSPORT_ERROR"}`);
        console.error(wrappedError.message, { input: inputFields, sdkRequestID });
        log.error("cloud.call.transport_failed", "cloud call transport failed", {
          traceId,
          name,
          action,
          sdkRequestID,
          durationMs: Date.now() - startedAt,
          input: inputFields,
          errMsg: error.errMsg || error.message || ""
        });
        reject(wrappedError);
      }
    });
  });
}

module.exports = {
  callCloudFunction
};
