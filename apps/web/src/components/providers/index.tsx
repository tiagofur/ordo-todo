"use client";

import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@ordo-todo/auth-provider";
import { Toaster } from "@ordo-todo/ui";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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

/**
 * Teardown de sesión expirada: el api-client dispara `ordo:session-expired`
 * cuando el refresh con cookie falla. Sin esto la UI quedaba autenticada
 * con una sesión muerta (cada mutación 401, sin redirect).
 */
function SessionExpiryHandler() {
  const queryClient = useQueryClient();
  const router = useRouter();

  useEffect(() => {
    const onExpired = () => {
      queryClient.clear();
      const locale = window.location.pathname.split("/")[1] || "en";
      router.replace(`/${locale}/login`);
    };
    window.addEventListener("ordo:session-expired", onExpired);
    return () => window.removeEventListener("ordo:session-expired", onExpired);
  }, [queryClient, router]);

  return null;
}

export function Providers({ children }: ProvidersProps) {
  const isMobile = useIsMobile();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000, // 1 minute
            refetchOnWindowFocus: false,
            retry: 1,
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
            // A logged-out session gets a fresh CSRF token on next login;
            // holding the old one breaks the first mutating requests.
            if (event === "logout") invalidateCsrfToken();
          }}
        >
          <SessionExpiryHandler />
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
