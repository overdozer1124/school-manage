// The env file load must be the first import: it fills in the
// production environment (Issue #155) before any other module in
// this bundle is evaluated, so every configuration read below sees
// the file's values.
import "./loadEnv.js";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadAuthConfig } from "./auth/config.js";
import { loadChangesServiceConfig } from "./changes/routes.js";
import { loadPublicReadConfig } from "./publicRead/routes.js";
import { createLagMonitor, loadLagAlertConfig } from "./alerts/lag.js";
import { loadAlertMailer } from "./alerts/mail.js";
import {
  createAbsenceStoreFromEnv,
  createAbsenceSubdivisionStoreFromEnv,
  createAttachmentStoreFromEnv,
  createAuthStoreFromEnv,
  createChangeStoreFromEnv,
  createDatabaseHealthCheckFromEnv,
  createDayStoreFromEnv,
  createEventStoreFromEnv,
  createHolidayStoreFromEnv,
  createMasterStoreFromEnv,
  createMembershipAdminStoreFromEnv,
  createWebhookStoreFromEnv,
  runMigrationsFromEnv,
} from "./db/runtime.js";
import { loadServerConfig } from "./serverConfig.js";
import { createWebhookDispatcher, loadWebhookDestinations } from "./webhooks/deliver.js";

// Loading the auth configuration comes first on purpose: without
// JWT_SECRET it throws, and the process stops instead of starting with
// an unsafe default (Issue #5).
const authConfig = loadAuthConfig();

// Production startup (Issue #132): apply pending migrations before
// accepting traffic, so the process never serves against an
// unmigrated schema. Development keeps the explicit db:migrate step.
// The folder is resolved from this entry file: "../drizzle" names the
// platform migrations folder both from src/index.ts and from the
// bundled dist/index.js.
if (process.env.NODE_ENV === "production") {
  await runMigrationsFromEnv(fileURLToPath(new URL("../drizzle", import.meta.url)));
}

const store = createAuthStoreFromEnv();
const changeStore = createChangeStoreFromEnv();
const masterStore = createMasterStoreFromEnv();
const eventStore = createEventStoreFromEnv();
const dayStore = createDayStoreFromEnv();
const holidayStore = createHolidayStoreFromEnv();
const absenceStore = createAbsenceStoreFromEnv();
const subdivisionStore = createAbsenceSubdivisionStoreFromEnv();
const attachmentStore = createAttachmentStoreFromEnv();
const membershipStore = createMembershipAdminStoreFromEnv();

const { port, host } = loadServerConfig();

const app = createApp({
  // /healthz probes the database (Issue #135), so the external
  // monitoring notices a platform whose database is gone, not only
  // one whose process stopped.
  checkDatabase: createDatabaseHealthCheckFromEnv(),
  auth: { store, config: authConfig },
  changes: { config: authConfig, authStore: store, changeStore, ...loadChangesServiceConfig() },
  masters: { config: authConfig, authStore: store, masterStore },
  events: { config: authConfig, authStore: store, eventStore, attachmentStore },
  calendar: {
    config: authConfig,
    authStore: store,
    dayStore,
    holidayStore,
    eventStore,
    absenceStore,
  },
  absences: {
    config: authConfig,
    authStore: store,
    absenceStore,
    subdivisionStore,
    attachmentStore,
  },
  attachments: { config: authConfig, authStore: store, eventStore, absenceStore, attachmentStore },
  members: { config: authConfig, authStore: store, membershipStore },
  publicRead: {
    authStore: store,
    dayStore,
    holidayStore,
    eventStore,
    masterStore,
    ...loadPublicReadConfig(),
  },
});
// The listen host comes from the configuration: in production it
// defaults to 127.0.0.1, so the service is only reachable through
// nginx on the same host and never directly from outside (PR #139
// review). Undefined keeps the historical all-interfaces behaviour.
const onListening = () => {
  console.log(`platform listening on ${host ?? "*"}:${port}`);
};
if (host === undefined) {
  app.listen(port, onListening);
} else {
  app.listen(port, host, onListening);
}

// Webhook delivery (Issue #106): only when at least one destination
// is configured. With none, nothing polls and nothing is sent — the
// platform behaves exactly as before.
const webhookDestinations = loadWebhookDestinations();
if (webhookDestinations.length > 0) {
  const webhookStore = createWebhookStoreFromEnv();
  createWebhookDispatcher({
    store: webhookStore,
    destinations: webhookDestinations,
  }).start();
  console.log(
    `webhook delivery enabled for: ${webhookDestinations.map((d) => d.product).join(", ")}`,
  );
  // Delivery-lag alerts (Issue #135): the same destinations are
  // watched for changes that wait too long, and the operator is
  // told by mail (or, with no mail configured, in this log).
  const alertMailer = loadAlertMailer();
  createLagMonitor({
    store: webhookStore,
    products: webhookDestinations.map((d) => d.product),
    ...(alertMailer ? { mailer: alertMailer } : {}),
    config: loadLagAlertConfig(),
  }).start();
  console.log(
    `delivery lag alerts enabled (mail: ${alertMailer ? "configured" : "not configured"})`,
  );
}
