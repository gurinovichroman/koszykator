import { render } from "preact";
import { App, type AppDeps } from "../ui/app.js";
import { readCart, startOptimization } from "./runner.js";
import { loadSettings, saveSettings } from "./storage.js";

const deps: AppDeps = {
  loadSettings,
  saveSettings,
  readCart,
  start: startOptimization,
  // Background tabs keep the side panel's cart tab in front.
  openTabs: (urls) => urls.forEach((url) => void chrome.tabs.create({ url, active: false })),
};

document.documentElement.lang = chrome.i18n.getUILanguage();
render(<App deps={deps} />, document.getElementById("app")!);
