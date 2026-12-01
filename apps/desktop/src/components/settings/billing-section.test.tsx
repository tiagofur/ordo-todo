import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BillingUsageOverview } from "@ordo-todo/api-client";
import { BillingSection } from "./billing-section";
import { apiClient } from "@/lib/api-client";
import { desktopBridge } from "@/lib/desktop-bridge";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "es" },
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

const freeOverview: BillingUsageOverview = {
  plan: "FREE",
  effectivePlan: "free",
  status: "ACTIVE",
  interval: null,
  seats: 1,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  trialEndsAt: null,
  graceEndsAt: null,
  hasStripeCustomer: true,
  limits: {
    tasks: -1,
    projects: 3,
    workspaces: 1,
    storageGb: 0.1,
    minSeats: 1,
    advancedAi: false,
    aiCreditsPerMonth: 0,
  },
  usage: {
    projects: 2,
    workspaces: 1,
    storageUsedBytes: 500_000,
  },
  aiCredits: {
    balance: 40,
  },
};

describe("Desktop BillingSection (ODD 012 T5)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("loads billing overview and opens Stripe Checkout via desktopBridge.openExternal", async () => {
    vi.spyOn(apiClient, "getBillingOverview").mockResolvedValue(freeOverview);
    const checkoutSpy = vi
      .spyOn(apiClient, "createCheckoutSession")
      .mockResolvedValue({
        sessionId: "cs_test_desktop",
        url: "https://checkout.stripe.com/c/desktop-test",
      });
    const openSpy = vi
      .spyOn(desktopBridge, "openExternal")
      .mockResolvedValue(undefined);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <BillingSection />
      </QueryClientProvider>,
    );

    const buttons = await screen.findAllByRole("button", {
      name: /Billing\.plans\.upgrade/,
    });
    fireEvent.click(buttons[0]);

    await waitFor(() => {
      expect(checkoutSpy).toHaveBeenCalledWith("pro", "year", undefined);
      expect(openSpy).toHaveBeenCalledWith(
        "https://checkout.stripe.com/c/desktop-test",
      );
    });
  });

  it("renders PAST_DUE banner, disables plan buttons, and opens Stripe Customer Portal via desktopBridge.openExternal", async () => {
    vi.spyOn(apiClient, "getBillingOverview").mockResolvedValue({
      ...freeOverview,
      plan: "PRO",
      status: "PAST_DUE",
    });
    const portalSpy = vi
      .spyOn(apiClient, "createPortalSession")
      .mockResolvedValue({ url: "https://billing.stripe.com/p/desktop-portal" });
    const openSpy = vi
      .spyOn(desktopBridge, "openExternal")
      .mockResolvedValue(undefined);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <BillingSection />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("Billing.currentPlan.pastDueNotice"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Billing\.plans\.currentPlan/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Billing\.plans\.changeTo/ }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", {
        name: /Billing\.currentPlan\.updatePayment/,
      }),
    );

    await waitFor(() => {
      expect(portalSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(
        "https://billing.stripe.com/p/desktop-portal",
      );
    });
  });

  it("allows a TRIALING Pro user to subscribe immediately via browser checkout", async () => {
    vi.spyOn(apiClient, "getBillingOverview").mockResolvedValue({
      ...freeOverview,
      plan: "PRO",
      effectivePlan: "pro",
      status: "TRIALING",
      trialEndsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      hasStripeCustomer: false,
    });
    const checkoutSpy = vi
      .spyOn(apiClient, "createCheckoutSession")
      .mockResolvedValue({
        sessionId: "cs_trial",
        url: "https://checkout.stripe.com/c/trial",
      });
    const openSpy = vi
      .spyOn(desktopBridge, "openExternal")
      .mockResolvedValue(undefined);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <BillingSection />
      </QueryClientProvider>,
    );

    const proBtn = await screen.findByRole("button", {
      name: /Billing\.plans\.trialCurrentButton/,
    });
    expect(proBtn).not.toBeDisabled();
    fireEvent.click(proBtn);

    await waitFor(() => {
      expect(checkoutSpy).toHaveBeenCalledWith("pro", "year", undefined);
      expect(openSpy).toHaveBeenCalledWith(
        "https://checkout.stripe.com/c/trial",
      );
    });
  });
});
