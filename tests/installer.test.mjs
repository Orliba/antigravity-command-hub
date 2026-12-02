import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const rootDir = path.resolve(import.meta.dirname, "..");
const installerPath = path.join(rootDir, "bin", "install.mjs");

test("bin/install.mjs installs and uninstalls cleanly into a target directory", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "cmdhub-install-"));
  const targetDir = path.join(tmpDir, "command-hub");
  try {
    await execFileAsync(process.execPath, [
      installerPath,
      `--target=${targetDir}`,
    ]);

    const pluginJson = JSON.parse(
      await readFile(path.join(targetDir, "plugin.json"), "utf8"),
    );
    assert.equal(pluginJson.name, "command-hub");

    for (const rel of [
      "mcp_config.json",
      path.join("assets", "logo.svg"),
      path.join("rules", "AGENTS.md"),
      path.join("skills", "command-hub", "SKILL.md"),
      path.join("skills", "hub", "SKILL.md"),
      path.join("dist", "server.mjs"),
      path.join("dist", "app.html"),
      path.join("dist", "clean-handoff-cli.mjs"),
    ]) {
      const s = await stat(path.join(targetDir, rel));
      assert.ok(s.size > 0, `${rel} should be non-empty`);
    }

    await execFileAsync(process.execPath, [
      installerPath,
      "--uninstall",
      `--target=${targetDir}`,
    ]);

    await assert.rejects(() => stat(targetDir));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
