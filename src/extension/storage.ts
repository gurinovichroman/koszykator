import { todayInPoland } from "../domain/dates.js";
import { readSettings, type UserSettings } from "../settings/settings.js";

// storage.local, not storage.sync: sync would copy the settings to the user's Google account.
const KEY = "settings";

export async function loadSettings(): Promise<UserSettings> {
  const stored = await chrome.storage.local.get(KEY);
  return readSettings(stored[KEY], todayInPoland());
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: settings });
}
