/**
 * Desktop API Client
 *
 * Uses the shared OrdoApiClient from @ordo-todo/api-client with
 * Electron-specific token storage.
 */

import {
  OrdoApiClient,
  type ClientConfig,
  type AuthResponse,
  type RefreshTokenDto,
  type TokenStorage,
} from "@ordo-todo/api-client";
import { ElectronStoreTokenStorage, clearSessionHint } from "./storage";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3101/api/v1";

/**
 * Desktop-specific API client with Electron storage
 *
 * Extends the base client only with endpoints the shared package does not
 * expose yet (legacy slug route, upload progress, plain analytics,
 * task sharing links, report generation). Everything else is inherited
 * from OrdoApiClient — do not re-add duplicates here.
 */
const REFRESH_LOCK_KEY = "ordo_refresh_lock";
const REFRESH_RESULT_KEY = "ordo_refresh_result";
const REFRESH_RESULT_TTL_MS = 30_000;
const REFRESH_LOCK_STALE_MS = 35_000;
const REFRESH_WAIT_TIMEOUT_MS = 32_000;

interface RefreshLockRecord {
  owner: string;
  ts: number;
}

interface RefreshResultRecord {
  ts: number;
  consumedFingerprint: string;
  status: "ok" | "error";
  response?: AuthResponse;
  message?: string;
}

