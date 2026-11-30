/**
 * Hook to handle OAuth callback
 *
 * Desktop tokens arrive through `ordo://auth/callback?...` deep links:
 * the OS hands them to the running app and the Tauri deep-link plugin
 * re-emits them to the webview (`deep-link://new-url`). Web builds keep
 * the `window.location.search` path. Both funnel into the same
 * handleAuthCallback below.
 */

import { useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { parseOAuthCallback, storeOAuthTokens } from "@/lib/oauth";
import { desktopBridge } from "@/lib/desktop-bridge";

export function useOAuthCallback() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const processedUrls = useRef<Set<string>>(new Set());

  const handleAuthCallback = useCallback(async (params: Record<string, string>) => {
    const callbackData = parseOAuthCallback(params);

    if (callbackData.error) {
      toast.error(t("Auth.oauthError", { error: callbackData.error }));
      return;
    }

    const success = await storeOAuthTokens(callbackData);

    if (success) {
      // La key real de useCurrentUser es ['user','current']; ['currentUser']
      // cubre la query del auth-provider.
      await queryClient.invalidateQueries({ queryKey: ["user", "current"] });
      await queryClient.invalidateQueries({ queryKey: ["currentUser"] });
      toast.success(t("Auth.oauthSuccess"));
      navigate("/dashboard");
    } else {
      toast.error(t("Auth.oauthFailed"));
    }
  }, [navigate, queryClient, t]);

  const handleDeepLinkUrl = useCallback(
    async (url: string) => {
      // The same URL can arrive twice (launch URLs + live event); process it once.
      if (processedUrls.current.has(url)) return;
      processedUrls.current.add(url);

      const params: Record<string, string> = {};
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return;
      }
      // Solo el callback OAuth legítimo (ordo://auth/callback). Antes
      // cualquier ordo://...?access_token=... fijaba la sesión (session
      // fixation desde una web o proceso local).
      if (
        parsed.protocol !== "ordo:" ||
        parsed.host !== "auth" ||
        parsed.pathname !== "/callback"
      ) {
        return;
      }
      parsed.searchParams.forEach((val, key) => {
        params[key] = val;
      });
      if (params.access_token || params.accessToken || params.token || params.error) {
        await handleAuthCallback(params);
      }
    },
    [handleAuthCallback]
  );

  useEffect(() => {
    // Check if current URL contains oauth callback params (web flow)
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const params: Record<string, string> = {};
      url.searchParams.forEach((val, key) => {
        params[key] = val;
      });
      if (params.access_token || params.accessToken || params.token) {
        handleAuthCallback(params);
      }
    }
  }, [handleAuthCallback]);

  useEffect(() => {
    // ordo:// deep links (desktop). Only the main window handles auth —
    // the mini-timer window loads this same bundle and must stay put.
    if (!desktopBridge.isDesktop() || !desktopBridge.isMainWindow()) {
      return;
    }

    let cancelled = false;
    const unlistenDeepLink = desktopBridge.onDeepLinkUrl((url) => {
      void handleDeepLinkUrl(url);
    });

    // Cold start: the URL may arrive before the listener above exists,
    // so also pick up the URLs the app was launched with.
    void desktopBridge.getDeepLinkLaunchUrls().then((urls) => {
      if (cancelled) return;
      for (const url of urls) {
        void handleDeepLinkUrl(url);
      }
    });

    return () => {
      cancelled = true;
      unlistenDeepLink();
    };
  }, [handleDeepLinkUrl]);
}

export default useOAuthCallback;
