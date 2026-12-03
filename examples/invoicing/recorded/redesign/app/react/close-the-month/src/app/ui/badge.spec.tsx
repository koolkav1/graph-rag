import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Badge } from "./badge";

describe("Badge", () => {
  it("shows what it is given", () => {
    render(<Badge>Locked</Badge>);
    expect(screen.getByText("Locked").tagName).toBe("SPAN");
  });
});
