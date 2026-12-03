import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "./button";

describe("Button", () => {
  it("submits its form with the label it is given", () => {
    render(<Button>Look up</Button>);
    const button = screen.getByRole("button", { name: "Look up" });
    expect(button.getAttribute("type")).toBe("submit");
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("is disabled while busy", () => {
    render(<Button busy>Look up</Button>);
    expect(
      (screen.getByRole("button", { name: "Look up" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
