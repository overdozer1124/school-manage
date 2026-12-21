import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { ScheduleApi } from "../src/api";
import { createDevApi, DEV_BOOTSTRAP } from "../src/devAdapter";
import type { BootstrapData, StandardSetupSummaryData } from "../src/types";

/**
 * The empty screen's standard-setup button (Issue #159): only an
 * administrator is offered it, and pressing it lands the setup
 * and opens 職員用月表. The fixture API starts from a bootstrap
 * with no views at all; its applyStandardSetup flips it to the
 * development fixture's full bootstrap, as the real server's
 * bootstrap looks after an application.
 */

const ADMIN_PERMISSIONS = [
  "view.read",
  "daily.write",
  "duty.write",
  "publish",
  "view.layout",
  "master.write",
  "definition.write",
  "school.admin",
];
const EDITOR_PERMISSIONS = [
  "view.read",
  "daily.write",
  "duty.write",
  "publish",
  "view.layout",
  "master.write",
];
const VIEWER_PERMISSIONS = ["view.read", "duty.write"];

const SUMMARY: StandardSetupSummaryData = {
  schoolType: "elementary",
  preset: "elementary_bus",
  insertedTargetGroups: 1,
  insertedTargets: 4,
  insertedItemDefinitions: 8,
  skippedItemKeys: [],
  insertedViews: 6,
  skippedViewNames: [],
  insertedDutyDefinitions: 1,
  insertedKindTemplates: 4,
  mastersCreated: { grades: 6, dayPatterns: 2 },
};

function apiWithEmptyStart(permissions: string[], views: BootstrapData["views"] = []): ScheduleApi {
  const dev = createDevApi();
  let applied = false;
  const empty: BootstrapData = { ...structuredClone(DEV_BOOTSTRAP), views, permissions };
  return {
    ...dev,
    getBootstrap: async () => (applied ? dev.getBootstrap() : structuredClone(empty)),
    applyStandardSetup: async () => {
      applied = true;
      return SUMMARY;
    },
  };
}

describe("the empty screen's standard setup (Issue #159)", () => {
  it("offers the button to an administrator, and pressing it opens 職員用月表", async () => {
    render(<App api={apiWithEmptyStart(ADMIN_PERMISSIONS)} initialAnchor="2026-11-15" />);
    const button = await screen.findByRole("button", { name: "標準の構成を用意する" });
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.queryByText(/まだ表がありません/)).not.toBeInTheDocument();
    });
    const viewTabs = screen.getByRole("group", { name: "表の切り替え" });
    const staffMonthTab = within(viewTabs).getByRole("button", { name: "職員用月表" });
    expect(staffMonthTab).toHaveAttribute("aria-current", "true");
    await waitFor(() => {
      expect(document.querySelectorAll("tbody tr").length).toBeGreaterThan(0);
    });
  });

  it("does not offer the button to an Editor or a Viewer", async () => {
    for (const permissions of [EDITOR_PERMISSIONS, VIEWER_PERMISSIONS]) {
      const { unmount } = render(
        <App api={apiWithEmptyStart(permissions)} initialAnchor="2026-11-15" />,
      );
      await screen.findByText(/まだ表がありません/);
      expect(
        screen.queryByRole("button", { name: "標準の構成を用意する" }),
      ).not.toBeInTheDocument();
      unmount();
    }
  });

  it("keeps the restore guidance for a school whose views are all archived, with the button beside it", async () => {
    const archived = DEV_BOOTSTRAP.views.slice(0, 1).map((v) => ({ ...v, isArchived: true }));
    render(<App api={apiWithEmptyStart(ADMIN_PERMISSIONS, archived)} initialAnchor="2026-11-15" />);
    expect(
      await screen.findByText("表示できる表がありません。設定で、しまった表を戻してください。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "標準の構成を用意する" })).toBeInTheDocument();
  });
});
