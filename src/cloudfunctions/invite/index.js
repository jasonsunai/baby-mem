const { createCloudLogger } = require("./logger");

const log = createCloudLogger("cloud.invite.entry", true);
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
  log.info(`invite.init.${stage}.start`, "invite initialization phase start", { instanceId });
  const startedAt = process.hrtime();
  const value = work();
  initTiming[measureName] = elapsedMs(startedAt);
  log.info(`invite.init.${stage}.ok`, "invite initialization phase complete", {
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


  main = initPhase("handler_build", "handlerBuildMs", () => createMain({
    db,
    getWXContext: () => cloud.getWXContext(),
    enableLogs: true
  }));
  log.info("invite.init.ready", "invite runtime initialization ready", {
    instanceId,
    ...initTiming,
    sdkSetupMs: elapsedMs(initStartedAt)
  });
} catch (error) {
  log.error("invite.init.failed", "invite runtime initialization failed", {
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
  log.info("invite.entry.start", "invite invocation start", fields);
  const preBusinessMs = elapsedMs(entryStartedAt);
  const handlerStartedAt = process.hrtime();
  try {
    const result = await main(event, context);
    log.info("invite.entry.handler_settled", "invite handler settled; response pending", {
      ...fields,
      preBusinessMs,
      handlerMs: elapsedMs(handlerStartedAt),
      entryMs: elapsedMs(entryStartedAt),
      ok: Boolean(result && result.ok)
    });
    return result;
  } catch (error) {
    log.error("invite.entry.handler_failed", "invite handler rejected", {
      ...fields,
      handlerMs: elapsedMs(handlerStartedAt),
      entryMs: elapsedMs(entryStartedAt),
      error
    });
    throw error;
  }
};
