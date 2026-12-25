// In-app updates for the Windows desktop build. The browser build has no
// update backend, so its panel only shows a short note.

export const STARTUP_DELAY_MS = 2500;
export const UPDATE_CHECK_TIMEOUT_MS = 15000;

export function formatUpdateSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function downloadProgressLabel(downloaded, total) {
  if (Number.isFinite(total) && total > 0) {
    const percent = Math.max(0, Math.min(100, Math.round((downloaded / total) * 100)));
    return `Downloading update… ${percent}% (${formatUpdateSize(downloaded)} of ${formatUpdateSize(total)})`;
  }
  return `Downloading update… ${formatUpdateSize(downloaded)}`;
}

function shortenError(error) {
  const text = String(error?.message || error || "");
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

async function loadTauriUpdater() {
  const [{ check }, { relaunch }] = await Promise.all([
    import("@tauri-apps/plugin-updater"),
    import("@tauri-apps/plugin-process"),
  ]);
  return {
    check: () => check({ timeout: UPDATE_CHECK_TIMEOUT_MS }),
    relaunch: () => relaunch(),
  };
}

// Drives the update banner at the top of the panel and the Updates section
// in the Display tab. Tauri's updater checks the signed latest.json on GitHub
// Releases and verifies the minisign signature before installing anything.
export function createUpdater({
  $,
  enabled = false,
  version = "",
  loadApi = loadTauriUpdater,
  toast = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  startupDelay = STARTUP_DELAY_MS,
}) {
  const els = {
    bar: $("updateBar"),
    barText: $("updateBarText"),
    barBtn: $("updateBarBtn"),
    barClose: $("updateBarClose"),
    status: $("updateStatus"),
    check: $("updateCheck"),
    install: $("updateInstall"),
  };

  // unsupported | idle | checking | current | available | downloading |
  // installing | installed | error-check | error-install
  let phase = enabled ? "idle" : "unsupported";
  let api = null;
  let update = null;
  let barHidden = false;
  let errorText = "";
  let downloaded = 0;
  let contentLength = 0;

  async function closeUpdate() {
    const old = update;
    update = null;
    if (old && typeof old.close === "function") {
      try {
        await old.close();
      } catch {
        /* already released */
      }
    }
  }

  function downloadLabel() {
    return downloadProgressLabel(downloaded, contentLength);
  }

  function render() {
    const busy = phase === "checking" || phase === "downloading" || phase === "installing";
    const available = phase === "available";
    let bar = false;
    let barText = "";
    let barAction = "";
    let barActionLabel = "";
    let close = false;
    let status = "";
    let showCheck = false;
    let checkDisabled = false;
    let checkLabel = "Check for updates";
    let showInstall = false;

    switch (phase) {
      case "unsupported":
        status = "Automatic updates are available in the LiteTuber desktop app for Windows.";
        break;
      case "idle":
        status = "Not checked yet.";
        showCheck = true;
        break;
      case "checking":
        status = "Checking for updates…";
        showCheck = true;
        checkDisabled = true;
        checkLabel = "Checking…";
        break;
      case "current":
        status = version ? `LiteTuber v${version} is up to date.` : "LiteTuber is up to date.";
        showCheck = true;
        break;
      case "available":
        bar = !barHidden;
        barText = `Update v${update.version} is available.`;
        barAction = "install";
        barActionLabel = "Install";
        close = true;
        status = `Version v${update.version} is ready to install.`;
        showCheck = true;
        showInstall = true;
        break;
      case "downloading":
        bar = true;
        barText = downloadLabel();
        status = downloadLabel();
        break;
      case "installing":
        bar = true;
        barText = "Installing update… LiteTuber will restart.";
        status = "Installing update… LiteTuber will restart.";
        break;
      case "installed":
        bar = true;
        barText = "Update installed. Reopen LiteTuber to use the new version.";
        status = "Update installed. Reopen LiteTuber to use the new version.";
        close = true;
        break;
      case "error-check":
        status = errorText
          ? `Could not check for updates: ${errorText}`
          : "Could not check for updates. Check your connection and try again.";
        showCheck = true;
        break;
      case "error-install":
        bar = !barHidden;
        barText = errorText ? `Update failed: ${errorText}` : "Update failed. Try again.";
        barAction = "retry";
        barActionLabel = "Try again";
        close = true;
        status = barText;
        showCheck = true;
        break;
    }

    if (els.bar) els.bar.hidden = !bar;
    if (els.barText) els.barText.textContent = barText;
    if (els.barBtn) {
      els.barBtn.hidden = !barAction || busy;
      els.barBtn.textContent = barActionLabel;
    }
    if (els.barClose) els.barClose.hidden = !close;
    if (els.status) els.status.textContent = status;
    if (els.check) {
      els.check.hidden = !showCheck;
      els.check.disabled = checkDisabled;
      els.check.textContent = checkLabel;
    }
    if (els.install) {
      els.install.hidden = !showInstall;
      els.install.disabled = !available;
    }
  }

  async function checkNow({ silent = false } = {}) {
    if (!enabled || ["checking", "downloading", "installing"].includes(phase)) return;
    await closeUpdate();
    errorText = "";
    downloaded = 0;
    contentLength = 0;
    phase = "checking";
    render();

    try {
      if (!api) api = await loadApi();
      const found = await api.check();
      if (!enabled) return;
      if (found) {
        update = found;
        phase = "available";
        barHidden = false;
      } else {
        phase = "current";
      }
    } catch (error) {
      await closeUpdate();
      errorText = shortenError(error);
      phase = "error-check";
      if (!silent) toast("Could not check for updates");
    }
    render();
  }

  async function installUpdate() {
    if (!enabled || !update || phase !== "available") return;
    const pending = update;
    phase = "downloading";
    barHidden = false;
    errorText = "";
    downloaded = 0;
    contentLength = 0;
    render();

    try {
      await pending.downloadAndInstall((event) => {
        if (!event || typeof event.event !== "string") return;
        if (event.event === "Started") {
          downloaded = 0;
          contentLength = Number(event.data?.contentLength) || 0;
          phase = "downloading";
        } else if (event.event === "Progress") {
          downloaded += Number(event.data?.chunkLength) || 0;
          phase = "downloading";
        } else if (event.event === "Finished") {
          phase = "installing";
        }
        render();
      });
      // Windows exits the app while the NSIS installer runs and the installer
      // starts the new version again. This part is for other desktop targets.
      await closeUpdate();
      phase = "installed";
      render();
      if (api?.relaunch) {
        try {
          await api.relaunch();
        } catch {
          /* the status above already tells the user to reopen the app */
        }
      }
    } catch (error) {
      await closeUpdate();
      errorText = shortenError(error);
      phase = "error-install";
      barHidden = false;
      render();
    }
  }

  function onBarAction() {
    if (phase === "available") {
      void installUpdate();
    } else if (phase === "error-install") {
      void checkNow();
    }
  }

  function dismissBar() {
    if (!["available", "error-install", "installed"].includes(phase)) return;
    barHidden = true;
    render();
  }

  els.barBtn?.addEventListener("click", onBarAction);
  els.barClose?.addEventListener("click", dismissBar);
  els.check?.addEventListener("click", () => {
    void checkNow();
  });
  els.install?.addEventListener("click", () => {
    void installUpdate();
  });
  render();

  function start() {
    if (!enabled) return;
    schedule(() => {
      void checkNow({ silent: true });
    }, startupDelay);
  }

  return { start, checkNow, installUpdate };
}
