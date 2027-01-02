// Which Days alerts are due. Pure, so it can be tested without Cloudflare.
// What an alert is: functions/api/days/_alerts.js (shared with the hub).
import { collectAlerts, CATCH_UP_WINDOW_MS } from '../../../functions/api/days/_alerts.js';

export { collectAlerts, CATCH_UP_WINDOW_MS };

/** Alerts that came due since the last window and weren't sent yet. */
export function dueAlerts(data, sentKeys, now = Date.now()) {
  return collectAlerts(data).filter(
    (a) => a.at <= now && now - a.at <= CATCH_UP_WINDOW_MS && !sentKeys.has(a.key)
  );
}
