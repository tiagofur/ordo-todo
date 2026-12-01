import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CreditCard,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Button } from "@ordo-todo/ui";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { PLANS } from "@ordo-todo/config";
import type {
  BillingInterval,
  BillingPlanId,
  BillingUsageOverview,
} from "@ordo-todo/api-client";
import { apiClient } from "@/lib/api-client";
import { desktopBridge } from "@/lib/desktop-bridge";

const GB = 1e9;
const DAY = 24 * 60 * 60 * 1000;

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatBytes(bytes: number, locale: string): string {
  const nf = (v: number, digits = 0) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(v);
  const gb = bytes / GB;
  if (gb < 0.001) return `${nf(bytes / 1e3)} KB`;
  if (gb < 1) return `${nf(gb * 1000)} MB`;
  return `${nf(gb, 1)} GB`;
}

function percent(used: number, limit: number): number | null {
  if (limit < 0) return null;
  if (limit === 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

export function BillingSection() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.language || "en").toLowerCase() === "pt-br" ? "pt-BR" : i18n.language || "en";
  const [interval, setInterval] = useState<BillingInterval>("year");
  const [teamSeats, setTeamSeats] = useState(2);
  const [starting, setStarting] = useState<string | null>(null);

  const annualDiscount = Math.round(
    (1 - PLANS.pro.annualPriceUsd! / (PLANS.pro.priceUsd! * 12)) * 100,
  );

  const overviewQuery = useQuery({
    queryKey: ["billing-overview"],
    queryFn: () => apiClient.getBillingOverview(),
    refetchOnWindowFocus: true,
  });
  const overview: BillingUsageOverview | undefined = overviewQuery.data;

  const daysLeft = useMemo(() => {
    if (!overview?.trialEndsAt) return null;
    return Math.max(
      0,
      Math.ceil((new Date(overview.trialEndsAt).getTime() - Date.now()) / DAY),
    );
  }, [overview]);

  const startCheckout = async (planId: BillingPlanId, seats?: number) => {
    setStarting(planId);
    try {
      const { url } = await apiClient.createCheckoutSession(
        planId,
        interval,
        seats,
      );
      await desktopBridge.openExternal(url);
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } }).response?.data
          ?.message ?? t("Billing.errors.checkout");
      toast.error(message);
    } finally {
      setStarting(null);
    }
  };

  const openPortal = async () => {
    setStarting("portal");
    try {
      const { url } = await apiClient.createPortalSession();
      await desktopBridge.openExternal(url);
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } }).response?.data
          ?.message ?? t("Billing.errors.portal");
      toast.error(message);
    } finally {
      setStarting(null);
    }
  };

  if (overviewQuery.isError) {
    return (
      <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs">
        <div className="flex flex-col items-start gap-3 text-sm">
          <span className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" />
            {t("Billing.errors.load")}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => overviewQuery.refetch()}
          >
            {t("Billing.errors.retry")}
          </Button>
        </div>
      </div>
    );
  }

  if (overviewQuery.isLoading || !overview) {
    return (
      <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs">
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm">{t("Billing.loading")}</span>
        </div>
      </div>
    );
  }

  const usageRows = [
    {
      label: t("Billing.usage.projects"),
      used: overview.usage.projects,
      limit: overview.limits.projects,
    },
    {
      label: t("Billing.usage.workspaces"),
      used: overview.usage.workspaces,
      limit: overview.limits.workspaces,
    },
    {
      label: t("Billing.usage.storage"),
      used: overview.usage.storageUsedBytes,
      limit:
        overview.limits.storageGb == null ? -1 : overview.limits.storageGb * GB,
      usedLabel: formatBytes(overview.usage.storageUsedBytes, locale),
      limitLabel:
        overview.limits.storageGb == null
          ? t("Billing.usage.custom")
          : formatBytes(overview.limits.storageGb * GB, locale),
    },
  ];

  const trialActive = overview.status === "TRIALING";
  const paymentFailed =
    overview.status === "PAST_DUE" || overview.status === "UNPAID";

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border/60 bg-card p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <CreditCard className="h-4 w-4 text-primary" />
              {t("Billing.currentPlan.title")}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {paymentFailed
                ? t("Billing.currentPlan.pastDue")
                : trialActive && daysLeft != null
                  ? t("Billing.currentPlan.trial", {
                      days: daysLeft,
                      count: daysLeft,
                    })
                  : overview.status === "CANCELED" && overview.graceEndsAt
                    ? t("Billing.currentPlan.grace", {
                        date: formatDate(overview.graceEndsAt, locale),
                      })
                    : overview.currentPeriodEnd
                      ? t("Billing.currentPlan.renews", {
                          date: formatDate(overview.currentPeriodEnd, locale),
                        })
                      : t("Billing.currentPlan.free")}
            </p>
          </div>
          {overview.hasStripeCustomer && (
            <Button
              variant="outline"
              size="sm"
              onClick={openPortal}
              disabled={starting === "portal"}
            >
              {starting === "portal" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : null}
              {t("Billing.currentPlan.manage")}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {paymentFailed && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <span className="text-destructive">
                {t("Billing.currentPlan.pastDueNotice")}
              </span>
            </div>
            {overview.hasStripeCustomer && (
              <Button
                variant="destructive"
                size="sm"
                onClick={openPortal}
                disabled={starting === "portal"}
                className="shrink-0"
              >
                {starting === "portal" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {t("Billing.currentPlan.updatePayment")}
              </Button>
            )}
          </div>
        )}

        {trialActive && overview.trialEndsAt && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/10 p-4 text-sm">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div className="space-y-1">
              <p className="font-semibold text-foreground">
                {t("Billing.currentPlan.trialBannerTitle", {
                  days: daysLeft ?? 14,
                  count: daysLeft ?? 14,
                })}
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {t("Billing.currentPlan.trialBannerDescription", {
                  date: formatDate(overview.trialEndsAt, locale),
                })}
              </p>
            </div>
          </div>
        )}

        {overview.status === "CANCELED" && overview.graceEndsAt && (
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span className="text-amber-700 dark:text-amber-400">
              {t("Billing.currentPlan.graceNotice", {
                date: formatDate(overview.graceEndsAt, locale),
              })}
            </span>
          </div>
        )}

        <div className="mt-5 space-y-3">
          {usageRows.map((row) => {
            const pct = percent(row.used, row.limit);
            return (
              <div key={row.label}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">{row.label}</span>
                  <span className="font-medium">
                    {row.usedLabel ?? row.used}
                    {" / "}
                    {row.limitLabel ??
                      (row.limit < 0
                        ? t("Billing.usage.unlimited")
                        : row.limit)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  {pct != null && (
                    <div
                      className={`h-full rounded-full ${
                        pct >= 100 ? "bg-destructive" : "bg-primary"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
          <div className="flex items-center justify-between text-xs pt-1">
            <span className="text-muted-foreground">
              {t("Billing.usage.credits")}
            </span>
            <span className="font-medium">
              {overview.aiCredits.balance}
              {trialActive
                ? ` / ${t("Billing.usage.trialCredits", { credits: 100 })}`
                : overview.limits.aiCreditsPerMonth != null &&
                    overview.limits.aiCreditsPerMonth > 0
                  ? ` / ${t("Billing.usage.creditsPerMonth", {
                      credits: overview.limits.aiCreditsPerMonth,
                    })}`
                  : ""}
            </span>
          </div>
        </div>
      </div>

      {overview.plan !== "ENTERPRISE" && (
        <div className="rounded-2xl border border-border/60 bg-card p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-base font-semibold">
              {t("Billing.plans.title")}
            </h3>
            <div className="flex items-center gap-1 rounded-lg bg-muted p-1 text-xs">
              {(["month", "year"] as const).map((i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setInterval(i)}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    interval === i
                      ? "bg-card shadow-xs"
                      : "text-muted-foreground"
                  }`}
                >
                  {i === "month"
                    ? t("Billing.plans.monthly")
                    : t("Billing.plans.annual", { discount: annualDiscount })}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {(["pro", "team"] as const).map((planId) => {
              const isCurrent =
                (planId === "pro" && overview.plan === "PRO") ||
                (planId === "team" && overview.plan === "TEAM");
              const isPaidCurrent =
                isCurrent &&
                overview.status !== "TRIALING" &&
                overview.status !== "CANCELED";
              const hasActiveStripeSub =
                overview.hasStripeCustomer &&
                overview.status === "ACTIVE" &&
                overview.plan !== "FREE";
              const isDisabled =
                isPaidCurrent || paymentFailed || starting !== null;
              const price =
                interval === "month"
                  ? PLANS[planId].priceUsd!
                  : PLANS[planId].annualPriceUsd!;
              const creditsPerMonth = PLANS[planId].limits.aiCreditsPerMonth;
              return (
                <div
                  key={planId}
                  className={`rounded-xl border p-4 ${
                    isCurrent
                      ? "border-primary/60 bg-primary/5"
                      : "border-border/60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">
                      {planId === "pro"
                        ? t("Billing.plans.pro")
                        : t("Billing.plans.team")}
                    </span>
                    {isCurrent && (
                      <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                        <Check className="h-3 w-3" />
                        {trialActive && planId === "pro"
                          ? t("Billing.plans.activeTrialBadge", {
                              days: daysLeft ?? 14,
                            })
                          : t("Billing.plans.current")}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-2xl font-bold">
                    ${price}
                    <span className="text-sm font-normal text-muted-foreground">
                      {interval === "month"
                        ? t("Billing.plans.perMonth")
                        : planId === "team"
                          ? t("Billing.plans.perSeatPerYear")
                          : t("Billing.plans.perYear")}
                    </span>
                  </p>
                  {creditsPerMonth != null && creditsPerMonth > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("Billing.plans.creditsIncluded", {
                        credits: creditsPerMonth,
                      })}
                    </p>
                  )}
                  {planId === "team" && !hasActiveStripeSub && (
                    <label className="mt-2 block text-xs text-muted-foreground">
                      {t("Billing.plans.seats")}
                      <input
                        type="number"
                        min={2}
                        max={999}
                        value={teamSeats}
                        onChange={(e) =>
                          setTeamSeats(
                            Math.min(
                              999,
                              Math.max(2, parseInt(e.target.value || "2", 10)),
                            ),
                          )
                        }
                        className="ml-2 w-20 rounded-md border border-border bg-background px-2 py-1 text-foreground"
                      />
                    </label>
                  )}
                  <Button
                    className="mt-3 w-full"
                    size="sm"
                    disabled={isDisabled}
                    onClick={() =>
                      hasActiveStripeSub
                        ? openPortal()
                        : startCheckout(
                            planId,
                            planId === "team" ? teamSeats : undefined,
                          )
                    }
                  >
                    {starting === planId ||
                    (hasActiveStripeSub && starting === "portal") ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : null}
                    {isPaidCurrent
                      ? t("Billing.plans.currentPlan")
                      : isCurrent && trialActive && planId === "pro"
                        ? t("Billing.plans.trialCurrentButton")
                        : isCurrent && overview.status === "CANCELED"
                          ? t("Billing.plans.resubscribe")
                          : overview.plan === "FREE" ||
                              overview.status === "CANCELED"
                            ? t("Billing.plans.upgrade")
                            : t("Billing.plans.changeTo")}
                  </Button>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {t("Billing.plans.enterpriseNote")}{" "}
            <a
              href="mailto:hola@ordotodo.app"
              className="underline hover:no-underline"
            >
              hola@ordotodo.app
            </a>
          </p>
        </div>
      )}
    </div>
  );
}
