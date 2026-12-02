import { useMemo, useState } from "preact/hooks";
import { offerPageUrl } from "../adapter/allegro/offer.js";
import type { CurrentCart, Plan, Seller } from "../domain/types.js";
import { applySteps, checkAppliedCart, type ApplyStep, type CartCheck } from "../pipeline/apply.js";
import { errorMessage } from "./errors.js";
import { zl } from "./format.js";
import { t, type MessageKey } from "./i18n.js";
import { Icon, type IconName } from "./icons.js";

interface Props {
  readonly cart: CurrentCart;
  readonly plan: Plan;
  readonly sellers: ReadonlyMap<string, Seller>;
  readonly readCart: () => Promise<CurrentCart>;
  readonly openTabs: (urls: readonly string[]) => void;
}

type CheckState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "done"; readonly check: CartCheck }
  | { readonly kind: "error"; readonly message: MessageKey };

/** F10 by hand: steps with progress checkboxes, then a check of the real cart against the plan. */
export function ApplyPanel({ cart, plan, sellers, readCart, openTabs }: Props) {
  const steps = useMemo(() => applySteps(cart, plan), [cart, plan]);
  const [checked, setChecked] = useState<readonly boolean[]>(() => steps.map(() => false));
  const [state, setState] = useState<CheckState>({ kind: "idle" });

  if (steps.length === 0) {
    return (
      <section class="card apply">
        <h2 class="card-title">{t("applyTitle")}</h2>
        <p class="notice plain" style={{ marginTop: "10px" }}>
          <Icon name="checkCircle" />
          {t("applyNothing")}
        </p>
      </section>
    );
  }

  const login = (sellerId: string) =>
    sellers.get(sellerId)?.login ?? cart.lines.find((l) => l.sellerId === sellerId)?.sellerLogin ?? sellerId;
  const adds = steps.filter((s) => s.kind === "add");

  const check = () => {
    setState({ kind: "loading" });
    readCart().then(
      (fresh) => {
        const result = checkAppliedCart(cart, plan, steps, fresh);
        setChecked(result.done);
        setState({ kind: "done", check: result });
      },
      (e: unknown) => setState({ kind: "error", message: errorMessage(e) }),
    );
  };

  const done = checked.filter(Boolean).length;
  const status = state.kind === "done" ? checkNotice(state.check, plan) : null;

  return (
    <section class="card apply">
      <div class="card-head">
        <h2 class="card-title">{t("applyTitle")}</h2>
        <span class="tiny muted num">
          {done}/{steps.length}
        </span>
      </div>
      <p class="card-hint">{t("applyHint")}</p>
      <ol class="steps">
        {steps.map((step, i) => (
          <li key={`${step.kind}|${step.offerId}`}>
            <label>
              <input
                type="checkbox"
                checked={checked[i]}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setChecked((prev) => prev.map((c, j) => (j === i ? on : c)));
                }}
              />
              <span>{stepText(step, login(step.sellerId))}</span>
            </label>
            {step.kind === "add" && (
              <a href={offerPageUrl(step.offerId)} target="_blank" rel="noreferrer">
                {t("openOffer")}
                <Icon name="externalLink" class="sm" />
              </a>
            )}
          </li>
        ))}
      </ol>
      <div class="btn-row">
        {adds.length > 0 && (
          <button type="button" class="btn" onClick={() => openTabs(adds.map((s) => offerPageUrl(s.offerId)))}>
            <Icon name="externalLink" class="sm" />
            {t("openNewOffers")}
          </button>
        )}
        <button type="button" class="btn primary" disabled={state.kind === "loading"} onClick={check}>
          <Icon name="checkCircle" class="sm" />
          {t("checkCart")}
        </button>
      </div>
      <div role="status" class="apply-status" hidden={state.kind === "idle"}>
        {state.kind === "loading" && <p class="tiny muted">{t("loading")}</p>}
        {state.kind === "error" && (
          <p class="notice error">
            <Icon name="alertCircle" />
            {t(state.message)}
          </p>
        )}
        {status && (
          <p class={`notice ${status.tone}`}>
            <Icon name={status.icon} />
            {status.text}
          </p>
        )}
      </div>
    </section>
  );
}

function stepText(step: ApplyStep, seller: string): string {
  switch (step.kind) {
    case "add":
      return t("stepAdd", step.name, seller, String(step.qty));
    case "setQty":
      return t("stepSetQty", step.name, seller, String(step.qty));
    case "remove":
      return t("stepRemove", step.name, seller);
  }
}

function checkNotice(check: CartCheck, plan: Plan): { tone: string; icon: IconName; text: string } {
  if (check.totalAgrees) return { tone: "ok", icon: "checkCircle", text: t("cartMatches", zl(check.allegroTotal)) };
  if (check.matches) return { tone: "warn", icon: "alertTriangle", text: t("cartTotalDiffers", zl(check.allegroTotal), zl(plan.total)) };
  const parts: string[] = [];
  const left = check.done.filter((d) => !d).length;
  if (left > 0) parts.push(t("stepsLeft", String(left)));
  if (check.extraOffers.length > 0) parts.push(t("cartHasExtra", String(check.extraOffers.length)));
  if (parts.length === 0) parts.push(t("cartQtyDiffers"));
  // Unfinished steps are expected along the way; offers outside the plan need the user's attention.
  return check.extraOffers.length > 0
    ? { tone: "warn", icon: "plusCircle", text: parts.join(" ") }
    : { tone: "info", icon: "info", text: parts.join(" ") };
}
