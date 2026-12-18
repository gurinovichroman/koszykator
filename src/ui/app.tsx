import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { CurrentCart } from "../domain/types.js";
import type { OptimizeResult, Progress, Stage } from "../pipeline/optimize.js";
import { DEFAULT_SETTINGS, type UserSettings } from "../settings/settings.js";
import { CartLines, type CartState } from "./cart-lines.js";
import { NoOffersError } from "../pipeline/optimize.js";
import { errorMessage, isReportable } from "./errors.js";
import { t, type MessageKey } from "./i18n.js";
import { Icon, type IconName } from "./icons.js";
import { ReportButton } from "./report-button.js";
import { ResultView } from "./result-view.js";
import { SettingsForm } from "./settings-form.js";

/** What the panel needs from the browser; injected so the UI can be tested without Chrome. */
export interface AppDeps {
  loadSettings(): Promise<UserSettings>;
  saveSettings(settings: UserSettings): Promise<void>;
  /** The cart in the active tab, for choosing which lines to pin (F2). */
  readCart(): Promise<CurrentCart>;
  start(settings: UserSettings, onProgress: (progress: Progress) => void): { done: Promise<OptimizeResult>; stop(): void };
  /** Opens offer pages in background tabs (F10). */
  openTabs(urls: readonly string[]): void;
  /** Sends the developer a report of `error`; rejects when the report server did not keep it. */
  reportError(error: unknown, settings: UserSettings, comment: string): Promise<void>;
}

type Note = "stopped" | "saved" | "noOffers";

type Screen =
  | {
      readonly kind: "settings";
      readonly note: Note | null;
      /** The cart line a "noOffers" note is about, when known. */
      readonly item?: string | undefined;
    }
  | { readonly kind: "running"; readonly progress: Progress; readonly stop: () => void }
  | { readonly kind: "result"; readonly result: OptimizeResult }
  | { readonly kind: "error"; readonly message: MessageKey; readonly error: unknown };

const STAGES: readonly { readonly stage: Stage; readonly label: MessageKey }[] = [
  { stage: "cart", label: "stageCart" },
  { stage: "offers", label: "stageOffers" },
  { stage: "recheck", label: "stageRecheck" },
];

/** How loud an error is: a stop by Allegro, a stop for honest prices, or a plain hint. */
const ERROR_TONE: Partial<Record<MessageKey, { readonly tone: string; readonly icon: IconName }>> = {
  errorBlocked: { tone: "important", icon: "shieldAlert" },
  errorFormat: { tone: "honest", icon: "alertTriangle" },
  errorDeliveryRule: { tone: "honest", icon: "alertTriangle" },
};

const SAVED_NOTE_MS = 1600;

