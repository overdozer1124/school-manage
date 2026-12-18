import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Field, Notice, SaveBar, Switch } from "../src/settings/ui";

/**
 * The settings screens' shared parts (Issue #249): the wiring
 * each part promises — a field's label and hint tied to its
 * control, a switch that is a real switch, a save bar that
 * offers saving only while there is a change, and notices
 * read out with the right urgency.
 */
afterEach(cleanup);

describe("the settings' shared parts (Issue #249)", () => {
  it("ties a field's label and hint to its control", () => {
    render(
      <Field label="名前" hint="表の見出しに出ます">
        {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} />}
      </Field>,
    );
    const input = screen.getByLabelText("名前");
    expect(input).toHaveAccessibleDescription("表の見出しに出ます");
  });

  it("makes the switch a role=switch button that flips its state", () => {
    function Harness() {
      const [on, setOn] = useState(false);
      return <Switch label="時刻を表示する" checked={on} onChange={setOn} hint="行頭に出します" />;
    }
    render(<Harness />);
    const sw = screen.getByRole("switch", { name: "時刻を表示する" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(sw).toHaveAccessibleDescription("行頭に出します");
    fireEvent.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");
  });

  it("offers saving only while the form carries a change, and emphasises it then", () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <SaveBar dirty={false} busy={false} onCancel={() => {}} onSave={onSave} />,
    );
    const save = screen.getByRole("button", { name: "保存" });
    expect(save).toBeDisabled();
    expect(save).not.toHaveClass("btn-primary");
    expect(screen.getByRole("status")).toHaveTextContent("変更はありません");

    rerender(<SaveBar dirty={true} busy={false} onCancel={() => {}} onSave={onSave} />);
    expect(save).toBeEnabled();
    expect(save).toHaveClass("btn-primary");
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("reads an error out at once and a saved notice politely", () => {
    render(
      <>
        <Notice tone="error">保存できませんでした</Notice>
        <Notice tone="ok">保存しました</Notice>
      </>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("保存できませんでした");
    expect(screen.getByRole("status")).toHaveTextContent("保存しました");
  });
});
