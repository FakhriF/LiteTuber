# Windows builds & CI

Short answer: **the gaming PC is not needed for CI.** The Windows installer build should run on a
GitHub Actions Windows runner. The gaming PC is only needed once, for a smoke test after the
installer is built.

## Why it cannot be done from the Linux laptop

Tauri uses the native Windows toolchain:

- the MSVC linker,
- the Windows SDK,
- WebView2,
- NSIS/WiX for the installer.

Cross-compiling from Linux can be attempted, but it is not officially supported and fails easily. Do
not make it the main path.

## CI options

| Option | Needs the gaming PC? | Notes |
|---|---|---|
| GitHub Actions `windows-latest` | no | Simplest. Free for public repos; private repos use a monthly minute quota. |
| Gitea Actions + own runner | yes | The runner must run on Windows, so the gaming PC has to be on during the build. Only worth it if the repo must stay on Gitea. |
| Manual build on the gaming PC | yes | Needs Rust, Node, and Visual Studio Build Tools installed. No CI needed, but tedious and not reproducible. |

Recommendation: **mirror the repo to GitHub and use GitHub Actions for the Windows build.** Gitea/Tencent
can stay the primary remote for day-to-day code.

## Existing workflow

File: `.github/workflows/tauri.yml`. It:

- runs on `windows-latest` through `workflow_dispatch` or a `v*` tag,
- installs Node 22, stable Rust, and the Cargo cache,
- runs `npm ci`, `npm test`, `npm run build`, then `cargo test`,
- builds the NSIS installer with `tauri-action`; when the `TAURI_SIGNING_PRIVATE_KEY` secret is set,
  it also enables `bundle.createUpdaterArtifacts`, signs the installer (`.exe.sig`), and uploads
  `latest.json` to the release,
- packs `litetuber.exe` into `*-portable.zip` together with `README.txt`,
- uploads the `.exe` as the `litetuber-nsis` artifact and the ZIP as `litetuber-portable`,
- when triggered by a `v*` tag, creates the GitHub Release automatically, puts the installer in Assets,
  then attaches the portable ZIP to the same release.

The workflow uses npm explicitly (`tauriScript: npm run tauri`). The repo only keeps
`package-lock.json`; do not add `bun.lock`, `pnpm-lock.yaml`, or `yarn.lock`, because `tauri-action`
would pick that package manager and the Windows runner does not provide it.

## Creating a release

Releases are created automatically from a tag, so no manual upload is needed:

```bash
# replace X.Y.Z with the version to release, for example v0.3.0
git tag vX.Y.Z
git push origin vX.Y.Z
```

Gitea mirrors the tag to GitHub, then the **Tauri Windows** workflow runs, builds NSIS and the
portable ZIP, and creates the `LiteTuber vX.Y.Z` release containing `*-setup.exe` and
`*-portable.zip`. The Releases page can be downloaded without a GitHub account; Actions artifacts
remain as a fallback and require a login.

`workflow_dispatch` (the **Run workflow** button) only produces artifacts, it does not create a
release. Make sure the version in `package.json` and `src-tauri/tauri.conf.json` is bumped before
tagging.

The portable ZIP contains `LiteTuber.exe` and `README.txt`. Data is still stored in
`%APPDATA%\app.litetuber.desktop\`, same as the installer version, so the ZIP only removes the install
step. A true portable mode (data next to the `.exe`) does not exist yet because it changes how the
server finds its data folder.

## Auto-update signing

Since 0.8.0 the desktop app checks GitHub Releases for a newer version. The check reads the
`latest.json` release asset, and the updater only installs an installer whose minisign signature
matches the public key pinned in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`).

- A keypair was generated on the Linux laptop with
  `npx tauri signer generate -w ~/.tauri/litetuber-updater.key` (no password). The public key is in
  `src-tauri/tauri.conf.json`; the private key and `litetuber-updater.key.pub` are in
  `~/.tauri/`, outside the repo, with mode `600` on the private key. Back it up somewhere safe.
  Never commit the private key, attach it to a release, or paste it into chat.
