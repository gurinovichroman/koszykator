// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type UserSettings } from "../../src/settings/settings.js";
import { SettingsForm } from "../../src/ui/settings-form.js";
import { fakeChrome } from "./fake-chrome.js";

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("chrome", fakeChrome("pl"));
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  vi.unstubAllGlobals();
});

const TODAY = "2026-12-18";
const PICKUP_ONLY: UserSettings = { ...DEFAULT_SETTINGS, methods: ["pickup"] };

function mount(settings: UserSettings = DEFAULT_SETTINGS) {
  const onChange = vi.fn<(s: UserSettings) => void>();
  act(() => render(<SettingsForm settings={settings} onChange={onChange} today={TODAY} />, root));
  const byLabel = (text: string) =>
    [...root.querySelectorAll("label")].find((l) => l.textContent?.includes(text))!.querySelector("input, select, textarea")!;
  return { onChange, byLabel };
}

function type(input: Element, value: string) {
  act(() => {
    (input as HTMLInputElement).value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("SettingsForm", () => {
  it("shows the settings in Polish", () => {
    mount();
    expect(root.textContent).toContain("Punkt odbioru lub automat");
    expect(root.textContent).toContain("Tylko oferty ze Smart!");
  });

  it("offers both delivery methods by default", () => {
    const { byLabel } = mount();
    expect((byLabel("Punkt odbioru") as HTMLInputElement).checked).toBe(true);
    expect((byLabel("Kurier") as HTMLInputElement).checked).toBe(true);
  });

  it("does not let the last delivery method be turned off", () => {
    const { byLabel } = mount(PICKUP_ONLY);
    expect((byLabel("Punkt odbioru") as HTMLInputElement).disabled).toBe(true);
    expect((byLabel("Kurier") as HTMLInputElement).disabled).toBe(false);
  });

  it("adds a delivery method", () => {
    const { onChange, byLabel } = mount(PICKUP_ONLY);
    act(() => (byLabel("Kurier") as HTMLInputElement).click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, methods: ["pickup", "courier"] });
  });

  it("sets the latest delivery day by a quick choice", () => {
    const { onChange } = mount();
    const options = [...root.querySelectorAll<HTMLLabelElement>('[aria-labelledby="deliver-by"] label')];
    expect(options.map((l) => l.textContent)).toEqual(["Bez limitu", "Jutro", "Pojutrze", "Do 7 dni"]);
    expect(options[0]!.querySelector("input")!.checked).toBe(true);
    act(() => options[2]!.querySelector("input")!.click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, deliverBy: "2026-12-20" });
    act(() => options[3]!.querySelector("input")!.click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, deliverBy: "2026-12-25" });
  });

  it("sets the latest delivery day by date, from tomorrow on", () => {
    const { onChange, byLabel } = mount({ ...DEFAULT_SETTINGS, deliverBy: "2026-12-19" });
    const tomorrow = root.querySelectorAll<HTMLInputElement>('[aria-labelledby="deliver-by"] input')[1]!;
    expect(tomorrow.checked).toBe(true);
    expect(root.textContent).toContain("Dostawy bez podanego terminu pomijamy");
    const date = byLabel("lub do dnia") as HTMLInputElement;
    expect(date.value).toBe("2026-12-19");
    expect(date.min).toBe("2026-12-19");
    const pick = (value: string) =>
      act(() => {
        date.value = value;
        date.dispatchEvent(new Event("change", { bubbles: true }));
      });
    pick("2026-12-23");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, deliverBy: "2026-12-23" });
    onChange.mockClear();
    pick(TODAY);
    expect(onChange).not.toHaveBeenCalled();
    pick("");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, deliverBy: null });
  });

  it("passes on a valid Smart threshold and holds back an invalid one", () => {
    const { onChange } = mount();
    const amounts = root.querySelectorAll<HTMLInputElement>(".amount input");
    type(amounts[0]!, "50,5");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, smartThreshold: { pickup: 5050, courier: 6500 } });
    onChange.mockClear();
    type(amounts[0]!, "pięćdziesiąt");
    expect(onChange).not.toHaveBeenCalled();
    expect(amounts[0]!.getAttribute("aria-invalid")).toBe("true");
  });

  it("reads the minimum rating as a percentage", () => {
    const { onChange, byLabel } = mount();
    type(byLabel("Minimum pozytywnych ocen"), "98,5");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, minSellerRating: 98.5 });
    onChange.mockClear();
    type(byLabel("Minimum pozytywnych ocen"), "120");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("lets sellers with no ratings yet be left out", () => {
    const { onChange, byLabel } = mount();
    const box = byLabel("Uwzględniaj sprzedających bez ocen") as HTMLInputElement;
    expect(box.checked).toBe(true);
    act(() => box.click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, includeUnratedSellers: false });
  });

  it("saves blocked sellers when the field is left", () => {
    const { onChange, byLabel } = mount();
    const area = byLabel("Pomijani sprzedający") as HTMLTextAreaElement;
    act(() => {
      area.value = "zly_sklep\nInny, zly_sklep";
      area.dispatchEvent(new Event("blur"));
    });
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, blockedSellers: ["zly_sklep", "Inny"] });
  });

  it("sets Smart explicitly or back to the cart's", () => {
    const { onChange } = mount({ ...DEFAULT_SETTINGS, hasSmart: true });
    const option = (value: string) => root.querySelector<HTMLInputElement>(`[aria-labelledby="has-smart"] input[value="${value}"]`)!;
    expect(option("true").checked).toBe(true);
    act(() => option("false").click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, hasSmart: false });
    act(() => option("cart").click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, hasSmart: null });
  });
});
