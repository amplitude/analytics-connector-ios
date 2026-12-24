// The binaryTarget in each package manifest. SwiftPM's checksum of a zip is its sha256.
export const manifests = ["Package.swift", "Package@swift-5.9.swift", "Package@swift-6.4.swift"];

const binaryTarget =
  /(\.binaryTarget\(\s*name: "\w+",\s*url: "https:\/\/github\.com\/amplitude\/analytics-connector-ios\/releases\/download\/([^/"\s]+)\/([^/"\s]+)",\s*checksum: ")([^"\s]*)(")/g;

export function binaryTargets(source) {
  return [...source.matchAll(binaryTarget)].map(([, , tag, name, sha256]) => ({ name, tag, sha256 }));
}

export function withChecksums(source, assets) {
  return source.replace(binaryTarget, (match, before, _tag, name, _checksum, after) => {
    const asset = assets.find((item) => item.name === name);
    return asset ? `${before}${asset.sha256}${after}` : match;
  });
}

// The binaryTargets must be exactly the release's zips, at its tag and with their checksums.
export function assertBinaryTargets(path, source, { tag, assets }) {
  const actual = binaryTargets(source);
  const expected = assets.map(({ name, sha256 }) => ({ name, tag, sha256 }));
  const declared = source.split(".binaryTarget(").length - 1;
  if (declared !== expected.length || JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`The binaryTargets in ${path} do not match the ${tag} zips.`);
  }
}
