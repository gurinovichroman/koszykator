export type MessageKey = keyof typeof import("../extension/_locales/pl/messages.json");

/** UI text in the browser's language (pl, en or uk; pl otherwise). */
export function t(key: MessageKey, ...substitutions: string[]): string {
  return chrome.i18n.getMessage(key, substitutions);
}