export function App({ deps }: { deps: AppDeps }) {
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [screen, setScreen] = useState<Screen>({ kind: "settings", note: null });
  const [cart, setCart] = useState<CartState>({ kind: "loading" });
  const alive = useRef(true);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>();
  const reloadCart = useCallback(() => {
    setCart({ kind: "loading" });
    deps.readCart().then(
      (c) => alive.current && setCart({ kind: "ready", cart: c }),
      (e: unknown) => alive.current && setCart({ kind: "error", message: errorMessage(e), error: e }),
    );
  }, [deps]);
  useEffect(() => {
    // Unreadable storage must not leave the panel on "loading" for good.
    void deps.loadSettings().then(setSettings, () => setSettings(DEFAULT_SETTINGS));
    reloadCart();
    return () => {
      alive.current = false;
      clearTimeout(savedTimer.current);
    };
  }, [deps, reloadCart]);

  if (!settings) return <p class="muted" style={{ padding: "12px" }}>{t("loading")}</p>;

  const changeSettings = (next: UserSettings) => {
    setSettings(next);
    void deps.saveSettings(next).then(() => {
      if (!alive.current) return;
      setScreen((s) => (s.kind === "settings" ? { kind: "settings", note: "saved" } : s));
      clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(
        () => alive.current && setScreen((s) => (s.kind === "settings" && s.note === "saved" ? { kind: "settings", note: null } : s)),
        SAVED_NOTE_MS,
      );
    });
  };

  const optimize = () => {
    const run = deps.start(settings, (progress) => {
      if (alive.current) setScreen({ kind: "running", progress, stop: run.stop });
    });
    setScreen({ kind: "running", progress: { stage: "cart", requests: 0 }, stop: run.stop });
    run.done.then(
      (result) => alive.current && setScreen({ kind: "result", result }),
      (e: unknown) => {
        if (!alive.current) return;
        if (e instanceof Error && e.name === "StoppedError") return setScreen({ kind: "settings", note: "stopped" });
        const message = errorMessage(e);
        // Too strict filters are not a failure: the fix is on the settings screen.
        if (message === "noOffers") return setScreen({ kind: "settings", note: "noOffers", item: e instanceof NoOffersError ? e.itemName : undefined });
        setScreen({ kind: "error", message, error: e });
      },
    );
  };
  const toSettings = () => setScreen({ kind: "settings", note: null });

  switch (screen.kind) {
    case "running": {
      const current = STAGES.findIndex((s) => s.stage === screen.progress.stage);
      return (
        <Frame>
          <div class="screen-body">
            <section class="card">
              <h1 class="card-title">{t("runningTitle")}</h1>
              <p class="card-hint">{t("runningHint")}</p>
              <div class="progress-track" role="progressbar" aria-label={t("runningTitle")}>
                <div class="progress-runner" />
              </div>
              <ol class="stages">
                {STAGES.map((s, i) => {
                  const state = i < current ? "done" : i === current ? "current" : "todo";
                  return (
                    <li key={s.stage} class={state} aria-current={state === "current" ? "step" : undefined}>
                      <span class="stage-dot">
                        <Icon name={state === "done" ? "check" : state === "current" ? "loader" : "circle"} class="sm" />
                      </span>
                      <span>{t(s.label)}</span>
                    </li>
                  );
                })}
              </ol>
              <p class="counter small num" role="status">
                {t("requestsMade", String(screen.progress.requests))}
              </p>
            </section>
          </div>
          <div class="screen-foot">
            <button type="button" class="btn block" onClick={screen.stop}>
              {t("stop")}
            </button>
          </div>
        </Frame>
      );
    }
    case "result":
      return (
        <Frame>
          <ResultView
            result={screen.result}
            readCart={deps.readCart}
            openTabs={deps.openTabs}
            onBack={() => {
              // The user may have changed the cart while applying a plan.
              toSettings();
              reloadCart();
            }}
          />
        </Frame>
      );
    case "error": {
      const tone = ERROR_TONE[screen.message] ?? { tone: "neutral", icon: "info" as const };
      return (
        <Frame>
          <div class="screen-body">
            <section class="card">
              <div class="error-card">
                <span class={`error-icon ${tone.tone}`}>
                  <Icon name={tone.icon} class="lg" />
                </span>
                <p role="alert" class="error-text">
                  {t(screen.message)}
                </p>
              </div>
              <details>
                <summary>{t("details")}</summary>
                <pre>{screen.error instanceof Error ? screen.error.message : String(screen.error)}</pre>
              </details>
              {isReportable(screen.message) && <ReportButton onReport={(comment) => deps.reportError(screen.error, settings, comment)} />}
            </section>
          </div>
          <div class="screen-foot">
            <button type="button" class="btn primary block" onClick={toSettings}>
              <Icon name="arrowLeft" />
              {t("back")}
            </button>
          </div>
        </Frame>
      );
    }
    case "settings":
      return (
        <Frame>
          <main class="screen-body">
            <CartLines
              state={cart}
              pinned={settings.pinnedOffers}
              onPinnedChange={(pinnedOffers) => changeSettings({ ...settings, pinnedOffers })}
              onReload={reloadCart}
              onReport={
                cart.kind === "error" && isReportable(cart.message)
                  ? (comment: string) => deps.reportError(cart.error, settings, comment)
                  : undefined
              }
            />
            <SettingsForm settings={settings} onChange={changeSettings} />
          </main>
          <div class="screen-foot">
            <p role="status" class={screen.note === "saved" ? "saved-note" : "notice info"} hidden={screen.note === null}>
              {(screen.note === "stopped" || screen.note === "noOffers") && <Icon name="info" />}
              {screen.note === "saved" && <Icon name="check" class="sm" />}
              {screen.note === "noOffers" && screen.item !== undefined ? t("noOffersFor", screen.item) : screen.note ? t(screen.note) : ""}
            </p>
            {/* Waits for the cart read, so two queues never request Allegro at once. */}
            <button
              type="button"
              class="btn primary block"
              disabled={cart.kind === "loading" || (cart.kind === "error" && cart.message === "errorBlocked")}
              onClick={optimize}
            >
              {t("optimize")}
            </button>
          </div>
        </Frame>
      );
  }
}

/** No brand bar: Chrome's side panel header already shows the extension's icon and name. */
function Frame({ children }: { children: ComponentChildren }) {
  return <div class="screen">{children}</div>;
}
