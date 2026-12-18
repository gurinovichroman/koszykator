import { useState } from "preact/hooks";
import { offerPageUrl } from "../adapter/allegro/offer.js";
import { sellerOffersUrl } from "../adapter/allegro/seller.js";
import type { CurrentCart, DeliveryMethod, Grosze, Shipment } from "../domain/types.js";
import type { VariantKind } from "../optimizer/index.js";
import { applySteps } from "../pipeline/apply.js";
import type { CartOfferIssue } from "../pipeline/candidates.js";
import type { OptimizeResult } from "../pipeline/optimize.js";
import { ApplyPanel } from "./apply-panel.js";
import { parcels, shortDate, zl } from "./format.js";
import { t, type MessageKey } from "./i18n.js";
import { Icon } from "./icons.js";

const VARIANT_LABEL: Record<VariantKind, MessageKey> = {
  cheapest: "variantCheapest",
  fewestParcels: "variantFewestParcels",
  balanced: "variantBalanced",
};
const METHOD_LABEL: Record<DeliveryMethod, MessageKey> = { pickup: "methodPickup", courier: "methodCourier" };

interface Props {
  readonly result: OptimizeResult;
  readonly readCart: () => Promise<CurrentCart>;
  readonly openTabs: (urls: readonly string[]) => void;
  readonly onBack: () => void;
}

