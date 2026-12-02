# Releasing

Publishing a GitHub release publishes the package to npm. The release workflow lints, tests, builds, and checks the package first.

1. Update `version` in `package.json`, for example with `npm version patch`, and push the commit.
2. Create a GitHub release whose tag is that version with a `v` prefix, such as `v1.0.1`.
3. Mark the release as a prerelease to publish under the `next` tag instead of `latest`.

The workflow uses npm trusted publishing, so it needs no stored token. To set it up, open the package settings on npmjs.com and add a trusted publisher with this repository, the workflow file `release.yml`, and the environment `npm`.
