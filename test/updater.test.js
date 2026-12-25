import { describe, expect, it, vi } from "vitest";
import {
  STARTUP_DELAY_MS,
  createUpdater,
  downloadProgressLabel,
  formatUpdateSize,
} from "../src/updater.js";

function fakeElement() {
  const listeners = {};
  return {
    hidden: true,
    disabled: false,
    textContent: "",
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    async click() {
      for (const fn of listeners.click || []) await fn({});
    },
  };
}

function makeUi() {
  const ids = {
    updateBar: fakeElement(),
    updateBarText: fakeElement(),
    updateBarBtn: fakeElement(),
    updateBarClose: fakeElement(),
    updateStatus: fakeElement(),
    updateCheck: fakeElement(),
    updateInstall: fakeElement(),
  };
  return { $: (id) => ids[id], ids };
}

function fakeUpdate(version = "0.8.1") {
  return {
    version,
    close: vi.fn().mockResolvedValue(),
    downloadAndInstall: vi.fn().mockResolvedValue(),
  };
}

async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

describe("update formatting", () => {
  it("formats sizes and download progress", () => {
    expect(formatUpdateSize(0)).toBe("0.0 MB");
    expect(formatUpdateSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatUpdateSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(downloadProgressLabel(0, 0)).toBe("Downloading update… 0.0 MB");
    expect(downloadProgressLabel(2.5 * 1024 * 1024, 10 * 1024 * 1024)).toBe(
      "Downloading update… 25% (2.5 MB of 10.0 MB)",
    );
    expect(downloadProgressLabel(12 * 1024 * 1024, 10 * 1024 * 1024)).toBe(
      "Downloading update… 100% (12.0 MB of 10.0 MB)",
    );
  });
});

describe("updater panel", () => {
  it("shows a note without controls outside the desktop app", async () => {
    const ui = makeUi();
    const loadApi = vi.fn();
    const schedule = vi.fn();
    const updater = createUpdater({
      $: ui.$,
      enabled: false,
      version: "0.8.0",
      loadApi,
      schedule,
    });

    expect(ui.ids.updateBar.hidden).toBe(true);
    expect(ui.ids.updateStatus.textContent).toMatch(/desktop app for Windows/);
    expect(ui.ids.updateCheck.hidden).toBe(true);
    expect(ui.ids.updateInstall.hidden).toBe(true);

    updater.start();
    await updater.checkNow();
    expect(schedule).not.toHaveBeenCalled();
    expect(loadApi).not.toHaveBeenCalled();
  });

  it("checks after startup and offers the newer version", async () => {
    const ui = makeUi();
    const update = fakeUpdate("0.8.1");
    const check = vi.fn().mockResolvedValue(update);
    const relaunch = vi.fn().mockResolvedValue();
    let scheduled = null;
    let scheduledDelay = 0;
    const toast = vi.fn();
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check, relaunch }),
      toast,
      schedule: (fn, ms) => {
        scheduled = fn;
        scheduledDelay = ms;
      },
    });

    expect(ui.ids.updateStatus.textContent).toBe("Not checked yet.");
    expect(ui.ids.updateCheck.hidden).toBe(false);
    expect(ui.ids.updateCheck.disabled).toBe(false);
    expect(ui.ids.updateInstall.hidden).toBe(true);

    updater.start();
    expect(scheduledDelay).toBe(STARTUP_DELAY_MS);
    scheduled();
    await settle();

    expect(check).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
    expect(ui.ids.updateBar.hidden).toBe(false);
    expect(ui.ids.updateBarText.textContent).toBe("Update v0.8.1 is available.");
    expect(ui.ids.updateBarBtn.hidden).toBe(false);
    expect(ui.ids.updateBarBtn.textContent).toBe("Install");
    expect(ui.ids.updateBarClose.hidden).toBe(false);
    expect(ui.ids.updateStatus.textContent).toBe("Version v0.8.1 is ready to install.");
    expect(ui.ids.updateCheck.hidden).toBe(false);
    expect(ui.ids.updateInstall.hidden).toBe(false);
    expect(ui.ids.updateInstall.disabled).toBe(false);
  });

  it("reports up to date on a manual check", async () => {
    const ui = makeUi();
    const check = vi.fn().mockResolvedValue(null);
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check, relaunch: vi.fn() }),
    });

    await ui.ids.updateCheck.click();
    await settle();

    expect(check).toHaveBeenCalledTimes(1);
    expect(ui.ids.updateStatus.textContent).toBe("LiteTuber v0.8.0 is up to date.");
    expect(ui.ids.updateBar.hidden).toBe(true);
    expect(ui.ids.updateCheck.hidden).toBe(false);
    expect(ui.ids.updateCheck.disabled).toBe(false);
    expect(ui.ids.updateCheck.textContent).toBe("Check for updates");
    expect(ui.ids.updateInstall.hidden).toBe(true);
  });

  it("keeps a silent startup failure out of the banner and toasts on a manual retry", async () => {
    const ui = makeUi();
    const check = vi.fn().mockRejectedValue(new Error("offline"));
    const toast = vi.fn();
    let scheduled = null;
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check, relaunch: vi.fn() }),
      toast,
      schedule: (fn) => {
        scheduled = fn;
      },
    });

    updater.start();
    scheduled();
    await settle();

    expect(ui.ids.updateBar.hidden).toBe(true);
    expect(ui.ids.updateStatus.textContent).toBe("Could not check for updates: offline");
    expect(ui.ids.updateCheck.disabled).toBe(false);
    expect(toast).not.toHaveBeenCalled();

    await ui.ids.updateCheck.click();
    await settle();

    expect(toast).toHaveBeenCalledWith("Could not check for updates");
    expect(ui.ids.updateStatus.textContent).toBe("Could not check for updates: offline");
  });

  it("shows download progress, installs, and relaunches", async () => {
    const ui = makeUi();
    const snapshots = [];
    const update = fakeUpdate("0.8.1");
    const relaunch = vi.fn().mockResolvedValue();
    update.downloadAndInstall.mockImplementation(async (onEvent) => {
      onEvent({ event: "Started", data: { contentLength: 10 * 1024 * 1024 } });
      snapshots.push({ bar: ui.ids.updateBarText.textContent, status: ui.ids.updateStatus.textContent });
      onEvent({ event: "Progress", data: { chunkLength: 2.5 * 1024 * 1024 } });
      snapshots.push({
        bar: ui.ids.updateBarText.textContent,
        status: ui.ids.updateStatus.textContent,
        barBtn: ui.ids.updateBarBtn.hidden,
        close: ui.ids.updateBarClose.hidden,
        check: ui.ids.updateCheck.hidden,
        install: ui.ids.updateInstall.hidden,
      });
      onEvent({ event: "Progress", data: { chunkLength: 2.5 * 1024 * 1024 } });
      onEvent({ event: "Finished" });
      snapshots.push({
        bar: ui.ids.updateBarText.textContent,
        status: ui.ids.updateStatus.textContent,
        barBtn: ui.ids.updateBarBtn.hidden,
        close: ui.ids.updateBarClose.hidden,
        check: ui.ids.updateCheck.hidden,
        install: ui.ids.updateInstall.hidden,
      });
    });
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check: vi.fn().mockResolvedValue(update), relaunch }),
    });

    await updater.checkNow();
    expect(ui.ids.updateBar.hidden).toBe(false);

    await updater.installUpdate();

    expect(snapshots[0]).toEqual({
      bar: "Downloading update… 0% (0.0 MB of 10.0 MB)",
      status: "Downloading update… 0% (0.0 MB of 10.0 MB)",
    });
    expect(snapshots[1]).toEqual({
      bar: "Downloading update… 25% (2.5 MB of 10.0 MB)",
      status: "Downloading update… 25% (2.5 MB of 10.0 MB)",
      barBtn: true,
      close: true,
      check: true,
      install: true,
    });
    expect(snapshots[2]).toEqual({
      bar: "Installing update… LiteTuber will restart.",
      status: "Installing update… LiteTuber will restart.",
      barBtn: true,
      close: true,
      check: true,
      install: true,
    });
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(update.close).toHaveBeenCalledTimes(1);
    expect(ui.ids.updateBarText.textContent).toBe(
      "Update installed. Reopen LiteTuber to use the new version.",
    );
    expect(ui.ids.updateStatus.textContent).toBe(
      "Update installed. Reopen LiteTuber to use the new version.",
    );
    expect(ui.ids.updateBarBtn.hidden).toBe(true);
    expect(ui.ids.updateBarClose.hidden).toBe(false);
    expect(ui.ids.updateCheck.hidden).toBe(true);
    expect(ui.ids.updateInstall.hidden).toBe(true);
  });

  it("shows an install failure and retries the check from the banner", async () => {
    const ui = makeUi();
    const first = fakeUpdate("0.8.1");
    first.downloadAndInstall.mockRejectedValue(new Error("download interrupted"));
    const second = fakeUpdate("0.8.1");
    const check = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check, relaunch: vi.fn() }),
    });

    await updater.checkNow();
    await updater.installUpdate();

    expect(ui.ids.updateBar.hidden).toBe(false);
    expect(ui.ids.updateBarText.textContent).toBe("Update failed: download interrupted");
    expect(ui.ids.updateStatus.textContent).toBe("Update failed: download interrupted");
    expect(ui.ids.updateBarBtn.hidden).toBe(false);
    expect(ui.ids.updateBarBtn.textContent).toBe("Try again");
    expect(ui.ids.updateBarClose.hidden).toBe(false);
    expect(ui.ids.updateCheck.hidden).toBe(false);
    expect(ui.ids.updateCheck.disabled).toBe(false);
    expect(ui.ids.updateInstall.hidden).toBe(true);

    await ui.ids.updateBarBtn.click();
    await settle();

    expect(first.close).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(2);
    expect(ui.ids.updateBarText.textContent).toBe("Update v0.8.1 is available.");
    expect(ui.ids.updateBarBtn.textContent).toBe("Install");
    expect(ui.ids.updateInstall.hidden).toBe(false);
    expect(ui.ids.updateInstall.disabled).toBe(false);
  });

  it("lets the banner be dismissed while keeping the Display install button", async () => {
    const ui = makeUi();
    const update = fakeUpdate("0.8.1");
    const check = vi.fn().mockResolvedValue(update);
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check, relaunch: vi.fn() }),
    });

    await updater.checkNow();
    expect(ui.ids.updateBar.hidden).toBe(false);

    await ui.ids.updateBarClose.click();
    expect(ui.ids.updateBar.hidden).toBe(true);
    expect(ui.ids.updateStatus.textContent).toBe("Version v0.8.1 is ready to install.");
    expect(ui.ids.updateInstall.hidden).toBe(false);
    expect(ui.ids.updateInstall.disabled).toBe(false);

    await ui.ids.updateCheck.click();
    await settle();
    expect(ui.ids.updateBar.hidden).toBe(false);
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("ignores a second check while the first is still running", async () => {
    const ui = makeUi();
    let resolveCheck;
    const check = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveCheck = resolve;
        }),
    );
    const updater = createUpdater({
      $: ui.$,
      enabled: true,
      version: "0.8.0",
      loadApi: async () => ({ check, relaunch: vi.fn() }),
    });

    const first = updater.checkNow();
    await settle();
    expect(ui.ids.updateCheck.disabled).toBe(true);
    expect(ui.ids.updateStatus.textContent).toBe("Checking for updates…");
    await updater.checkNow();
    expect(check).toHaveBeenCalledTimes(1);

    resolveCheck(null);
    await first;
    expect(ui.ids.updateStatus.textContent).toBe("LiteTuber v0.8.0 is up to date.");
  });
});
