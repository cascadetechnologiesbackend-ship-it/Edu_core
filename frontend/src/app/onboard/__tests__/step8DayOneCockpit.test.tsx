// @vitest-environment jsdom
import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Step8Completion } from "../steps/Step8Completion";
import { OnboardingProvider } from "../onboardContext";

describe("Phase D1-L2: Step 8 Completion & Role-First Day One Handoff", () => {
  it("renders the primary action button routing directly to /admin/day-one?welcome=true", () => {
    render(
      <OnboardingProvider>
        <Step8Completion />
      </OnboardingProvider>
    );

    const primaryCta = screen.getByTestId("enter-day-one-cockpit-btn");
    expect(primaryCta).toBeDefined();
    expect(primaryCta.getAttribute("href")).toBe("/admin/day-one?welcome=true");
    expect(screen.getByText("Enter Day One Cockpit")).toBeDefined();
  });

  it("renders the role-first Day One sequence (Leadership -> HR Staff -> Students) with secondary spreadsheet links", () => {
    const { container } = render(
      <OnboardingProvider>
        <Step8Completion />
      </OnboardingProvider>
    );

    const links = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));

    // Primary action
    expect(links).toContain("/admin/day-one?welcome=true");

    // Role-first Day One sequence
    expect(links).toContain("/settings/roles?tab=stewards");
    expect(links).toContain("/hr?tab=directory&action=add");
    expect(links).toContain("/admissions/new");

    // Quiet secondary links remain accessible
    expect(links).toContain("/school/import-center");
    expect(links).toContain("/school/fee-structures");

    // Zero empty dashboard drops
    expect(links).not.toContain("/dashboard");
    expect(links).not.toContain("/admin/dashboard");
  });
});
