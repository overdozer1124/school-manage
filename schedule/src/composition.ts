import { createBadgeActions } from "./badges/actions.js";
import { createDailyValueActions } from "./dailyValues/actions.js";
import { createDefinitionActions } from "./definitions/actions.js";
import { createDutyActions } from "./duties/actions.js";
import { createHttpDutyPlatformSource } from "./duties/platformSource.js";
import { createEventActions } from "./events/actions.js";
import { createMasterRelayActions } from "./masters/actions.js";
import type { PlatformApiClient } from "./platformClient.js";
import { createPublicationActions } from "./publications/actions.js";
import { createPublicActions, createPublicTokenAdminActions } from "./publicViews/actions.js";
import type { PublicPlatformClient } from "./publicViews/publicPlatform.js";
import { createRangeActions } from "./range/actions.js";
import { createRequestActions } from "./requests/actions.js";
import { createRoleAssignmentActions } from "./roles/actions.js";
import { createStandardSetupActions } from "./standardSetup.js";
import { createSummaryActions } from "./summary/actions.js";
import { createSubdivisionRelayActions } from "./subdivisions/actions.js";
import { createTaskActions } from "./tasks/actions.js";
import { createViewActions } from "./views/actions.js";

/** The database handle type, taken from createRangeActions so this
 *  module never imports the raw client (kept behind src/db by lint). */
type Db = Parameters<typeof createRangeActions>[0];

/**
 * The production assembly of the actions (Issue #34): the
 * range actions over the real platform client, with the duty
 * platform source reading through that same client under the
 * caller's cookie, plus the duty actions of Issues #30 / #31
 * (Issue #38) and the cell editors' writes (Issue #35). The entry
 * point (index.ts) builds the per-request actions through here,
 * and the wiring test builds them the same way, so the paths the
 * duty source asks for are the paths the server actually uses.
 *
 * Issue #39 adds the settings screens' actions: the definition
 * actions of Issue #27 and the view actions of Issue #32 (both
 * existed as action layers but were never assembled here), the
 * shared-master relay, and — inside the event actions — the
 * confirmation queue's reads and confirms.
 */
export function createScheduleActions(db: Db, platformClient: PlatformApiClient, cookie: string) {
  const dutyPlatform = createHttpDutyPlatformSource(platformClient, cookie);
  return {
    ...createRangeActions(db, platformClient, dutyPlatform),
    // Issue #159: the standard setup's explicit application (the
    // empty screen's and the settings screen's button). The
    // automatic application rides on getBootstrap, in the range
    // actions above.
    ...createStandardSetupActions(db, platformClient),
    // Issue #47: the derived counts (授業日数・給食日数) a month
    // table foots itself with — read from the same platform
    // calendar and this database's daily values, stored nowhere.
    ...createSummaryActions(db, platformClient),
    ...createDutyActions(db, dutyPlatform),
    // Issue #35: the cell editors' writes — the event relay (the
    // platform judges; Issue #29) and schedule's own daily values
    // (Issue #28), assembled the same way as the reads so the HTTP
    // layer and the wiring tests exercise one assembly.
    ...createEventActions(db, platformClient),
    ...createDailyValueActions(db),
    // Issue #39: the settings screens and the confirmation queue.
    ...createDefinitionActions(db),
    ...createViewActions(db),
    ...createMasterRelayActions(platformClient),
    // Issue #40: issuing a month table as a versioned document.
    // Publishing renders through computeRange, so it takes the
    // duty platform source like the range actions do.
    ...createPublicationActions(db, platformClient, dutyPlatform),
    // Issue #41: managing the public viewing tokens (school.admin).
    // The public reads themselves are not actions of this record —
    // they take no AuthContext; see createSchedulePublicActions.
    // The platform client rides along for the school-cache sync
    // at issuance (the public route's slug check reads it).
    ...createPublicTokenAdminActions(db, platformClient),
    // Issue #84: the absence subdivisions' relay (school.admin) —
    // the definitions live in the platform, the settings screen
    // maintains them through here.
    ...createSubdivisionRelayActions(platformClient),
    // Issue #251: the badge definitions (school.admin) — this
    // product's own settings, with the usage count and the
    // delete reaching into the platform for its half.
    ...createBadgeActions(db, platformClient),
    // Issue #204: the role re-assignment confirmation — the
    // candidates a holder change leaves behind, and the chosen
    // re-pointings, each an ordinary absence update.
    ...createRoleAssignmentActions(platformClient),
    // Issue #266: the staff's requests — sending one, the reads
    // (the table's marks, the confirmation queue, one's own
    // list), and the decisions, an approval making the entry
    // through the event relay above.
    ...createRequestActions(db, platformClient),
    // Issue #380: the members' tasks. They are read by actions of
    // their own and never join the range bundle, which the family
    // tables, the public page and the issued documents share.
    ...createTaskActions(db, platformClient),
  };
}

/**
 * The public viewing actions (Issue #41): the allowlist of
 * DESIGN-AUTH-TENANCY 4.5, assembled apart from the secure actions
 * because their type is different — a PublicAction's run takes the
 * request alone, no AuthContext, and the HTTP layer serves them on
 * their own route, without verifying a caller. They are built once
 * (not per request): there is no caller's cookie to bind.
 */
export function createSchedulePublicActions(db: Db, publicClient: PublicPlatformClient) {
  return createPublicActions(db, publicClient);
}
