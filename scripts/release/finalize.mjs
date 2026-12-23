import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { assertBinaryTargets, manifests, withChecksums } from "./manifests.mjs";

const exec = promisify(execFile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// The zip's checksum is part of the release commit, so its tree is only known after the build. Apply the planned
// edits to a clean source checkout, add the checksum, and record the tree that the release PR must have.
export async function finalize({ cwd, draftDir, assetsDir, outDir }) {
  const git = async (...args) => (await exec("git", args, { cwd })).stdout.trim();
  const { buildTreeSha, ...draft } = JSON.parse(await readFile(join(draftDir, "plan.json"), "utf8"));
  const assets = JSON.parse(await readFile(join(assetsDir, "assets.json"), "utf8"));
  assert(assets.every(({ sha256 }) => /^[0-9a-f]{64}$/.test(sha256)), "assets.json needs a sha256 for every zip.");
  assert((await git("rev-parse", "HEAD")) === draft.sourceSha, "The checkout is not at the source SHA.");
  assert((await git("status", "--porcelain")) === "", "Expected a clean source checkout.");

  for (const file of draft.files) await copyFile(join(draftDir, file), join(cwd, file));
  await git("add", "--", ...draft.files);
  const buildTree = await git("write-tree");
  assert(buildTree === buildTreeSha, `Edited tree ${buildTree} differs from the planned build tree ${buildTreeSha}.`);

  for (const path of manifests) {
    const source = withChecksums(await readFile(join(cwd, path), "utf8"), assets);
    assertBinaryTargets(path, source, { tag: draft.tag, assets });
    await writeFile(join(cwd, path), source);
  }
  await git("add", "--", ...manifests);
  const plan = { ...draft, preparedTreeSha: await git("write-tree") };

  for (const file of plan.files) {
    await mkdir(dirname(join(outDir, file)), { recursive: true });
    await copyFile(join(cwd, file), join(outDir, file));
  }
  await writeFile(join(outDir, "plan.json"), `${JSON.stringify(plan, null, 2)}\n`);
  return plan;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { draft: { type: "string" }, assets: { type: "string" }, out: { type: "string" } },
  });
  try {
    assert(values.draft && values.assets && values.out, "Usage: finalize.mjs --draft DIR --assets DIR --out DIR");
    const plan = await finalize({
      cwd: process.cwd(), draftDir: values.draft, assetsDir: values.assets, outDir: resolve(values.out),
    });
    console.log(`Release ${plan.tag}, tree ${plan.preparedTreeSha}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
