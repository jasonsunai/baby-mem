const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const verifier = path.resolve(__dirname, "../scripts/verify_cloud_function_sources.js");

test("cloud source verifier detects missing, changed and extra runtime files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "baby-mem-source-check-"));
  const local = path.join(root, "project", "src", "cloudfunctions", "auth");
  const cloud = path.join(root, "cloud");
  const cli = path.join(root, "fake-cli.js");
  try {
    fs.mkdirSync(local, { recursive: true });
    fs.mkdirSync(cloud, { recursive: true });
    for (const name of ["index.js", "handler.js", "logger.js"]) {
      fs.writeFileSync(path.join(local, name), `module.exports = '${name}';\n`);
    }
    fs.writeFileSync(path.join(local, "package.json"), '{"dependencies":{"wx-server-sdk":"latest"}}\n');
    fs.writeFileSync(path.join(local, "package-lock.json"), '{"lockfileVersion":3}\n');
    fs.cpSync(local, cloud, { recursive: true });
    fs.writeFileSync(cli, `#!/usr/bin/env node\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst args = process.argv.slice(2);\nfs.cpSync(${JSON.stringify(cloud)}, args[args.indexOf('--path') + 1], { recursive: true });\n`);
    fs.chmodSync(cli, 0o755);
    const args = [verifier, "--env", "test", "--functions", "auth", "--project", path.join(root, "project"), "--cli", cli];
    const run = () => {
      const result = spawnSync(process.execPath, args, { encoding: "utf8" });
      assert.equal(result.error, undefined);
      return { status: result.status, report: JSON.parse(result.stdout.trim()) };
    };

    const matching = run();
    assert.equal(matching.status, 0);
    assert.equal(matching.report.match, true);
    assert.ok(matching.report.files.some((file) => file.file === "handler.js" && file.match));

    fs.rmSync(path.join(cloud, "handler.js"));
    const missing = run();
    assert.equal(missing.status, 1);
    assert.ok(missing.report.files.some((file) => file.file === "handler.js" && file.cloudSha256 === null));

    fs.writeFileSync(path.join(cloud, "handler.js"), "changed\n");
    const changed = run();
    assert.equal(changed.status, 1);
    assert.ok(changed.report.files.some((file) => file.file === "handler.js" && !file.match));

    fs.cpSync(local, cloud, { recursive: true });
    fs.writeFileSync(path.join(cloud, "extra.js"), "unexpected\n");
    const extra = run();
    assert.equal(extra.status, 1);
    assert.ok(extra.report.files.some((file) => file.file === "extra.js" && file.localSha256 === null));

    fs.rmSync(path.join(cloud, "extra.js"));
    fs.writeFileSync(path.join(cloud, "package.json"), '{"dependencies":{"wx-server-sdk":"other"}}\n');
    const packageMismatch = run();
    assert.equal(packageMismatch.status, 1);
    assert.equal(packageMismatch.report.packageMetadataMatch, false);

    fs.cpSync(local, cloud, { recursive: true });
    fs.rmSync(path.join(cloud, "package-lock.json"));
    const lockMissing = run();
    assert.equal(lockMissing.status, 1);
    assert.ok(lockMissing.report.files.some((file) => file.file === "package-lock.json" && file.cloudSha256 === null));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