function tokenFingerprint(token: string): string {
  // Deterministic non-secret fingerprint for correlating concurrent/staggered
  // refreshes of the exact same single-use refresh token.
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${token.length}:${(hash >>> 0).toString(36)}`;
}

function safeReadJson<T>(key: string): T | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Storage quota / privacy mode must never discard rotated tokens.
  }
}

function safeRemoveItem(key: string): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors during cleanup.
  }
}

export function clearCrossWindowRefreshCache(): void {
  safeRemoveItem(REFRESH_LOCK_KEY);
  safeRemoveItem(REFRESH_RESULT_KEY);
}

function unwrapTemplate<T>(raw: T): T {
  if (raw && typeof raw === "object" && "props" in raw && (raw as { props?: unknown }).props) {
    return (raw as { props: T }).props;
  }
  return raw;
}

export class DesktopApiClient extends OrdoApiClient {
  private readonly desktopStorage?: TokenStorage;

  constructor(config: ClientConfig) {
    super(config);
    this.desktopStorage = config.tokenStorage;
  }

  /**
   * Mutex de refresh entre ventanas (main + mini-timer comparten el mismo
   * refresh token single-use). Usa Web Locks API (`navigator.locks`) cuando
   * está disponible y fallback por `localStorage` con huella del token
   * consumido, propagación de errores y limpieza al hacer logout.
   */
  async refreshToken(data: RefreshTokenDto): Promise<AuthResponse> {
    const fingerprint = tokenFingerprint(data.refreshToken);
    const isNativeTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

    const checkCachedResult = async (): Promise<
      { hit: true; response: AuthResponse } | { hit: false }
    > => {
      const result = safeReadJson<RefreshResultRecord>(REFRESH_RESULT_KEY);
      if (
        !result ||
        result.consumedFingerprint !== fingerprint ||
        Date.now() - result.ts > REFRESH_RESULT_TTL_MS
      ) {
        return { hit: false };
      }
      if (result.status === "ok") {
        if (result.response?.accessToken) {
          return { hit: true, response: result.response };
        }
        // Native Tauri: no tokens are written into localStorage; read the
        // rotated tokens directly from the shared Tauri plugin-store.
        const [accessToken, refreshToken] = this.desktopStorage
          ? await Promise.all([
              this.desktopStorage.getToken(),
              this.desktopStorage.getRefreshToken(),
            ])
          : [null, null];
        if (accessToken) {
          return {
            hit: true,
            response: {
              accessToken,
              refreshToken: refreshToken ?? undefined,
            } as AuthResponse,
          };
        }
      }
      if (result.status === "error") {
        throw new Error(result.message || "Token refresh failed");
      }
      return { hit: false };
    };

    // Fast path: another window already refreshed (or failed) this exact token
    // moments ago (closes the staggered race after lock release).
    const immediate = await checkCachedResult();
    if (immediate.hit) {
      return immediate.response;
    }

    const executeRefresh = async (): Promise<AuthResponse> => {
      // Re-check inside critical section after waiting for the lock.
      const inside = await checkCachedResult();
      if (inside.hit) {
        return inside.response;
      }

      try {
        const response = await super.refreshToken(data);
        // Native Tauri (D8): never mirror tokens into localStorage. Persist
        // only a non-secret status marker so sibling windows read from the
        // shared Tauri store (`auth_store.bin`).
        safeWriteJson(REFRESH_RESULT_KEY, {
          ts: Date.now(),
          consumedFingerprint: fingerprint,
          status: "ok",
          ...(isNativeTauri ? {} : { response }),
        } satisfies RefreshResultRecord);
        return response;
      } catch (err) {
        safeWriteJson(REFRESH_RESULT_KEY, {
          ts: Date.now(),
          consumedFingerprint: fingerprint,
          status: "error",
          message: err instanceof Error ? err.message : "Token refresh failed",
        } satisfies RefreshResultRecord);
        throw err;
      }
    };

    // Prefer atomic Web Locks API across webviews sharing the origin.
    const webLocks =
      typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (webLocks && typeof webLocks.request === "function") {
      return webLocks.request("ordo_refresh", () => executeRefresh());
    }

    // Fallback when navigator.locks is unavailable (e.g. jsdom tests):
    const ownerId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const start = Date.now();
    const lock = safeReadJson<RefreshLockRecord>(REFRESH_LOCK_KEY);
    const lockStale = !lock || Date.now() - lock.ts > REFRESH_LOCK_STALE_MS;

    if (lockStale) {
      safeWriteJson(REFRESH_LOCK_KEY, {
        owner: ownerId,
        ts: Date.now(),
      } satisfies RefreshLockRecord);
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 60));
      if (safeReadJson<RefreshLockRecord>(REFRESH_LOCK_KEY)?.owner === ownerId) {
        try {
          return await executeRefresh();
        } finally {
          if (
            safeReadJson<RefreshLockRecord>(REFRESH_LOCK_KEY)?.owner === ownerId
          ) {
            safeRemoveItem(REFRESH_LOCK_KEY);
          }
        }
      }
    }

    // Another window owns the fallback lock: wait for its published outcome.
    while (Date.now() - start < REFRESH_WAIT_TIMEOUT_MS) {
      await new Promise((r) => setTimeout(r, 50));
      const published = await checkCachedResult();
      if (published.hit) {
        return published.response;
      }
      if (!safeReadJson<RefreshLockRecord>(REFRESH_LOCK_KEY)) {
        // Lock released — re-check one last time before giving up.
        const finalCheck = await checkCachedResult();
        if (finalCheck.hit) {
          return finalCheck.response;
        }
        break;
      }
    }

    return executeRefresh();
  }

  override async logout(): Promise<void> {
    clearCrossWindowRefreshCache();
    return super.logout();
  }

  // Public method to access base URL
  getBaseUrl(): string {
    return this.axios.defaults.baseURL || "";
  }

  // ============ WORKSPACE ENDPOINTS ============

  async getWorkspaceBySlugLegacy(slug: string) {
    const response = await this.axios.get(`/workspaces/slug/${slug}`);
    return response.data;
  }

  // ============ ANALYTICS ============

  async getAnalytics(params?: { startDate?: string; endDate?: string }) {
    const response = await this.axios.get("/analytics", { params });
    return response.data;
  }

  // ============ TASK SHARING ============

  async generateShareToken(taskId: string) {
    const response = await this.axios.post(`/tasks/${taskId}/share`);
    return response.data;
  }

  async getSharedTask(token: string) {
    const response = await this.axios.get(`/tasks/share/${token}`);
    return response.data;
  }

  async getShareUrl(taskId: string) {
    const shareData = await this.generateShareToken(taskId);
    const baseUrl = this.getBaseUrl().endsWith("/api/v1")
      ? this.getBaseUrl().slice(0, -7) // Remove '/api/v1'
      : this.getBaseUrl();
    return `${baseUrl}/share/task/${shareData.token}`;
  }

  // ============ FILE UPLOADS ============

  async uploadFile(
    taskId: string,
    file: File,
    onProgress?: (progress: number) => void,
  ) {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("taskId", taskId);

    const response = await this.axios.post("/attachments/upload", formData, {
      headers: {
        "Content-Type": "multipart/form-data",
      },
      onUploadProgress: (progressEvent) => {
        if (onProgress && progressEvent.total) {
          const progress = Math.round(
            (progressEvent.loaded * 100) / progressEvent.total,
          );
          onProgress(progress);
        }
      },
    });

    return response.data;
  }

  // ============ TEMPLATES ============

  async getTemplates(workspaceId: string) {
    const response = await this.axios.get("/templates", {
      params: { workspaceId },
    });
    return Array.isArray(response.data)
      ? response.data.map(unwrapTemplate)
      : response.data;
  }

  async getTemplate(id: string) {
    const response = await this.axios.get(`/templates/${id}`);
    return unwrapTemplate(response.data);
  }

  async createTemplate(data: object) {
    const response = await this.axios.post("/templates", data);
    return unwrapTemplate(response.data);
  }

  async updateTemplate(id: string, data: object) {
    const response = await this.axios.patch(`/templates/${id}`, data);
    return unwrapTemplate(response.data);
  }

  async deleteTemplate(id: string) {
    await this.axios.delete(`/templates/${id}`);
  }

  // ============ REPORTS ============

  async generateReport(params: { type: "WEEKLY" | "MONTHLY"; scope: string }) {
    const response = await this.axios.post("/reports/generate", params);
    return response.data;
  }
}

import { QueryClient } from "@tanstack/react-query";

let queryClientInstance: QueryClient | null = null;

export const registerQueryClient = (client: QueryClient) => {
  queryClientInstance = client;
};

// El 401 del propio logout dentro de onAuthError re-entra aquí; sin guardia,
// la promesa original no resuelve nunca y las pantallas quedan en loading.
let handlingAuthError = false;

export const apiClient = new DesktopApiClient({
  baseURL: API_URL,
  tokenStorage: new ElectronStoreTokenStorage(),
  onTokenRefresh: (response) => {
    console.log("[API Client] Token refreshed successfully");
  },
  onAuthError: async () => {
    if (handlingAuthError) return;
    handlingAuthError = true;
    try {
      console.log("[API Client] Auth error - token expired or invalid");
      // 1. Limpieza local síncrona PRIMERO: los guards leen hasSessionHint en
      // cada render; si el storage de Tauri se cuelga, esto garantiza que la
      // próxima pintura ya ve hasToken=false en vez de un spinner eterno.
      try {
        clearSessionHint();
        clearCrossWindowRefreshCache();
      } catch {
        // Sin DOM/privacidad estricta: sigue con el resto del teardown.
      }

      // 2. Logout best-effort con techo: nunca puede colgar el teardown.
      try {
        await Promise.race([
          apiClient.logout(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("logout timeout")), 5000),
          ),
        ]);
      } catch {
        // La sesión ya no es válida: basta con limpiar el estado local.
      }

      if (queryClientInstance) {
        queryClientInstance.clear();
      }

      // 3. Salida dura a /auth: desmonta los guards y corta cualquier
      // tormenta clear→refetch antes de que pinte otro spinner.
      if (
        typeof window !== "undefined" &&
        !window.location.hash.startsWith("#/auth")
      ) {
        window.location.hash = "#/auth";
      }
    } finally {
      handlingAuthError = false;
    }
  },
});

export const getApiUrl = () => API_URL;
