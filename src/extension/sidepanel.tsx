import { render } from "preact";
import type { UserSettings } from "../settings/settings.js";
import { App, type AppDeps } from "../ui/app.js";
import { buildErrorReport, sendErrorReport } from "./error-report.js";
import { readCart, startOptimization } from "./runner.js";
import { loadSettings, saveSettings } from "./storage.js";

function reportError(error: unknown, settings: UserSettings, comment: string): Promise<void> {
  const report = buildErrorReport(
    error,
    settings,
    {
      extensionVersion: chrome.runtime.getManifest().version,
      userAgent: navigator.userAgent,
      language: chrome.i18n.getUILanguage(),
      now: new Date(),
    },
    comment,
  );
  return sendErrorReport(report);
}

const deps: AppDeps = {
  loadSettings,
  saveSettings,
  readCart,
  start: startOptimization,
  // Background tabs keep the side panel's cart tab in front.
  openTabs: (urls) => urls.forEach((url) => void chrome.tabs.create({ url, active: false })),
  reportError,
};

document.documentElement.lang = chrome.i18n.getUILanguage();
render(<App deps={deps} />, document.getElementById("app")!);
