import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

async function main() {
  await mkdir(distDir, { recursive: true });

  const uiResult = await build({
    entryPoints: [path.join(rootDir, "src", "ui", "main.ts")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    minify: true,
  });

  const jsCode = uiResult.outputFiles[0].text;
  const cssCode = await readFile(
    path.join(rootDir, "src", "ui", "styles.css"),
    "utf8",
  );
  const template = await readFile(
    path.join(rootDir, "src", "ui", "template.html"),
    "utf8",
  );

  const safeJs = jsCode.replace(/<\/script>/gi, "<\\/script>");
  const html = template
    .replace("/*__INLINE_CSS__*/", () => cssCode)
    .replace("/*__INLINE_JS__*/", () => safeJs);

  const htmlOutPath = path.join(distDir, "app.html");
  await writeFile(htmlOutPath, html, "utf8");

  const serverOutPath = path.join(distDir, "server.mjs");
  await build({
    entryPoints: [path.join(rootDir, "src", "server.ts")],
    bundle: true,
    outfile: serverOutPath,
    format: "esm",
    platform: "node",
    target: "node20",
    minify: false,
    banner: {
      js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
    },
  });

  const cliOutPath = path.join(distDir, "clean-handoff-cli.mjs");
  await build({
    entryPoints: [path.join(rootDir, "src", "clean-handoff-cli.ts")],
    bundle: true,
    outfile: cliOutPath,
    format: "esm",
    platform: "node",
    target: "node20",
    minify: false,
  });

  const htmlStat = await stat(htmlOutPath);
  const serverStat = await stat(serverOutPath);
  const cliStat = await stat(cliOutPath);
  console.log(
    `Built dist/app.html (${htmlStat.size} bytes), dist/server.mjs (${serverStat.size} bytes), and dist/clean-handoff-cli.mjs (${cliStat.size} bytes)`,
  );
}

main().catch((err) => {
  console.error("Build failed:", err);
  process.exit(1);
});
