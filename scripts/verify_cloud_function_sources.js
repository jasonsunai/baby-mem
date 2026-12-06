#!/usr/bin/env node

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const defaultFunctions = fs.readdirSync(path.join(root, "src", "cloudfunctions"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(root, "src", "cloudfunctions", entry.name, "index.js")))
  .map((entry) => entry.name)
  .sort();

function usage() {
  console.log(`Usage: node scripts/verify_cloud_function_sources.js --env <env-id> [options]

Options:
  --env, -e       Cloud environment ID (required)
  --functions     Space-separated function names, default: all local cloud functions
  --project       Local mini program project directory, default: ${root}
  --cli           WeChat DevTools CLI path, default: $WECHAT_DEVTOOLS_CLI or detected CLI
  --help, -h      Show this help

Read-only: downloads cloud function source to a temporary directory and compares
local runtime JS files, package dependency/runtime metadata, and lock file. Never uploads or deploys.
`);
}

function parseArgs(argv) {
  const options = { functions: defaultFunctions.slice(), project: root };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    }
    if (["--env", "-e", "--functions", "--project", "--cli"].includes(arg)) {
      const value = argv[index + 1];
      if (!value) throw new Error(`Missing value for ${arg}`);
      index += 1;
      if (arg === "--env" || arg === "-e") options.env = value;
      else if (arg === "--functions") options.functions = value.split(/[ ,]+/).filter(Boolean);
      else if (arg === "--project") options.project = path.resolve(value);
      else options.cli = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.env) throw new Error("--env is required");
  if (!options.functions.length) throw new Error("At least one function is required");
  return options;
}

function resolveCli(explicit) {
  const candidates = [
    explicit,
    process.env.WECHAT_DEVTOOLS_CLI,
    "/Applications/wechatwebdevtools.app/Contents/MacOS/cli",
    "cli"
  ].filter(Boolean);
  const detected = candidates.find((candidate) => candidate === "cli" || fs.existsSync(candidate));
  if (!detected) throw new Error("WECHAT_DEVTOOLS_CLI_NOT_FOUND: pass --cli or set WECHAT_DEVTOOLS_CLI");
  return detected;
}

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function packageMetadata(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const packageJson = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return {
    name: packageJson.name,
    version: packageJson.version,
    main: packageJson.main,
    dependencies: packageJson.dependencies,
    optionalDependencies: packageJson.optionalDependencies,
    engines: packageJson.engines,
    runtime: packageJson.runtime
  };
}

function metadataHash(metadata) {
  if (metadata === null) return null;
  const sorted = (value) => {
    if (Array.isArray(value)) return value.map(sorted);
    if (!value || typeof value !== "object") return value;
    return Object.keys(value).sort().reduce((result, key) => {
      result[key] = sorted(value[key]);
      return result;
    }, {});
  };
  return crypto.createHash("sha256").update(JSON.stringify(sorted(metadata))).digest("hex");
}

function runtimeFiles(directory) {
  const files = [];
  function visit(current, relative = "") {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const nextRelative = path.join(relative, entry.name);
      if (entry.isDirectory()) visit(path.join(current, entry.name), nextRelative);
      else if (entry.isFile() && (entry.name.endsWith(".js") || (relative === "" && entry.name === "package-lock.json"))) {
        files.push(nextRelative);
      }
    }
  }
  visit(directory);
  return files.sort();
}

function download(cli, project, env, name, targetPath) {
  const args = [
    "cloud", "functions", "download",
    "--env", env,
    "--name", name,
    "--path", targetPath,
    "--project", project
  ];
  execFileSync(cli, args, { stdio: "inherit" });
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const cli = resolveCli(options.cli);
  if (!fs.existsSync(options.project)) throw new Error(`LOCAL_PROJECT_NOT_FOUND: ${options.project}`);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "baby-mem-cloud-functions-"));
  let mismatch = false;
  try {
    for (const name of options.functions) {
      const localDir = path.join(options.project, "src", "cloudfunctions", name);
      const remoteDir = path.join(tempRoot, name);
      fs.mkdirSync(remoteDir, { recursive: true });
      if (!fs.existsSync(path.join(localDir, "index.js"))) throw new Error(`LOCAL_FUNCTION_NOT_FOUND: ${name}`);

      download(cli, options.project, options.env, name, remoteDir);
      const localFiles = runtimeFiles(localDir);
      const remoteFiles = runtimeFiles(remoteDir);
      const fileNames = Array.from(new Set([...localFiles, ...remoteFiles])).sort();
      const files = fileNames.map((file) => {
        const localSha256 = localFiles.includes(file) ? sha256(path.join(localDir, file)) : null;
        const cloudSha256 = remoteFiles.includes(file) ? sha256(path.join(remoteDir, file)) : null;
        return { file, localSha256, cloudSha256, match: localSha256 !== null && localSha256 === cloudSha256 };
      });
      const localPackageMetadataSha256 = metadataHash(packageMetadata(path.join(localDir, "package.json")));
      const cloudPackageMetadataSha256 = metadataHash(packageMetadata(path.join(remoteDir, "package.json")));
      const packageMetadataMatch = localPackageMetadataSha256 !== null && localPackageMetadataSha256 === cloudPackageMetadataSha256;
      const match = files.every((file) => file.match) && packageMetadataMatch;
      mismatch = mismatch || !match;
      console.log(JSON.stringify({
        functionName: name,
        files,
        localPackageMetadataSha256,
        cloudPackageMetadataSha256,
        packageMetadataMatch,
        match
      }));
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  if (mismatch) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
}
