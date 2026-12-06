const { createCloudLogger } = require("./logger");

const log = createCloudLogger("cloud.summary.entry", true);
const instanceId = `${process.pid}-${Date.now().toString(36)}`;
const elapsedMs = (startedAt) => {
  const [seconds, nanoseconds] = process.hrtime(startedAt);
  return seconds * 1000 + nanoseconds / 1e6;
};
const initStartedAt = process.hrtime();
const initTiming = {};
let initStage = "handler_load";
let main;

function initPhase(stage, measureName, work) {
  initStage = stage;
  log.info(`summary.init.${stage}.start`, "summary initialization phase start", { instanceId });
  const startedAt = process.hrtime();
  const value = work();
  initTiming[measureName] = elapsedMs(startedAt);
  log.info(`summary.init.${stage}.ok`, "summary initialization phase complete", {
    instanceId,
    [measureName]: initTiming[measureName]
  });
  return value;
}

try {
  const { createMain } = initPhase("handler_load", "handlerLoadMs", () => require("./handler"));
  const cloud = initPhase("sdk_require", "sdkRequireMs", () => require("wx-server-sdk"));
  initPhase("cloud_init", "cloudInitMs", () => cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV }));
  const db = initPhase("database_init", "databaseInitMs", () => cloud.database());

  const getTempFileUrls = async (fileIds) => {
    if (!fileIds.length || typeof cloud.getTempFileURL !== "function") {
      return {};
    }
    const result = await cloud.getTempFileURL({ fileList: fileIds });
    return (result.fileList || []).reduce((urls, item) => {
      if (item.fileID && item.tempFileURL) {
        urls[item.fileID] = item.tempFileURL;
      }
      return urls;
    }, {});
  };

  main = initPhase("handler_build", "handlerBuildMs", () => createMain({
    db,
    getWXContext: () => cloud.getWXContext(),
    enableLogs: true,
    getTempFileUrls
  }));
  log.info("summary.init.ready", "summary runtime initialization ready", {
    instanceId,
    ...initTiming,
    sdkSetupMs: elapsedMs(initStartedAt)
  });
} catch (error) {
  log.error("summary.init.failed", "summary runtime initialization failed", {
    instanceId,
    stage: initStage,
    elapsedMs: elapsedMs(initStartedAt),
    error
  });
  throw error;
}

let invocationSeq = 0;
let firstBusinessInvocationPending = true;
exports.main = async (event = {}, context = {}) => {
  const entryStartedAt = process.hrtime();
  const action = event.action || "ping";
  const invocation = ++invocationSeq;
  const firstBusinessInvocation = action !== "ping" && firstBusinessInvocationPending;
  if (action !== "ping") firstBusinessInvocationPending = false;
  const requestId = context.requestId || context.request_id || context.REQUEST_ID || null;
  const fields = { instanceId, invocation, requestId, action, firstBusinessInvocation };
  log.info("summary.entry.start", "summary invocation start", fields);
  const preBusinessMs = elapsedMs(entryStartedAt);
  const handlerStartedAt = process.hrtime();
  try {
    const result = await main(event, context);
    log.info("summary.entry.handler_settled", "summary handler settled; response pending", {
      ...fields,
      preBusinessMs,
      handlerMs: elapsedMs(handlerStartedAt),
      entryMs: elapsedMs(entryStartedAt),
      ok: Boolean(result && result.ok)
    });
    return result;
  } catch (error) {
    log.error("summary.entry.handler_failed", "summary handler rejected", {
      ...fields,
      handlerMs: elapsedMs(handlerStartedAt),
      entryMs: elapsedMs(entryStartedAt),
      error
    });
    throw error;
  }
};
