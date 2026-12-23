import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { finalize } from "./finalize.mjs";
import { assertBinaryTargets, manifests } from "./manifests.mjs";
import updateVersion from "./update-version.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const files = ["CHANGELOG.md", ...manifests];
const assets = [{ name: "AnalyticsConnector.xcframework.zip", sha256: "a".repeat(64) }];

// The repository's own release files, so a manifest edit that the patterns no longer match fails here first.
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "finalize-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [cwd, draftDir, assetsDir, outDir] = ["source", "draft", "assets", "out"].map((name) => join(dir, name));
  for (const file of files) await cp(join(root, file), join(cwd, file));
  await mkdir(assetsDir);
  await writeFile(join(assetsDir, "assets.json"), JSON.stringify(assets));
  const git = (...args) => execFileSync("git", args, { cwd }).toString().trim();
  git("init", "-q", "-b", "main");
  git("add", ".");
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  git(...identity, "commit", "-q", "-m", "source");
  const sourceSha = git("rev-parse", "HEAD");

  await updateVersion.prepare({}, { cwd, nextRelease: { version: "99.0.0" } });
  git("add", ".");
  const draft = { sourceSha, buildTreeSha: git("write-tree"), version: "99.0.0", tag: "v99.0.0", files };
  for (const file of files) await cp(join(cwd, file), join(draftDir, file));
  const savePlan = (plan) => writeFile(join(draftDir, "plan.json"), JSON.stringify(plan));
  await savePlan(draft);
  git("reset", "-q", "--hard");
  return { args: { cwd, draftDir, assetsDir, outDir }, draft, savePlan, git };
}

test("adds the checksum to every manifest and records the final tree", async (t) => {
  const { args, draft, git } = await fixture(t);
  const plan = await finalize(args);

  const { buildTreeSha, ...rest } = draft;
  assert.deepEqual(plan, { ...rest, preparedTreeSha: git("write-tree") });
  assert.notEqual(plan.preparedTreeSha, buildTreeSha);
  assert.deepEqual(JSON.parse(await readFile(join(args.outDir, "plan.json"), "utf8")), plan);
  assert.deepEqual(git("diff", "--name-only", buildTreeSha, plan.preparedTreeSha).split("\n"), manifests);
  for (const path of manifests) {
    const source = await readFile(join(args.outDir, path), "utf8");
    assertBinaryTargets(path, source, { tag: "v99.0.0", assets });
    assert.throws(() => assertBinaryTargets(path, source, { tag: "v98.0.0", assets }), /do not match/);
  }
  for (const file of files) {
    assert.equal(await readFile(join(args.outDir, file), "utf8"), await readFile(join(args.cwd, file), "utf8"));
  }
});

test("refuses edits that differ from the planned build tree", async (t) => {
  const { args } = await fixture(t);
  await writeFile(join(args.draftDir, "CHANGELOG.md"), "tampered");
  await assert.rejects(finalize(args), /differs from the planned build tree/);
});

test("refuses another source commit", async (t) => {
  const { args, draft, savePlan } = await fixture(t);
  await savePlan({ ...draft, sourceSha: "0".repeat(40) });
  await assert.rejects(finalize(args), /not at the source SHA/);
});

test("refuses a zip that the manifests do not name", async (t) => {
  const { args } = await fixture(t);
  await writeFile(join(args.assetsDir, "assets.json"), JSON.stringify([{ ...assets[0], name: "Other.zip" }]));
  await assert.rejects(finalize(args), /Package\.swift do not match the v99\.0\.0 zips/);
});

test("refuses a zip without a sha256", async (t) => {
  const { args } = await fixture(t);
  await writeFile(join(args.assetsDir, "assets.json"), JSON.stringify([{ ...assets[0], sha256: "" }]));
  await assert.rejects(finalize(args), /needs a sha256 for every zip/);
});
