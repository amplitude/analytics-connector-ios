import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { manifests } from "./manifests.mjs";
import { planRelease } from "./plan.mjs";

const workflowSha = "f".repeat(40);
const changelog = "## [1.0.0](https://github.com/amplitude/analytics-connector-ios/compare/v0.9.0...v1.0.0) (2026-01-01)\n\n* first\n";
const files = ["CHANGELOG.md", "Package.swift", "Package@swift-5.9.swift", "Package@swift-6.4.swift"];
const manifest = (version) =>
  '.binaryTarget(name: "AnalyticsConnectorFramework",\n    ' +
  `url: "https://github.com/amplitude/analytics-connector-ios/releases/download/v${version}/AnalyticsConnector.xcframework.zip",\n    ` +
  'checksum: "old"),\n';

async function fixture(t, messages) {
  const root = await mkdtemp(join(tmpdir(), "plan-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  await mkdir(repo);
  await writeFile(join(root, "gitconfig"), "");
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const git = (...args) => execFileSync("git", args, { cwd: repo, env }).toString().trim();
  git("init", "-q", "-b", "main");
  await writeFile(join(repo, "CHANGELOG.md"), changelog);
  for (const path of manifests) await writeFile(join(repo, path), manifest("1.0.0"));
  git("add", ".");
  git("commit", "-q", "-m", "chore(release): 1.0.0");
  git("tag", "v1.0.0");
  for (const message of messages) git("commit", "-q", "--allow-empty", "-m", message);
  return { repo, git, sourceSha: git("rev-parse", "HEAD") };
}

test("plans a patch release and applies the old release edits", async (t) => {
  const { repo, git, sourceSha } = await fixture(t, ["chore: tidy", "fix: drop empty events"]);
  const plan = await planRelease({ cwd: repo, sourceSha, workflowSha });

  assert.equal(plan.version, "1.0.1");
  assert.equal(plan.tag, "v1.0.1");
  assert.equal(plan.releaseType, "patch");
  assert.match(plan.notes, /^## \[1\.0\.1\]\(https:\/\/github\.com\/amplitude\/analytics-connector-ios\/compare\/v1\.0\.0\.\.\.v1\.0\.1\)/);
  assert.match(plan.notes, /### Bug Fixes\n\n\* drop empty events/);
  assert.equal(await readFile(join(repo, "CHANGELOG.md"), "utf8"), `${plan.notes.trim()}\n\n${changelog}`);
  for (const path of manifests) assert.equal(await readFile(join(repo, path), "utf8"), manifest("1.0.1"));
  git("add", "-A");
  assert.deepEqual(plan, {
    schemaVersion: 1,
    repositoryId: 454213947,
    sourceSha,
    prepareWorkflowSha: workflowSha,
    lane: "main",
    buildTreeSha: git("write-tree"),
    version: "1.0.1",
    tag: "v1.0.1",
    releaseType: "patch",
    notes: plan.notes,
    files,
  });
});

test("reads commit-analyzer options from release.config.js", async (t) => {
  const { repo, sourceSha } = await fixture(t, ["fix: rename option\n\nBREAKING: the old option is gone"]);
  const plan = await planRelease({ cwd: repo, sourceSha, workflowSha });
  assert.equal(plan.version, "2.0.0");
  assert.equal(plan.releaseType, "major");
});

test("returns no plan and edits nothing without releasable commits", async (t) => {
  const { repo, git, sourceSha } = await fixture(t, ["chore: tidy", "test: cover more"]);
  assert.equal(await planRelease({ cwd: repo, sourceSha, workflowSha }), null);
  assert.equal(git("status", "--porcelain"), "");
});

test("refuses a checkout that is not at the source SHA", async (t) => {
  const { repo, git } = await fixture(t, ["fix: one"]);
  await assert.rejects(planRelease({ cwd: repo, sourceSha: git("rev-parse", "HEAD~1"), workflowSha }), /not at the source SHA/);
});

test("stops when a merged release was never published", async (t) => {
  const { repo, git } = await fixture(t, ["fix: one"]);
  for (const path of manifests) await writeFile(join(repo, path), manifest("1.0.1"));
  git("commit", "-q", "-am", "chore(release): 1.0.1");
  git("commit", "-q", "--allow-empty", "-m", "feat: two");
  await assert.rejects(
    planRelease({ cwd: repo, sourceSha: git("rev-parse", "HEAD"), workflowSha }),
    /points at v1\.0\.1, but the last release tag is v1\.0\.0/,
  );
  assert.equal(git("status", "--porcelain"), "");
});
