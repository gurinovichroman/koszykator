import { useState } from "preact/hooks";
import { offerPageUrl } from "../adapter/allegro/offer.js";
import { sellerOffersUrl } from "../adapter/allegro/seller.js";
import type { CurrentCart, DeliveryMethod, Shipment } from "../domain/types.js";
import type { VariantKind } from "../optimizer/index.js";
import { applySteps } from "../pipeline/apply.js";
import type { OptimizeResult } from "../pipeline/optimize.js";
import { ApplyPanel } from "./apply-panel.js";
import { parcels, zl } from "./format.js";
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
  const { cart, variants, sellers } = result;
  const variant = variants[selected] ?? variants[0]!;
  const plan = variant.plan;
  const changesCart = (p: typeof plan) => applySteps(cart, p).length > 0;
  const alreadyOptimal = !changesCart(plan) && plan.total >= cart.total;
  // The pipeline keeps the cart when nothing beats it, so a cheapest plan that
  // changes the cart and saves nothing means the cart's offers break the settings.
  const cartBreaksSettings = changesCart(variants[0]!.plan) && variants[0]!.plan.total >= cart.total;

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
              <span class="parcels">
                <Icon name="package" />
                {t("parcelsInsteadOf", parcels(plan.shipments.length), String(cart.parcels.length))}
              </span>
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

        {plan.shipments.map((s) => (
          <ShipmentCard
            key={`${s.sellerId}|${s.smart}|${s.method}`}
            shipment={s}
            seller={sellers.get(s.sellerId)}
            items={s.itemIndices.map((i) => {
              const offerId = plan.assignments.find((a) => a.itemIndex === i)!.offerId;
              const line = cart.lines[i]!;
              return { name: line.name, qty: line.qty, offerId, replaced: offerId !== line.offerId };
            })}
          />
        ))}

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

interface Item {
  readonly name: string;
  readonly qty: number;
  readonly offerId: string;
  readonly replaced: boolean;
}

function ShipmentCard({ shipment: s, seller, items }: { shipment: Shipment; seller: { login: string; ratingPercent: number } | undefined; items: Item[] }) {
  const free = s.smartReached ? t("deliveryFreeSmart") : s.sellerFreeReached ? t("deliveryFreeSeller") : null;
  return (
    <article class="card seller">
      <header class="seller-head">
        <strong>{seller?.login ?? s.sellerId}</strong>
        {seller && <span class="muted num">{t("sellerRating", String(seller.ratingPercent).replace(".", ","))}</span>}
      </header>
      <ul class="items">
        {items.map((item) => (
          <li key={item.offerId}>
            <span class="item-name">
              <span class="muted num">{item.qty} × </span>
              {item.name}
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
