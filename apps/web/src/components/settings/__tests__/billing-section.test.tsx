import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BillingUsageOverview } from "@ordo-todo/api-client";
import { BillingSection } from "../billing-section";
import { packageApiClient } from "@/lib/package-api-client";

vi.mock("next-intl", () => ({
  useLocale: () => "es",
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

function makeOverview(
  overrides: Partial<BillingUsageOverview> = {},
): BillingUsageOverview {
  return {
    plan: "PRO",
    effectivePlan: "pro",
    status: "TRIALING",
    interval: null,
    seats: 1,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    trialEndsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    graceEndsAt: null,
    hasStripeCustomer: false,
    limits: {
      tasks: -1,
      projects: -1,
      workspaces: 3,
      storageGb: 10,
      minSeats: 1,
      advancedAi: true,
      aiCreditsPerMonth: 500,
    },
    usage: {
      projects: 2,
      workspaces: 1,
      storageUsedBytes: 1_000_000,
    },
    aiCredits: {
      balance: 85,
    },
    ...overrides,
  };
}

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <BillingSection />
    </QueryClientProvider>,
  );
}

describe("BillingSection (ODD 012 T5)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("allows a TRIALING Pro user to subscribe to Pro immediately", async () => {
    vi.spyOn(packageApiClient, "getBillingOverview").mockResolvedValue(
      makeOverview({ plan: "PRO", status: "TRIALING" }),
    );
    const checkoutSpy = vi
      .spyOn(packageApiClient, "createCheckoutSession")
      .mockResolvedValue({
        sessionId: "cs_test_1",
        url: "https://checkout.stripe.com/c/test",
      });

    renderSection();

    const subscribeProBtn = await screen.findByRole("button", {
      name: /plans\.trialCurrentButton/,
    });
    expect(subscribeProBtn).not.toBeDisabled();

    fireEvent.click(subscribeProBtn);
    await waitFor(() => {
      expect(checkoutSpy).toHaveBeenCalledWith("pro", "year", undefined);
    });
  });

  it("disables Pro button and routes Team switch through Customer Portal when already on active paid Pro", async () => {
    vi.spyOn(packageApiClient, "getBillingOverview").mockResolvedValue(
      makeOverview({
        plan: "PRO",
        status: "ACTIVE",
        trialEndsAt: null,
        hasStripeCustomer: true,
      }),
    );
    const portalSpy = vi
      .spyOn(packageApiClient, "createPortalSession")
      .mockResolvedValue({ url: "https://billing.stripe.com/p/switch" });
    const checkoutSpy = vi.spyOn(packageApiClient, "createCheckoutSession");

    renderSection();

    const currentBtn = await screen.findByRole("button", {
      name: /plans\.currentPlan/,
    });
    expect(currentBtn).toBeDisabled();

    const switchTeamBtn = screen.getByRole("button", {
      name: /plans\.changeTo/,
    });
    expect(switchTeamBtn).not.toBeDisabled();
    fireEvent.click(switchTeamBtn);

    await waitFor(() => {
      expect(portalSpy).toHaveBeenCalledTimes(1);
    });
    expect(checkoutSpy).not.toHaveBeenCalled();
  });

  it("renders PAST_DUE alert banner, disables plan cards, and lets user open Customer Portal to update payment", async () => {
    vi.spyOn(packageApiClient, "getBillingOverview").mockResolvedValue(
      makeOverview({
        plan: "PRO",
        status: "PAST_DUE",
        trialEndsAt: null,
        hasStripeCustomer: true,
      }),
    );
    const portalSpy = vi
      .spyOn(packageApiClient, "createPortalSession")
      .mockResolvedValue({ url: "https://billing.stripe.com/p/test" });

    renderSection();

    expect(
      await screen.findByText("currentPlan.pastDueNotice"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /plans\.currentPlan/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /plans\.changeTo/ }),
    ).toBeDisabled();

    const updatePaymentBtn = screen.getByRole("button", {
      name: /currentPlan\.updatePayment/,
    });
    fireEvent.click(updatePaymentBtn);

    await waitFor(() => {
      expect(portalSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("allows a CANCELED (grace) user to resubscribe to Pro", async () => {
    vi.spyOn(packageApiClient, "getBillingOverview").mockResolvedValue(
      makeOverview({
        plan: "PRO",
        status: "CANCELED",
        trialEndsAt: null,
        graceEndsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        hasStripeCustomer: true,
      }),
    );

    renderSection();

    const resubscribeBtn = await screen.findByRole("button", {
      name: /plans\.resubscribe/,
    });
    expect(resubscribeBtn).not.toBeDisabled();
  });
});
