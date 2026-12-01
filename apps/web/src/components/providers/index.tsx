"use client";

import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@ordo-todo/auth-provider";
import { Toaster } from "@ordo-todo/ui";
import { toast } from "sonner";
import {
  MutationCache,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { TimerProvider } from "./timer-provider";
import { TimerSettingsProvider } from "./timer-settings-provider";
import { DevToolsProvider } from "./devtools-provider";
import { DevToolsPanel } from "@/components/devtools";
import { AIFeaturesTourProvider } from "@/components/onboarding/ai-features-tour";
import { useIsMobile } from "@/hooks/use-is-mobile";
import {
  packageApiClient,
  invalidateCsrfToken,
} from "@/lib/package-api-client";

interface ProvidersProps {
  children: React.ReactNode;
}

const PUBLIC_AUTH_ROUTE_RE =
  /^\/(?:[a-z]{2}(?:-[a-zA-Z]{2})?\/)?(?:login|register|forgot-password|reset-password)(?:\/|$)/;

/**
 * Teardown de sesión expirada: el api-client dispara `ordo:session-expired`
 * cuando el refresh con cookie falla. Sin esto la UI quedaba autenticada
 * con una sesión muerta (cada mutación 401, sin redirect).
 *
 * Usa un latch + filtro de rutas públicas + `setQueryData(["currentUser"], null)`
 * en lugar de `queryClient.clear()` para que `AuthProvider` (montado también en
 * `/login`) no reconstruya y refetchee `/users/me` en un bucle infinito 401↔refresh.
 */
function SessionExpiryHandler({
  handledRef,
}: {
  handledRef: MutableRefObject<boolean>;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();

  useEffect(() => {
    const onExpired = () => {
      if (handledRef.current) return;
      const pathname = window.location.pathname;
      if (PUBLIC_AUTH_ROUTE_RE.test(pathname)) return;

      handledRef.current = true;
      void queryClient.cancelQueries();
      queryClient.setQueryData(["currentUser"], null);
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "currentUser",
      });
      const locale = pathname.split("/")[1] || "en";
      router.replace(`/${locale}/login`);
    };
    window.addEventListener("ordo:session-expired", onExpired);
    return () => window.removeEventListener("ordo:session-expired", onExpired);
  }, [handledRef, queryClient, router]);

  return null;
}

export function Providers({ children }: ProvidersProps) {
  const isMobile = useIsMobile();
  const router = useRouter();
  const locale = useLocale();
  const tBilling = useTranslations("Billing");
  const navRef = useRef({ router, locale, ctaLabel: tBilling("limitReachedCta") });
  navRef.current = { router, locale, ctaLabel: tBilling("limitReachedCta") };
  const sessionExpiredHandledRef = useRef(false);
  const [queryClient] = useState(
    () =>
      new QueryClient({
        mutationCache: new MutationCache({
          onError: (error: unknown) => {
            // ODD 012 S4: 402 PLAN_LIMIT_REACHED → toast accionable con CTA
            // directo a /settings/billing. ID fijo para no duplicar toasts.
            const axiosErr = error as {
              response?: {
                status?: number;
                data?: {
                  error?: string;
                  message?: string;
                  upgradeUrl?: string;
                };
              };
            };
            if (
              axiosErr?.response?.status === 402 &&
              axiosErr.response.data?.error === "PLAN_LIMIT_REACHED"
            ) {
              const {
                router: currentRouter,
                locale: currentLocale,
                ctaLabel,
              } = navRef.current;
              const target =
                axiosErr.response.data.upgradeUrl || "/settings/billing";
              toast.error(
                axiosErr.response.data.message || ctaLabel,
                {
                  id: "plan-limit-reached",
                  action: {
                    label: ctaLabel,
                    onClick: () =>
                      currentRouter.push(
                        target.startsWith(`/${currentLocale}/`)
                          ? target
                          : `/${currentLocale}${target.startsWith("/") ? target : `/${target}`}`,
                      ),
                  },
                },
              );
            }
          },
        }),
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000, // 1 minute
            refetchOnWindowFocus: false,
            retry: 1,
          },
          mutations: {
            // Reach OrdoApiClient's fail-fast offline guard immediately instead
            // of pausing silently in MutationCache (ODD 026 honest offline).
            networkMode: "always",
          },
        },
      }),
  );

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem={true}
      storageKey="ordo-theme"
      disableTransitionOnChange={false}
    >
      <QueryClientProvider client={queryClient}>
        <AuthProvider
          platform="web"
          apiClient={packageApiClient}
          queryClient={queryClient}
          onSuccess={(event) => {
            if (event === "login" || event === "register") {
              sessionExpiredHandledRef.current = false;
            }
            // A logged-out session gets a fresh CSRF token on next login;
            // holding the old one breaks the first mutating requests.
            if (event === "logout") invalidateCsrfToken();
          }}
        >
          <SessionExpiryHandler handledRef={sessionExpiredHandledRef} />
          <TimerSettingsProvider>
            <TimerProvider>
              <DevToolsProvider>
                <AIFeaturesTourProvider>
                  {children}
                  {/* En móvil el toast pasa a bottom-center: en top-right tapa
                      la cabecera del drawer, justo donde el usuario acaba de tocar. */}
                  <Toaster
                    richColors
                    position={isMobile ? "bottom-center" : "top-right"}
                  />
                </AIFeaturesTourProvider>
                {process.env.NODE_ENV === "development" && <DevToolsPanel />}
              </DevToolsProvider>
            </TimerProvider>
          </TimerSettingsProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
