import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(import.meta.dirname, "..");

async function loadStoreModule(tmpDir) {
  const outfile = path.join(tmpDir, "store.mjs");
  await build({
    entryPoints: [path.join(rootDir, "src", "store.ts")],
    bundle: true,
    outfile,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  return import(pathToFileURL(outfile).href);
}

test("CommandStore CRUD, builtin toggling, group collapse, and corrupt recovery", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "cmdhub-store-"));
  try {
    const { CommandStore } = await loadStoreModule(tmpDir);
    const dataDir = path.join(tmpDir, "data");
    const store = new CommandStore(dataDir);

    const initial = await store.load();
    assert.equal(initial.builtinCommands.length, 11);
    assert.deepEqual(initial.customCommands, []);
    assert.deepEqual(initial.hiddenBuiltinIds, []);

    const added = await store.saveCustomCommand({
      title: "生成周报",
      group: "custom",
      description: "整理本周工作",
      prompt: "帮我总结本周进展",
      actionType: "send_current",
    });
    assert.equal(added.customCommands.length, 1);
    const createdId = added.customCommands[0].id;
    assert.ok(createdId.startsWith("custom-"));

    const updated = await store.saveCustomCommand({
      id: createdId,
      title: "生成科研周报",
      group: "research",
      prompt: "总结本周实验进展",
      actionType: "send_new",
    });
    assert.equal(updated.customCommands.length, 1);
    assert.equal(updated.customCommands[0].title, "生成科研周报");
    assert.equal(updated.customCommands[0].group, "research");
    assert.equal(updated.customCommands[0].actionType, "send_new");

    await store.setBuiltinHidden("deep-review", true);
    const afterHide = await new CommandStore(dataDir).load();
    assert.deepEqual(afterHide.hiddenBuiltinIds, ["deep-review"]);
    assert.equal(afterHide.customCommands.length, 1);

    await store.setCollapsedGroups(["debug", "invalid-group"]);
    const afterCollapse = await new CommandStore(dataDir).load();
    assert.deepEqual(afterCollapse.collapsedGroups, ["debug"]);

    await store.resetBuiltins();
    await store.deleteCustomCommand(createdId);
    const afterCleanup = await new CommandStore(dataDir).load();
    assert.deepEqual(afterCleanup.hiddenBuiltinIds, []);
    assert.deepEqual(afterCleanup.customCommands, []);

    // Corrupt JSON recovery
    await writeFile(path.join(dataDir, "commands.json"), "{broken-json", "utf8");
    const recovered = await new CommandStore(dataDir).load();
    assert.equal(recovered.builtinCommands.length, 11);
    assert.deepEqual(recovered.customCommands, []);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
