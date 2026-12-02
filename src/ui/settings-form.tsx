import { useState } from "preact/hooks";
import { DELIVERY_METHODS, type Condition, type DeliveryMethod } from "../domain/types.js";
import { CONDITIONS, parseLogins, type UserSettings } from "../settings/settings.js";
import { t, type MessageKey } from "./i18n.js";
import { Icon } from "./icons.js";
import { formatZloty, parseZloty } from "./money.js";

interface Props {
  readonly settings: UserSettings;
  readonly onChange: (settings: UserSettings) => void;
}

const METHOD_LABEL: Record<DeliveryMethod, MessageKey> = { pickup: "methodPickup", courier: "methodCourier" };
const CONDITION_LABEL: Record<Condition, MessageKey> = { new: "conditionNew", used: "conditionUsed" };
const HAS_SMART: readonly { readonly value: string; readonly label: MessageKey }[] = [
  { value: "cart", label: "hasSmartFromCart" },
  { value: "true", label: "yes" },
  { value: "false", label: "no" },
];

/** F3 and F4 settings. Each valid edit is passed on at once; invalid text stays in the field, marked. */
export function SettingsForm({ settings, onChange }: Props) {
  const set = (patch: Partial<UserSettings>) => onChange({ ...settings, ...patch });
  const hasSmart = settings.hasSmart === null ? "cart" : String(settings.hasSmart);

  return (
    <form onSubmit={(e) => e.preventDefault()} style={{ display: "contents" }}>
      <section class="card">
        <h2 class="card-title">{t("deliveryTitle")}</h2>
        <div class="field-group">
          {DELIVERY_METHODS.map((method) => {
            const on = settings.methods.includes(method);
            const last = on && settings.methods.length === 1;
            return (
              <div class="row" key={method}>
                <label class="check">
                  <input
                    type="checkbox"
                    checked={on}
                    // A plan needs at least one delivery method.
                    disabled={last}
                    title={last ? t("atLeastOne") : undefined}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      set({ methods: DELIVERY_METHODS.filter((m) => (m === method ? checked : settings.methods.includes(m))) });
                    }}
                  />
                  {t(METHOD_LABEL[method])}
                </label>
                <AmountField
                  label={t("smartThreshold")}
                  value={settings.smartThreshold[method]}
                  onValid={(grosze) => set({ smartThreshold: { ...settings.smartThreshold, [method]: grosze } })}
                />
              </div>
            );
          })}
          <div>
            <span class="field-label" id="has-smart">
              {t("hasSmart")}
            </span>
            <div class="segmented" role="radiogroup" aria-labelledby="has-smart">
              {HAS_SMART.map((option) => (
                <label key={option.value}>
                  <input
                    type="radio"
                    name="hasSmart"
                    value={option.value}
                    checked={hasSmart === option.value}
                    onChange={() => set({ hasSmart: option.value === "cart" ? null : option.value === "true" })}
                  />
                  {t(option.label)}
                </label>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">{t("offersTitle")}</h2>
        <div class="field-group">
          <div class="checks">
            {CONDITIONS.map((condition) => {
              const on = settings.conditions.includes(condition);
              const last = on && settings.conditions.length === 1;
              return (
                <label class="check" key={condition}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={last}
                    title={last ? t("atLeastOne") : undefined}
                    onChange={(e) => {
                      const checked = e.currentTarget.checked;
                      set({ conditions: CONDITIONS.filter((c) => (c === condition ? checked : settings.conditions.includes(c))) });
                    }}
                  />
                  {t(CONDITION_LABEL[condition])}
                </label>
              );
            })}
          </div>
          <PercentField label={t("minSellerRating")} value={settings.minSellerRating} onValid={(minSellerRating) => set({ minSellerRating })} />
          <label class="check">
            <input type="checkbox" checked={settings.onlySmart} onChange={(e) => set({ onlySmart: e.currentTarget.checked })} />
            {t("onlySmart")}
          </label>
          <label>
            <span class="field-label">{t("blockedSellers")}</span>
            <textarea
              rows={3}
              value={settings.blockedSellers.join("\n")}
              onBlur={(e) => set({ blockedSellers: parseLogins(e.currentTarget.value) })}
            />
          </label>
        </div>
      </section>
    </form>
  );
}

function FieldError({ text }: { text: string }) {
  return (
    <span class="field-error" role="alert" style={{ flexBasis: "100%", justifyContent: "flex-end", marginTop: 0 }}>
      <Icon name="alertCircle" class="sm" />
      {text}
    </span>
  );
}

function AmountField({ label, value, onValid }: { label: string; value: number; onValid: (grosze: number) => void }) {
  const [text, setText] = useState(formatZloty(value));
  const valid = parseZloty(text) !== null;
  return (
    <>
      <label class="amount">
        {label}
        <input
          inputMode="decimal"
          value={text}
          aria-invalid={!valid}
          onInput={(e) => {
            const next = e.currentTarget.value;
            setText(next);
            const grosze = parseZloty(next);
            if (grosze !== null) onValid(grosze);
          }}
        />
        zł
      </label>
      {!valid && <FieldError text={t("invalidAmount")} />}
    </>
  );
}

function PercentField({ label, value, onValid }: { label: string; value: number; onValid: (percent: number) => void }) {
  const [text, setText] = useState(String(value));
  const percent = parsePercent(text);
  return (
    <div class="row">
      <label class="row" style={{ flex: 1, flexWrap: "nowrap" }}>
        <span>{label}</span>
        <input
          inputMode="decimal"
          value={text}
          aria-invalid={percent === null}
          onInput={(e) => {
            const next = e.currentTarget.value;
            setText(next);
            const p = parsePercent(next);
            if (p !== null) onValid(p);
          }}
        />
      </label>
      {percent === null && <FieldError text={t("invalidPercent")} />}
    </div>
  );
}

function parsePercent(text: string): number | null {
  if (!/^\s*\d{1,3}([.,]\d+)?\s*$/.test(text)) return null;
  const n = Number(text.trim().replace(",", "."));
  return n <= 100 ? n : null;
}
