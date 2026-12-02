// Messages between the side panel and the cart page's content script.

export interface FetchRequest {
  readonly kind: "koszykator/fetch";
  readonly url: string;
}

export type FetchReply =
  | { readonly ok: true; readonly url: string; readonly status: number; readonly text: string }
  | { readonly ok: false; readonly error: string };

export function isFetchRequest(message: unknown): message is FetchRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { kind?: unknown }).kind === "koszykator/fetch" &&
    typeof (message as { url?: unknown }).url === "string"
  );
}