- Add a GitHub Actions repository secret named `TAURI_SIGNING_PRIVATE_KEY` whose value is the full
  contents of `~/.tauri/litetuber-updater.key` (the one-line base64 text, not the path). Do this
  in GitHub **Settings → Secrets and variables → Actions → New repository secret**; the token
  available to the coding agent cannot create Actions secrets. If the key is regenerated with a
  password, also add `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The workflow passes both secrets to
  `tauri-action`.
- Without that secret the workflow still builds and publishes, but skips signing and warns
  `TAURI_SIGNING_PRIVATE_KEY secret is not set; building without updater artifacts and latest.json`.
  In that case the release has no `latest.json` or `*.exe.sig`, so clients cannot auto-update from
  it.
- The workflow enables `bundle.createUpdaterArtifacts` only when the secret is present, by passing
  `--config` with a small JSON file in `RUNNER_TEMP`. That keeps unsigned builds working.
- Do not generate a different key for a later release: the public key embedded in installed apps
  only accepts signatures from the matching private key. Rotating keys means shipping a new build
  with the new public key that users install manually once.
- `requireSignedVersion: true` makes the updater reject a manifest whose `version` differs from the
  version recorded inside the signature's trusted comment. `@tauri-apps/cli` 2.12.4 writes that
  version when signing; keep the CLI at 2.12.4 or newer.

Check after a tag release that has the secret:

1. On GitHub, confirm the release Assets include `latest.json` and
   `LiteTuber_<version>_x64-setup.exe.sig` next to `*-setup.exe`.
2. Install 0.8.0 manually once on the Windows PC. Versions 0.7.0 and older have no updater and
   cannot update themselves.
3. Open **Display → Updates**. It should settle on `LiteTuber v0.8.0 is up to date.` when the latest
   release is 0.8.0 and its `latest.json` is present.
4. To see an actual update, publish a higher version with the secret in place (for example 0.8.1),
   leave the old 0.8.0 app installed, and open it. After about 2.5 seconds a notice
   `Update v0.8.1 is available.` should appear above the tabs. Click **Install**, watch the download
   progress, let the app exit and the installer run passively, then confirm the app opens on the
   new version with settings and avatars in `%APPDATA%\app.litetuber.desktop\` still there. Refresh
   the OBS Browser Source to reconnect. If nothing appears, click **Check for updates** in
   **Display → Updates** to see the error.
5. Also check that the banner's `✕` dismisses it while the Display tab still offers **Install
   update**, and that the plain browser (`npm start`) and the OBS viewer show no update controls.

If 0.8.0 was released before the secret was added, auto-update starts working once the next higher
release is built with the secret: the endpoint always reads `latest.json` from the latest release,
so the old 0.8.0 app will find that manifest.

## Suggested workflow

1. Code is still written and tested on the Linux laptop:
   `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`.
2. Push to Gitea, then mirror to GitHub (the `github` remote).
3. Open **Actions → Tauri Windows → Run workflow** on GitHub, or create a `vX.Y.Z` tag for a public
   release.
4. Download the `litetuber-nsis` artifact (installer) or `litetuber-portable` (ZIP) from the run page.
5. Install it on the gaming PC once, then check:
   - the app opens and the local server runs,
   - camera/mic work,
   - the OBS Browser Source `http://127.0.0.1:8770/?ui=0` receives pose,
   - **Display → Updates** works (see [Auto-update signing](#auto-update-signing) for the full
     two-release update check).

The gaming PC does not need Node, Rust, or Visual Studio. It only has to be the test machine.

## Desktop build from the Linux laptop

The Tauri scaffold can be compiled on Linux to catch errors:

```bash
npm run build
npm run tauri build -- --debug --no-bundle
```

The result is a Linux binary at `src-tauri/target/debug/litetuber`. The Windows installer still has to
be built on Windows/CI because it uses NSIS and the MSVC toolchain.


## Signing notes

- Installers built by CI are **not Authenticode-signed**. Windows SmartScreen shows a warning until
  there is an Authenticode certificate. The updater's minisign signature is separate and does not
  remove SmartScreen.
- The updater signing key is required for auto-updates; see
  [Auto-update signing](#auto-update-signing) above.
- MSIX is not required for auto-updates. The Microsoft Store path uses MSIX; the Store re-signs the
  package after certification.
- Add Authenticode signing in CI later once a certificate is available; never put the certificate
  in the repo.
