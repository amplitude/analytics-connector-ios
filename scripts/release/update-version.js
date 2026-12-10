const { readFile, writeFile } = require("node:fs/promises");
const { resolve } = require("node:path");

const manifests = ["Package.swift", "Package@swift-5.9.swift", "Package@swift-6.4.swift"];
const downloadVersion = /(https:\/\/github\.com\/amplitude\/analytics-connector-ios\/releases\/download\/v)[^/"\r\n]+(?=\/AnalyticsConnector\.xcframework\.zip")/g;

async function prepare(_pluginConfig, { cwd, nextRelease }) {
  const updates = [];

  for (const manifest of manifests) {
    const path = resolve(cwd, manifest);
    const source = await readFile(path, "utf8");
    const matches = [...source.matchAll(downloadVersion)].length;
    const updated = source.replace(downloadVersion, (_match, prefix) => prefix + nextRelease.version);

    if (matches !== 1 || updated === source) {
      throw new Error(manifest + ": expected exactly one XCFramework download URL to change");
    }

    updates.push({ path, updated });
  }

  for (const { path, updated } of updates) {
    await writeFile(path, updated, "utf8");
  }
}

module.exports = { prepare };
