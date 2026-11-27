import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { OverlapCell } from "../api/client";
import { UserDrawer } from "./UserDrawer";

const SAMPLE_CELL: OverlapCell = {
  pct: 38.4,
  count: 3840,
  risk: true,
  sample_users: [
    {
      identifier: "user_42_1",
      traits: {
        country: "IN-BOM",
        plan: "enterprise",
        device: "ios",
        app_version: "2.7.0",
        account_age_days: 420,
      },
      assigned_variants: {
        checkout_flow: "variant_a",
        pricing_layout: "variant_b",
      },
    },
  ],
};

describe("UserDrawer", () => {
  it("renders dialog with aria-modal, sample users, and invokes onClose on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <UserDrawer
        open
        flagA="checkout_flow"
        flagB="pricing_layout"
        cell={SAMPLE_CELL}
        threshold={15}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByText("38.4% - 3,840 users")).toBeInTheDocument();
    expect(within(dialog).getByText("user_42_1")).toBeInTheDocument();
    expect(within(dialog).getByText("variant_a")).toBeInTheDocument();
    expect(within(dialog).getByText("variant_b")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
