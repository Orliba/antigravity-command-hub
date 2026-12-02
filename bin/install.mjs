#!/usr/bin/env node
import { cp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");

function parseCli(argv) {
  let uninstall = false;
  let targetDir = path.join(
    os.homedir(),
    ".gemini",
    "config",
    "plugins",
    "command-hub",
  );

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--uninstall" || arg === "uninstall") {
      uninstall = true;
    } else if (arg.startsWith("--target=")) {
      targetDir = path.resolve(arg.slice("--target=".length));
    } else if (arg === "--target" && argv[i + 1]) {
      targetDir = path.resolve(argv[++i]);
    }
  }

  return { uninstall, targetDir };
}

async function install(targetDir) {
  await mkdir(path.join(targetDir, "dist"), { recursive: true });
  await mkdir(path.join(targetDir, "assets"), { recursive: true });
  await mkdir(path.join(targetDir, "skills", "command-hub"), {
    recursive: true,
  });
  await mkdir(path.join(targetDir, "skills", "hub"), {
    recursive: true,
  });
  await mkdir(path.join(targetDir, "rules"), { recursive: true });

  const copies = [
    ["plugin.json", "plugin.json"],
    ["mcp_config.json", "mcp_config.json"],
    [path.join("assets", "logo.svg"), path.join("assets", "logo.svg")],
    [path.join("rules", "AGENTS.md"), path.join("rules", "AGENTS.md")],
    [
      path.join("skills", "command-hub", "SKILL.md"),
      path.join("skills", "command-hub", "SKILL.md"),
    ],
    [
      path.join("skills", "hub", "SKILL.md"),
      path.join("skills", "hub", "SKILL.md"),
    ],
    [path.join("dist", "server.mjs"), path.join("dist", "server.mjs")],
    [path.join("dist", "app.html"), path.join("dist", "app.html")],
    [
      path.join("dist", "clean-handoff-cli.mjs"),
      path.join("dist", "clean-handoff-cli.mjs"),
    ],
  ];

  for (const [srcRel, destRel] of copies) {
    await cp(path.join(pkgRoot, srcRel), path.join(targetDir, destRel), {
      force: true,
    });
  }

  console.log(`Installed antigravity-command-hub to: ${targetDir}`);
  console.log("");
  console.log("Next steps:");
  console.log("  1. Type /hub in any Antigravity chat to pop open the Command Hub panel.");
  console.log('  2. Or open it from the right side pane "+" menu -> "快捷指令台".');
}

async function uninstall(targetDir) {
  await rm(targetDir, { recursive: true, force: true });
  console.log(`Removed command-hub plugin from: ${targetDir}`);
}

async function main() {
  const { uninstall: shouldUninstall, targetDir } = parseCli(
    process.argv.slice(2),
  );
  if (shouldUninstall) {
    await uninstall(targetDir);
  } else {
    await install(targetDir);
  }
}

main().catch((err) => {
  console.error("antigravity-command-hub installer failed:", err);
  process.exit(1);
});
