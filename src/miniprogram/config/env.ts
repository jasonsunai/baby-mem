type AppEnv = "dev" | "prod";

const CLOUD_ENV_IDS: Record<AppEnv, string> = {
  dev: "",
  prod: ""
};

function getRuntimeEnv(): AppEnv {
  const envVersion = typeof __wxConfig === "object" ? __wxConfig.envVersion : "";
  return envVersion === "release" ? "prod" : "dev";
}

function getCloudEnvId(env: AppEnv): string {
  return CLOUD_ENV_IDS[env];
}

function isCloudEnvConfigured(env: AppEnv): boolean {
  return Boolean(getCloudEnvId(env));
}

module.exports = {
  getCloudEnvId,
  getRuntimeEnv,
  isCloudEnvConfigured
};
