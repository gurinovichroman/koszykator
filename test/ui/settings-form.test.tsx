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

function mount(settings: UserSettings = DEFAULT_SETTINGS) {
  const onChange = vi.fn<(s: UserSettings) => void>();
  act(() => render(<SettingsForm settings={settings} onChange={onChange} />, root));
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

  it("does not let the last delivery method be turned off", () => {
    const { byLabel } = mount();
    expect((byLabel("Punkt odbioru") as HTMLInputElement).disabled).toBe(true);
    expect((byLabel("Kurier") as HTMLInputElement).disabled).toBe(false);
  });

  it("adds a delivery method", () => {
    const { onChange, byLabel } = mount();
    act(() => (byLabel("Kurier") as HTMLInputElement).click());
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, methods: ["pickup", "courier"] });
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
