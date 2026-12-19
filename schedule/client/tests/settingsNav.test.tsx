import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/App";
import { createDevApi } from "../src/devAdapter";

/**
 * The settings index, regrouped (Issue #237): the groups by
 * the work at hand, the roles beside the duties, the duty
 * conflict kinds on a screen of their own in the leave group,
 * the input setting on the templates screen, the defaults
 * applied from the standard setup alone, the views chosen
 * from a vertical list, the print settings one press away —
 * and the search over the index, which finds a screen by the
 * name of a setting it holds.
 */

async function openSettings() {
  render(<App api={createDevApi()} initialAnchor="2026-11-15" />);
  await screen.findByText("開発用小学校");
  fireEvent.click(screen.getByRole("button", { name: "設定" }));
  const page = (await screen.findByRole("heading", { name: "設定" })).closest(
    ".settings-page",
  ) as HTMLElement;
  const inPage = within(page);
  await inPage.findByRole("heading", { name: "はじめに" });
  return inPage;
}

function goTo(inPage: ReturnType<typeof within>, name: string) {
  fireEvent.click(inPage.getByRole("button", { name }));
}

afterEach(cleanup);

describe("settings index (Issue #237)", () => {
  it("groups the screens by the work at hand, roles beside the duties", async () => {
    const inPage = await openSettings();
    const nav = inPage.getByRole("navigation", { name: "設定の目次" });
    const groups = [...nav.querySelectorAll(".settings-index-group")].map((g) => g.textContent);
    // 要望 (Issue #266) holds who may see the staff's requests.
    expect(groups).toEqual(["表と印刷", "当番", "休暇と不在", "学校の基本", "要望", "最初の用意"]);

    // The roles stand in the 当番 group, after 当番と順番.
    const labels = [...nav.querySelectorAll(".settings-index-item")].map((b) => b.textContent);
    expect(labels.indexOf("役職")).toBe(labels.indexOf("当番と順番") + 1);
    // The leave group holds the conflict kinds beside the
    // classifications; the input setting has no screen of its
    // own any more.
    expect(labels).toContain("当番の競合として数える種別");
    expect(labels).not.toContain("入力のしかた");
    expect(labels).not.toContain("学校の情報");
  }, 20000);

  it("finds a screen by the name of a setting it holds", async () => {
    const inPage = await openSettings();
    const inNav = () => within(inPage.getByRole("navigation", { name: "設定の目次" }));
    const search = inPage.getByRole("searchbox", { name: "設定を探す" });

    // 公開URL lives on the views screen.
    fireEvent.change(search, { target: { value: "公開URL" } });
    fireEvent.click(inNav().getByRole("button", { name: /^表/ }));
    expect(await inPage.findByRole("heading", { name: "表" })).toBeInTheDocument();

    // 交代曜日 lives on the duties screen.
    fireEvent.change(inPage.getByRole("searchbox", { name: "設定を探す" }), {
      target: { value: "交代曜日" },
    });
    fireEvent.click(inNav().getByRole("button", { name: /^当番と順番/ }));
    expect(await inPage.findByRole("heading", { name: "当番と順番" })).toBeInTheDocument();

    // 競合の種別 reaches the conflict kinds' own screen.
    fireEvent.change(inPage.getByRole("searchbox", { name: "設定を探す" }), {
      target: { value: "競合の種別" },
    });
    fireEvent.click(inNav().getByRole("button", { name: /^当番の競合として数える種別/ }));
    expect(
      await inPage.findByRole("heading", { name: "当番の競合として数える種別" }),
    ).toBeInTheDocument();

    // A word nothing holds finds nothing.
    fireEvent.change(inPage.getByRole("searchbox", { name: "設定を探す" }), {
      target: { value: "存在しない言葉" },
    });
    expect(inPage.getByText(/に合う設定は見つかりませんでした/)).toBeInTheDocument();
  }, 20000);

  it("hands the focus to the screen's heading when a search result is chosen", async () => {
    const inPage = await openSettings();
    const inNav = () => within(inPage.getByRole("navigation", { name: "設定の目次" }));

    // The result button leaves the page when the query
    // clears: the focus lands on the screen's heading, not
    // on the page's body.
    fireEvent.change(inPage.getByRole("searchbox", { name: "設定を探す" }), {
      target: { value: "公開URL" },
    });
    fireEvent.click(inNav().getByRole("button", { name: /^表/ }));
    const heading = await inPage.findByRole("heading", { name: "表" });
    await waitFor(() => expect(heading).toHaveFocus());

    // Choosing the screen already standing keeps the focus
    // on its heading too.
    fireEvent.change(inPage.getByRole("searchbox", { name: "設定を探す" }), {
      target: { value: "公開URL" },
    });
    fireEvent.click(inNav().getByRole("button", { name: /^表/ }));
    await waitFor(() => expect(heading).toHaveFocus());
  }, 20000);

  it("the conflict kinds save from their own screen, and no longer stand on the duties screen", async () => {
    const inPage = await openSettings();
    goTo(inPage, "当番と順番");
    await inPage.findByRole("heading", { name: "当番と順番" });
    expect(inPage.queryByRole("button", { name: "競合の種別を保存" })).not.toBeInTheDocument();

    goTo(inPage, "当番の競合として数える種別");
    await inPage.findByRole("heading", { name: "当番の競合として数える種別" });
    fireEvent.click(inPage.getByRole("button", { name: "競合の種別を保存" }));
    expect(await inPage.findByText("競合の種別を保存しました")).toBeInTheDocument();
  }, 20000);

  it("the input setting stands on the templates screen, and the defaults are the standard setup's alone", async () => {
    const inPage = await openSettings();
    goTo(inPage, "入力のひな形");
    await inPage.findByRole("heading", { name: "入力のひな形" });

    // How cell input opens is set here now.
    expect(inPage.getByLabelText("セル入力のあとに開くもの")).toBeInTheDocument();
    // The defaults are applied from the standard setup alone:
    // this screen only points there, and the point leads over.
    expect(
      inPage.queryByRole("button", { name: "既定のテンプレートを適用" }),
    ).not.toBeInTheDocument();
    fireEvent.click(inPage.getByRole("button", { name: "標準の構成を開く" }));
    expect(await inPage.findByRole("heading", { name: "標準の構成" })).toBeInTheDocument();
    expect(inPage.getByRole("button", { name: "既定のひな形を入れる" })).toBeInTheDocument();
    expect(inPage.getByRole("button", { name: "既定の休暇分類を入れる" })).toBeInTheDocument();
  }, 20000);

  it("the subdivisions screen only points at the standard setup for the defaults", async () => {
    const inPage = await openSettings();
    goTo(inPage, "休暇の分類");
    await inPage.findByText("既定の休暇分類は、標準の構成から入れます。");
    expect(
      inPage.queryByRole("button", { name: "既定の休暇分類を入れる" }),
    ).not.toBeInTheDocument();
  }, 20000);

  it("the views stand in a vertical list with their shape and audience, the actions below", async () => {
    const inPage = await openSettings();
    goTo(inPage, "表");
    await inPage.findByRole("heading", { name: "表" });

    const list = document.querySelector(".settings-view-list") as HTMLElement;
    expect(list).not.toBeNull();
    const rows = [...list.querySelectorAll(".settings-view-row")];
    expect(rows.length).toBeGreaterThan(1);
    // A row names its view, its shape and who it is shown to.
    const staffRow = rows.find((r) => r.textContent?.includes("職員用月表"));
    expect(staffRow?.textContent).toContain("月表（行）");
    expect(staffRow?.textContent).toContain("職員だけ");

    // Adding and duplicating stand below the list, not in it.
    expect(list.textContent).not.toContain("表を足す");
    fireEvent.click(inPage.getByRole("button", { name: "職員用月表" }));
    expect(inPage.getByRole("button", { name: "この表を複製して追加" })).toBeInTheDocument();
  }, 20000);

  it("the print settings open from the views screen", async () => {
    const inPage = await openSettings();
    goTo(inPage, "表");
    await inPage.findByRole("heading", { name: "表" });
    fireEvent.click(inPage.getByRole("button", { name: "印刷の設定を開く" }));
    expect(await screen.findByRole("heading", { name: /発行・印刷/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "設定" })).not.toBeInTheDocument(),
    );
  }, 20000);
});