/** F8 variants, F9 comparison with the current cart and F10 applying a variant (PRD «Интерфейс», screen 3). */
export function ResultView({ result, readCart, openTabs, onBack }: Props) {
  const [selected, setSelected] = useState(0);
  const { cart, variants, sellers, cartIssues, unitPrices } = result;
  const variant = variants[selected] ?? variants[0]!;
  const plan = variant.plan;
  const changesCart = (p: typeof plan) => applySteps(cart, p).length > 0;
  const alreadyOptimal = !changesCart(plan) && plan.total >= cart.total;
  // The pipeline keeps the cart when nothing beats it, so a cheapest plan that
  // changes the cart and saves nothing means the cart's offers break the settings.
  const cartBreaksSettings = changesCart(variants[0]!.plan) && variants[0]!.plan.total >= cart.total;

  const offerOf = new Map(plan.assignments.map((a) => [a.itemIndex, a.offerId]));
  const kept = (i: number) => offerOf.get(i) === cart.lines[i]!.offerId;
  const sellerOf = new Map<number, string>();
  for (const s of plan.shipments) for (const i of s.itemIndices) sellerOf.set(i, s.sellerId);
  const login = (sellerId: string) =>
    sellers.get(sellerId)?.login ?? cart.lines.find((l) => l.sellerId === sellerId)?.sellerLogin ?? sellerId;
  const priceOf = (offerId: string) => {
    const price = unitPrices.get(offerId);
    if (price === undefined) throw new Error(`No price for plan offer ${offerId}`);
    return price;
  };

  const changes: Change[] = cart.lines.flatMap((line, i) => {
    if (kept(i)) return [];
    const offerId = offerOf.get(i)!;
    const sellerId = sellerOf.get(i)!;
    const issues = cartIssues.get(i);
    return [
      {
        name: line.name,
        qty: line.qty,
        offerId,
        from: { login: line.sellerLogin, total: line.unitPrice * line.qty },
        to: { login: login(sellerId), total: priceOf(offerId) * line.qty },
        sameSeller: sellerId === line.sellerId,
        why: issues && t("cartOfferIssue", line.sellerLogin, issues.map(issueText).join("; ")),
      },
    ];
  });
  // A parcel is unchanged when it holds exactly the seller's cart lines, all kept.
  const isUnchanged = (s: Shipment) =>
    s.itemIndices.every(kept) && cart.lines.every((l, i) => l.sellerId !== s.sellerId || (kept(i) && sellerOf.get(i) === s.sellerId));
  const changed = plan.shipments.filter((s) => !isUnchanged(s));
  const unchanged = plan.shipments.filter(isUnchanged);
  const items = (s: Shipment): Item[] =>
    s.itemIndices.map((i) => ({ name: cart.lines[i]!.name, qty: cart.lines[i]!.qty, offerId: offerOf.get(i)!, replaced: !kept(i) }));

  return (
    <>
      <div class="summary">
        {alreadyOptimal ? (
          <p class="notice ok">
            <Icon name="shieldCheck" />
            {t("alreadyOptimal")}
          </p>
        ) : (
          <>
            <p class="was-now">
              <span class="num">
                {t("before")} <s>{zl(cart.total)}</s> → {t("after")} <strong>{zl(plan.total)}</strong>
              </span>
              {plan.shipments.length !== cart.parcels.length && (
                <span class="parcels">
                  <Icon name="package" />
                  {t("parcelsInsteadOf", parcels(plan.shipments.length), String(cart.parcels.length))}
                </span>
              )}
            </p>
            {plan.total < cart.total && (
              <p class="saving">
                <span>
                  <Icon name="trendingDown" class="lg" />
                  {t("youSave")}
                </span>
                <span class="num">{zl(cart.total - plan.total)}</span>
              </p>
            )}
            {plan.total > cart.total && (
              <p class="notice warn">
                <Icon name="alertTriangle" />
                {t("costsMore", zl(plan.total - cart.total))}
              </p>
            )}
          </>
        )}
        {cartBreaksSettings && (
          <p class="notice warn">
            <Icon name="alertTriangle" />
            {t("cartBreaksSettings")}
          </p>
        )}
        {variants.length > 1 && (
          <div class="segmented" role="tablist">
            {variants.map((v, i) => (
              <button key={v.kind} type="button" role="tab" aria-selected={i === selected} onClick={() => setSelected(i)}>
                <span class="tab-label">{t(VARIANT_LABEL[v.kind])}</span>
                <span class="tab-total">{zl(v.plan.total)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div class="screen-body">
        {!variant.provenOptimal && (
          <p class="notice warn">
            <Icon name="alertTriangle" />
            {t("notProven")}
          </p>
        )}

        <ChangesCard changes={changes} />

        {changed.map((s) => (
          <ShipmentCard key={shipmentKey(s)} shipment={s} seller={sellers.get(s.sellerId)} items={items(s)} />
        ))}

        {unchanged.length > 0 && (
          <details class="card unchanged">
            <summary>{t("unchangedSellers", unchanged.map((s) => login(s.sellerId)).join(", "))}</summary>
            <div class="unchanged-list">
              {unchanged.map((s) => (
                <ShipmentCard key={shipmentKey(s)} shipment={s} seller={sellers.get(s.sellerId)} items={items(s)} />
              ))}
            </div>
          </details>
        )}

        {/* One panel per variant, so switching tabs keeps each variant's ticked steps. */}
        {variants.map((v, i) => (
          <div key={v.kind} hidden={i !== selected}>
            <ApplyPanel cart={cart} plan={v.plan} sellers={sellers} readCart={readCart} openTabs={openTabs} />
          </div>
        ))}
      </div>

      <div class="screen-foot">
        <button type="button" class="btn block" onClick={onBack}>
          <Icon name="arrowLeft" />
          {t("back")}
        </button>
      </div>
    </>
  );
}

function shipmentKey(s: Shipment): string {
  return `${s.sellerId}|${s.smart}|${s.method}`;
}

interface Item {
  readonly name: string;
  readonly qty: number;
  readonly offerId: string;
  readonly replaced: boolean;
}

/** A cart line the plan buys from another offer. */
interface Change {
  readonly name: string;
  readonly qty: number;
  readonly offerId: string;
  readonly from: { readonly login: string; readonly total: Grosze };
  readonly to: { readonly login: string; readonly total: Grosze };
  readonly sameSeller: boolean;
  /** Why the cart's own offer could not stay. */
  readonly why: string | undefined;
}

/** What to swap, line by line, so a swap within one seller is not mistaken for no change. */
function ChangesCard({ changes }: { changes: readonly Change[] }) {
  if (changes.length === 0) return null;
  return (
    <section class="card changes">
      <h2 class="card-title">{t("changesTitle")}</h2>
      <ul class="items">
        {changes.map((c) => (
          <li key={c.offerId + c.name}>
            <span class="item-main">
              <span class="item-name">
                <span class="muted num">{c.qty} × </span>
                {c.name}
              </span>
              <span class="change-price num">
                <span class="muted">
                  {c.from.login} {zl(c.from.total)}
                </span>
                {" → "}
                <strong>
                  {c.to.login} {zl(c.to.total)}
                </strong>
              </span>
              {c.sameSeller && <span class="change-note">{t("sameSellerOtherOffer")}</span>}
              {c.why && <span class="item-why">{c.why}</span>}
            </span>
            <span class="item-side">
              <a href={offerPageUrl(c.offerId)} target="_blank" rel="noreferrer">
                {t("openOffer")}
                <Icon name="externalLink" class="sm" />
              </a>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function issueText(issue: CartOfferIssue): string {
  switch (issue.kind) {
    case "stock":
      return t("issueStock", String(issue.stock));
    case "condition":
      return t("issueCondition");
    case "conditionUnknown":
      return t("issueConditionUnknown");
    case "notSmart":
      return t("issueNotSmart");
    case "rating":
      return t("issueRating", String(issue.percent).replace(".", ","), String(issue.min));
    case "unrated":
      return t("issueUnrated");
    case "blocked":
      return t("issueBlocked");
    case "delivery":
      return issue.methods.length === 0
        ? t("issueNoDelivery")
        : t("issueDelivery", issue.methods.map((m) => t(METHOD_LABEL[m])).join(", "));
    case "late":
      return t("issueLate", shortDate(issue.by));
  }
}

function ShipmentCard({ shipment: s, seller, items }: { shipment: Shipment; seller: { login: string; ratingPercent: number | null } | undefined; items: Item[] }) {
  const free = s.smartReached ? t("deliveryFreeSmart") : s.sellerFreeReached ? t("deliveryFreeSeller") : null;
  return (
    <article class="card seller">
      <header class="seller-head">
        <strong>{seller?.login ?? s.sellerId}</strong>
        {seller && (
          <span class="muted num">
            {seller.ratingPercent === null ? t("sellerNotRated") : t("sellerRating", String(seller.ratingPercent).replace(".", ","))}
          </span>
        )}
      </header>
      <ul class="items">
        {items.map((item) => (
          <li key={item.offerId + item.name}>
            <span class="item-main">
              <span class="item-name">
                <span class="muted num">{item.qty} × </span>
                {item.name}
              </span>
            </span>
            <span class="item-side">
              {item.replaced && <span class="tag">{t("replaced")}</span>}
              <a href={offerPageUrl(item.offerId)} target="_blank" rel="noreferrer">
                {t("openOffer")}
                <Icon name="externalLink" class="sm" />
              </a>
            </span>
          </li>
        ))}
      </ul>
      <div class="totals">
        <div class="row">
          <span>{t("goods")}</span>
          <span class="value num">{zl(s.goods)}</span>
        </div>
        <div class="row">
          <span>
            {t("delivery")} <span class="method">· {t(METHOD_LABEL[s.method])}</span>
          </span>
          {free ? (
            <span class="value free">
              <Icon name="checkCircle" />
              {free}
            </span>
          ) : (
            <span class="value num">{zl(s.delivery)}</span>
          )}
        </div>
        {/* F11, simplified: the user decides whether something from this seller is worth buying. */}
        {s.smart && !s.smartReached && !s.sellerFreeReached && s.delivery > 0 && s.missingToSmart > 0 && (
          <div class="top-up">
            <p>{t("topUpHint", zl(s.missingToSmart), zl(s.delivery))}</p>
            {seller && (
              <a href={sellerOffersUrl(seller.login)} target="_blank" rel="noreferrer">
                {t("sellerOffers")}
                <Icon name="externalLink" class="sm" />
              </a>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
