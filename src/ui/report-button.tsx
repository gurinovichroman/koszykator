import { useState } from "preact/hooks";
import { MAX_REPORT_COMMENT } from "../extension/error-report.js";
import { t } from "./i18n.js";
import { Icon } from "./icons.js";

export const PRIVACY_URL = "https://koszykator.apposters.com/privacy";

type State = "closed" | "open" | "sending" | "sent" | "failed";

/**
 * "Report the error": a click opens a form that says what the report holds;
 * only its send button sends anything.
 */
export function ReportButton({ onReport, compact = false }: { onReport: (comment: string) => Promise<void>; compact?: boolean }) {
  const [state, setState] = useState<State>("closed");
  const [comment, setComment] = useState("");

  if (state === "closed") {
    return (
      <div class="report">
        <button type="button" class={compact ? "btn compact" : "btn block"} onClick={() => setState("open")}>
          <Icon name="send" class="sm" />
          {t("reportError")}
        </button>
      </div>
    );
  }
  if (state === "sent") {
    return (
      <div class="report">
        <p class="notice ok" role="status">
          <Icon name="checkCircle" />
          {t("reportSent")}
        </p>
      </div>
    );
  }
  const send = () => {
    setState("sending");
    onReport(comment).then(
      () => setState("sent"),
      () => setState("failed"),
    );
  };
  return (
    <div class="report">
      <label class="report-label">
        {t("reportComment")}
        <textarea
          rows={3}
          maxLength={MAX_REPORT_COMMENT}
          value={comment}
          disabled={state === "sending"}
          onInput={(e) => setComment(e.currentTarget.value)}
        />
      </label>
      <p class="tiny muted">
        {t("reportHint")}{" "}
        <a href={PRIVACY_URL} target="_blank" rel="noopener">
          {t("privacyPolicy")}
        </a>
      </p>
      {state === "failed" && (
        <p class="notice error" role="alert">
          <Icon name="alertCircle" />
          {t("reportFailed")}
        </p>
      )}
      <button type="button" class="btn primary block" disabled={state === "sending"} onClick={send}>
        <Icon name={state === "sending" ? "loader" : "send"} class="sm" />
        {state === "sending" ? t("reportSending") : t("reportSend")}
      </button>
    </div>
  );
}
