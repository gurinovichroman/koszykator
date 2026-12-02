import { AllegroFormatError } from "../adapter/allegro/json.js";
import { BlockedError, BudgetExhaustedError } from "../net/queue.js";
import { InfeasibleError, NoCandidatesError } from "../optimizer/index.js";
import { NoOffersError } from "../pipeline/optimize.js";
import type { MessageKey } from "./i18n.js";

/** What the panel tells the user about a failed cart read or optimization. */
export function errorMessage(e: unknown): MessageKey {
  if (e instanceof BlockedError) return "errorBlocked";
  if (e instanceof BudgetExhaustedError) return "errorBudget";
  if (e instanceof AllegroFormatError) return "errorFormat";
  if (e instanceof NoOffersError || e instanceof NoCandidatesError || e instanceof InfeasibleError) return "noOffers";
  if (e instanceof Error && e.name === "DeliveryRuleError") return "errorDeliveryRule";
  if (e instanceof Error && e.name === "NotOnCartError") return "errorNotOnCart";
  if (e instanceof Error && e.name === "CartPageUnreachableError") return "errorReloadCart";
  return "errorUnknown";
}
