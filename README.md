<p align="center"><img src="media/logo.png" width="96" alt=""></p>

# Koszykator

**Pay less for your Allegro cart, delivery included.** · [koszykator.apposters.com](https://koszykator.apposters.com)

Koszykator is a Chrome extension for allegro.pl. When your cart holds products from several sellers, you pay for every parcel separately. Koszykator looks for the same products from other sellers, reads their delivery price lists and finds the combination with the lowest total: items plus delivery.

![Koszykator side panel with an optimized cart](media/screenshot-1-result.png)

## How it works

1. Open your cart on allegro.pl and click the Koszykator icon. A side panel opens next to the cart.
2. Tick "Don't replace" next to the items that must stay as they are, and choose delivery methods and filters.
3. Click "Optimize the cart". Koszykator reads the offers of the same products, checks each seller's delivery prices and computes the cheapest combination.
4. You get up to three variants: "Cheapest", "Fewest parcels" and "Balanced", each with the total before and after, the savings and the number of parcels.
5. Move the plan into your cart step by step, then click "Check the cart": Koszykator compares your cart with the plan.

![Step-by-step plan](media/screenshot-2-apply.png)

## What it takes into account

- The item price together with delivery, and one parcel for several items from the same seller.
- Smart! free delivery and sellers' own free delivery thresholds.
- Item condition, a minimum share of positive seller ratings, and sellers you exclude.
- Always the same product, never a substitute.

The cheapest combination is found exactly, not guessed: the extension solves a mixed-integer program with the [HiGHS](https://highs.dev) solver, compiled to WebAssembly and shipped inside the extension.

![Settings](media/screenshot-3-settings.png)

## Privacy and safety

- Runs entirely in your browser. Your cart, login and address never leave it: the only site it talks to is allegro.pl. The one exception is an error report, sent only when you click to send it (see Feedback).
- No analytics, no ads, no servers of its own, no third-party scripts.
- Queries allegro.pl only after your click, slowly and within a request budget. If Allegro shows a captcha or blocks a request, it stops right away.
- Never places or pays for an order and never changes your cart on its own. Every change is made by you.
- Permissions: `storage` (your settings), `sidePanel` (the interface) and access to `https://allegro.pl/*` only. The panel's content security policy blocks every connection outside the extension except to the error report server; requests to allegro.pl go from the cart page.

Full privacy policy: [PRIVACY.md](PRIVACY.md).

## Install

- **Chrome Web Store:** coming soon.
- **From source:** see below, then open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and pick the `dist/extension` folder.

The interface is available in Polish, English and Ukrainian.

## Build from source

Requires Node.js 20 or newer.

```sh
npm ci
npm test
npm run build:extension   # unpacked extension in dist/extension
```

## Feedback

Have an idea or a wish? Share it in [Discussions → Ideas](https://github.com/gurinovichroman/koszykator/discussions/categories/ideas). Found a wrong price, an error, or a cart Koszykator can't read? [Open an issue](https://github.com/gurinovichroman/koszykator/issues). If the panel shows an error, click **Report the error** there and send the report: it goes to our report server ([server/](server)), which keeps it for 90 days and opens a private issue for the developer. The report may hold your cart's products, sellers and prices, never your name, address or account id. Allegro changes its pages from time to time; when the extension meets a format it doesn't know, it stops with an error instead of showing a price it isn't sure about.

## Po polsku

Koszykator to rozszerzenie Chrome do allegro.pl. Szuka tych samych produktów u innych sprzedających, sprawdza cenniki dostawy i pokazuje, jak przebudować koszyk, żeby zapłacić mniej razem z dostawą. Działa w całości w Twojej przeglądarce, nie wysyła danych nigdzie poza allegro.pl, nie składa zamówień i sam nie zmienia koszyka.

## License

[MIT](LICENSE).

---

Koszykator is not affiliated with Allegro. Allegro and Smart! are trademarks of Allegro.pl sp. z o.o.
