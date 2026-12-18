import type { CurrentCart } from "../domain/types.js";
import { zl } from "./format.js";
import { t, type MessageKey } from "./i18n.js";
import { Icon } from "./icons.js";
import { ReportButton } from "./report-button.js";

export type CartState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly cart: CurrentCart }
  | { readonly kind: "error"; readonly message: MessageKey; readonly error: unknown };

interface Props {
  readonly state: CartState;
  readonly pinned: readonly string[];
  readonly onPinnedChange: (pinned: string[]) => void;
  readonly onReload: () => void;
  /** Present when the failed read is worth an error report. */
  readonly onReport?: ((comment: string) => Promise<void>) | undefined;
}

/** F2: each cart line either keeps its offer or may take the same product from any seller. */
export function CartLines({ state, pinned, onPinnedChange, onReload, onReport }: Props) {
  return (
    <section class="card" aria-busy={state.kind === "loading"}>
      <div class="card-head">
        <h2 class="card-title">{t("cartTitle")}</h2>
        <button type="button" class="btn compact" disabled={state.kind === "loading"} onClick={onReload}>
          <Icon name="refresh" class="sm" />
          {t("reloadCart")}
        </button>
      </div>
      <p class="card-hint">{t("cartHint")}</p>
      {state.kind === "loading" && (
        <div class="field-group">
          <div class="skeleton" />
          <div class="skeleton" />
          <p class="tiny muted" style={{ textAlign: "center" }}>
            {t("loading")}
          </p>
        </div>
      )}
      {state.kind === "error" && (
        <p class="notice error" style={{ marginTop: "10px" }}>
          <Icon name="alertCircle" />
          {t(state.message)}
        </p>
      )}
      {state.kind === "error" && onReport && <ReportButton onReport={onReport} compact />}
      {state.kind === "ready" && state.cart.lines.length === 0 && (
        <p class="notice plain" style={{ marginTop: "10px" }}>
          <Icon name="shoppingBag" />
          {t("cartEmpty")}
        </p>
      )}
      {state.kind === "ready" && state.cart.lines.length > 0 && (
        <ul class="lines">
          {state.cart.lines.map((line) => {
            const isPinned = pinned.includes(line.offerId);
            return (
              <li key={line.offerId} class={isPinned ? "pinned" : undefined}>
                <div class="line-top">
                  <span class="line-name">{line.name}</span>
                  <span class="num" style={{ fontWeight: 600 }}>
                    {zl(line.qty * line.unitPrice)}
                  </span>
                </div>
                <div class="line-meta">
                  <span class="num">{t("cartLine", String(line.qty), zl(line.unitPrice), line.sellerLogin)}</span>
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={isPinned}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        // Rebuilt from this cart's lines, so pins of offers no longer in the cart do not pile up.
                        const ids = state.cart.lines.map((l) => l.offerId);
                        onPinnedChange(ids.filter((id) => (id === line.offerId ? on : pinned.includes(id))));
                      }}
                    />
                    {isPinned && <Icon name="lock" class="sm" />}
                    {t("pinOffer")}
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
