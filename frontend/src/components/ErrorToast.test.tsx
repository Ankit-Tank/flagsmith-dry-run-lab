import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { ErrorToast } from "./ErrorToast";

describe("ErrorToast", () => {
  it("renders error code, message, and hint from ApiError envelope", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const error = new ApiError({
      code: "rate_limit_exceeded",
      message: "Rate limit exceeded (60 requests/min).",
      hint: "Wait a few seconds before retrying.",
      status: 429,
    });

    render(<ErrorToast error={error} onDismiss={onDismiss} />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("rate_limit_exceeded")).toBeInTheDocument();
    expect(screen.getByText("Rate limit exceeded (60 requests/min).")).toBeInTheDocument();
    expect(screen.getByText("Wait a few seconds before retrying.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /dismiss error/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