describe("the way back to the table (Issue #265)", () => {
  it("stands at the band's left end, before the school mark and ahead of the index", async () => {
    const inPage = await openSettings();
    const back = inPage.getByRole("button", { name: "表に戻る" });
    const band = back.closest(".settings-topbar") as HTMLElement;
    // The band's first element, ahead of the school mark.
    expect(band.firstElementChild).toBe(back);
    const mark = band.querySelector(".sx-brand") as HTMLElement;
    expect(back.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Ahead of the index in the Tab order (the document order).
    const search = inPage.getByRole("searchbox", { name: "設定を探す" });
    expect(back.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The page opens with the focus on its heading, which stands
    // after the button: one step back (Shift+Tab) reaches it.
    const heading = inPage.getByRole("heading", { name: "設定" });
    expect(heading).toHaveFocus();
    const focusables = [
      ...document.querySelectorAll<HTMLElement>("button, input, [tabindex]:not([tabindex='-1'])"),
    ].filter((el) => !el.hasAttribute("disabled"));
    const before = focusables.filter(
      (el) => el.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(before.at(-1)).toBe(back);
    // It still leads back to the table.
    fireEvent.click(back);
    await waitFor(() => expect(document.querySelector(".settings-page")).toBeNull());
  }, 20000);
});

describe("the settings index fold follows the width (Issue #249 review)", () => {
  // A stand-in for the 760px query whose answer the test can
  // turn while the page stands, the way turning a phone or
  // widening a window does. Other queries (the App's own) stay
  // wide throughout.
  function installWidth(startNarrow: boolean) {
    let narrow = startNarrow;
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const query = {
      get matches() {
        return narrow;
      },
      media: "(max-width: 760px)",
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
        listeners.delete(listener),
    };
    const original = window.matchMedia;
    window.matchMedia = ((text: string) =>
      text.includes("760px")
        ? query
        : {
            matches: false,
            media: text,
            addEventListener: () => {},
            removeEventListener: () => {},
          }) as unknown as typeof window.matchMedia;
    return {
      set(next: boolean) {
        narrow = next;
        const event = { matches: next, media: query.media } as MediaQueryListEvent;
        listeners.forEach((listener) => listener(event));
      },
      restore() {
        window.matchMedia = original;
      },
    };
  }

  it("reopens the index when a narrow screen widens, and folds it again back on narrow", async () => {
    const width = installWidth(true);
    try {
      const inPage = await openSettings();
      const aside = inPage.getByText("設定メニュー").closest("details") as HTMLDetailsElement;
      // Opened at a phone's width, the index starts folded.
      expect(aside.open).toBe(false);

      // The screen widens (the phone turns, the window grows):
      // the summary that could reopen the fold is not shown up
      // there, so the page itself must hand the index back.
      act(() => width.set(false));
      expect(aside.open).toBe(true);
      expect(inPage.getByRole("searchbox", { name: "設定を探す" })).toBeInTheDocument();
      expect(inPage.getByRole("navigation", { name: "設定の目次" })).toBeInTheDocument();

      // Back on a narrow screen the fold works again: the
      // summary folds the index shut.
      act(() => width.set(true));
      fireEvent.click(inPage.getByText("設定メニュー"));
      expect(aside.open).toBe(false);
    } finally {
      width.restore();
    }
  }, 20000);
});
