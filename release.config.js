module.exports = {
  "branches": ["main"],
  "plugins": [
    ["@semantic-release/commit-analyzer", {
      "preset": "angular",
      "parserOpts": {
        "noteKeywords": ["BREAKING CHANGE", "BREAKING CHANGES", "BREAKING"]
      }
    }],
    ["@semantic-release/release-notes-generator", {
      "preset": "angular",
    }],
    ["@semantic-release/changelog", {
      "changelogFile": "CHANGELOG.md"
    }],
    [
      "@semantic-release/github", {
        "assets": [
          { "path": ".build/artifacts/AnalyticsConnector.xcframework.zip" },
        ]
    }],
    "./scripts/release/update-version.js",
    ["@semantic-release/git", {
      "assets": ["CHANGELOG.md", "Package.swift", "Package@swift-5.9.swift", "Package@swift-6.4.swift"],
      "message": "chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}"
    }],
  ],
}
