import type { Product } from "../db/schema.js";
import type { DeliveryLag, WebhookStore } from "../db/webhooks.js";
import type { Mailer } from "./mail.js";

/**
 * The delivery-lag alert (Issue #135, DESIGN-INTEGRATION 8-3-3):
 * the platform watches, per configured webhook destination, the
 * gap between the outbox's latest change and the seq the
 * destination has been delivered through. When deliverable changes
 * have been waiting longer than the threshold, the operator is told
 * once — by mail when a mailer is configured, and by a log line
 * otherwise. While the lag lasts, the alert is not repeated; when
 * the destination catches up, the episode ends (a recovery line is
 * logged) and a later lag alerts again.
 *
 * The alert carries only operational numbers — the product, how
 * many changes wait, how long the oldest has waited, the two seqs.
 * Never a school, a person or a change's content (the Issue's rule
 * for the notice text).
 *
 * Nothing here may stop the service: a failed check or a failed
 * send is logged and left for the next round.
 */
export interface LagAlertConfig {
  /** How long the oldest waiting change may wait before the
   *  operator is told. Default 30 minutes. */
  thresholdMs: number;
  /** How often start() checks. Default 60 seconds. */
  intervalMs: number;
}

export function loadLagAlertConfig(env: NodeJS.ProcessEnv = process.env): LagAlertConfig {
  const minutes = Number(env.ALERT_LAG_THRESHOLD_MINUTES);
  const seconds = Number(env.ALERT_CHECK_INTERVAL_SECONDS);
  return {
    thresholdMs: (Number.isFinite(minutes) && minutes > 0 ? minutes : 30) * 60_000,
    intervalMs: (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1_000,
  };
}

export interface LagMonitorDeps {
  store: WebhookStore;
  /** The destinations to watch: the products with a configured
   *  webhook destination. Others have nothing delivered to them,
   *  so nothing can lag. */
  products: Product[];
  /** The alert mailer. Absent when mail is not configured; alerts
   *  are then written to the log instead. */
  mailer?: Mailer;
  config: LagAlertConfig;
  /** Clock for the checks. Tests inject one. */
  now?: () => Date;
}

export interface LagMonitor {
  /**
   * One check of every watched product. Exported apart from
   * start() so tests drive checks deterministically instead of
   * waiting on the timer.
   */
  checkOnce(): Promise<void>;
  /** Checks on the interval until the returned stop function is called. */
  start(): () => void;
}

export function createLagMonitor(deps: LagMonitorDeps): LagMonitor {
  const now = deps.now ?? (() => new Date());
  /** Products whose current lag episode has already been told. */
  const alerted = new Set<Product>();

  async function notify(product: Product, lag: DeliveryLag, waitingMs: number): Promise<void> {
    const waitingMinutes = Math.floor(waitingMs / 60_000);
    if (!deps.mailer) {
      console.error(
        `delivery lag alert for ${product}: ${lag.pendingCount} change(s) waiting, ` +
          `oldest ${waitingMinutes} minute(s), delivered through ${lag.lastDeliveredSeq} of ${lag.latestSeq}`,
      );
      return;
    }
    await deps.mailer.send({
      subject: `[school-manage] 変更の配送が滞っています（${product}）`,
      text: [
        `共通基盤から ${product} への変更の配送が滞っています。`,
        "",
        `- 配送を待っている変更: ${lag.pendingCount} 件`,
        `- いちばん古い変更の待ち時間: 約 ${waitingMinutes} 分`,
        `- 届いた通し番号: ${lag.lastDeliveredSeq} / 最新の通し番号: ${lag.latestSeq}`,
        "",
        "受け側のサービスと、共通基盤の配送の状態を確認してください。",
        "この知らせは、滞りが続く間は再送されません。追いつくと止まります。",
      ].join("\n"),
    });
  }

  async function checkOnce(): Promise<void> {
    const at = now();
    for (const product of deps.products) {
      try {
        const lag = await deps.store.getLag(product, at);
        const waitingMs =
          lag?.oldestPendingAt != null ? at.getTime() - lag.oldestPendingAt.getTime() : 0;
        const lagging =
          lag !== undefined && lag.pendingCount > 0 && waitingMs >= deps.config.thresholdMs;
        if (lagging && !alerted.has(product)) {
          try {
            await notify(product, lag, waitingMs);
            alerted.add(product);
          } catch {
            // A failed send leaves the episode untold, so the next
            // check tries again; the failure itself must not stop
            // the service or the other products' checks.
            console.error(`delivery lag alert could not be sent for ${product}`);
          }
        } else if (!lagging && alerted.has(product)) {
          alerted.delete(product);
          console.error(`delivery lag recovered for ${product}`);
        }
      } catch {
        // The check itself failed (a database error, most likely).
        // One product's trouble must not stop the others, and the
        // next round retries.
        console.error(`delivery lag check failed for ${product}`);
      }
    }
  }

  function start(): () => void {
    let running = false;
    const tick = () => {
      if (running) return;
      running = true;
      void checkOnce().finally(() => {
        running = false;
      });
    };
    tick();
    const timer = setInterval(tick, deps.config.intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { checkOnce, start };
}
