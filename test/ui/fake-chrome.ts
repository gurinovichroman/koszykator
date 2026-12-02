import en from "../../src/extension/_locales/en/messages.json";
import pl from "../../src/extension/_locales/pl/messages.json";
import uk from "../../src/extension/_locales/uk/messages.json";

interface Message {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

const LOCALES: Record<string, Record<string, Message>> = { pl, en, uk };

/** chrome.i18n as Chrome fills it: $NAME$ placeholders map to $1…$9 substitutions. */
export function fakeChrome(locale: "pl" | "en" | "uk" = "pl") {
  const messages = LOCALES[locale]!;
  return {
    i18n: {
      getUILanguage: () => locale,
      getMessage: (key: string, substitutions: string[] = []) => {
        const m = messages[key];
        if (!m) return "";
        return m.message.replace(/\$([A-Za-z]+)\$/g, (_, name: string) => {
          const content = m.placeholders?.[name.toLowerCase()]?.content ?? "";
          return content.replace(/\$(\d)/g, (__, n: string) => substitutions[Number(n) - 1] ?? "");
        });
      },
    },
  };
}
