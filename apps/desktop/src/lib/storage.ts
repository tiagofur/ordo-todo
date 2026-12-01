import type { TokenStorage } from '@ordo-todo/api-client';
import { Store } from '@tauri-apps/plugin-store';

const TOKEN_KEY = 'auth_token';
const REFRESH_TOKEN_KEY = 'refresh_token';
/** Non-secret boolean hint used by synchronous route guards (ProtectedRoute). */
export const SESSION_HINT_KEY = 'ordo_has_session';
const STORE_LOAD_TIMEOUT_MS = 2000;

export function hasSessionHint(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  return (
    localStorage.getItem(SESSION_HINT_KEY) === '1' ||
    !!localStorage.getItem(TOKEN_KEY)
  );
}

export function clearSessionHint(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  localStorage.removeItem(SESSION_HINT_KEY);
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

/**
 * Storage implementation of TokenStorage for Desktop application (ODD 026 D8).
 *
 * - Inside native Tauri shell (`__TAURI_INTERNALS__` present): tokens are stored
 *   exclusively in Tauri's plugin-store (`auth_store.bin`) — NEVER mirrored into
 *   `localStorage` (prevents XSS token exfiltration). Legacy tokens still in
 *   `localStorage` are migrated once on read and immediately removed.
 * - Outside Tauri (browser dev / jsdom tests): falls back to `localStorage`.
 */
export class ElectronStoreTokenStorage implements TokenStorage {
  private store: Store | null = null;
  private storePromise: Promise<Store | null> | null = null;
  private isTauri: boolean;

  constructor() {
    this.isTauri =
      typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    if (this.isTauri) {
      this.storePromise = this.loadStoreWithTimeout();
    }
  }

  private async loadStoreWithTimeout(): Promise<Store | null> {
    try {
      const loaded = await Promise.race([
        Store.load('auth_store.bin'),
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), STORE_LOAD_TIMEOUT_MS),
        ),
      ]);
      this.store = loaded;
      return loaded;
    } catch (err) {
      console.warn('Failed to load Tauri store, falling back to localStorage:', err);
      return null;
    }
  }

  private async getNativeStore(): Promise<Store | null> {
    if (this.store) return this.store;
    if (this.storePromise) return this.storePromise;
    return null;
  }

  private readLegacyLocal(key: string): string | null {
    if (typeof window !== 'undefined' && window.localStorage) {
      return localStorage.getItem(key);
    }
    return null;
  }

  private removeLegacyLocal(key: string): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.removeItem(key);
    }
  }

  private setSessionHint(): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(SESSION_HINT_KEY, '1');
    }
  }

  async getToken(): Promise<string | null> {
    const store = await this.getNativeStore();
    if (store) {
      try {
        const val = await store.get<string>(TOKEN_KEY);
        if (val !== undefined && val !== null) {
          // Ensure no leftover legacy copy remains in localStorage while
          // keeping the non-secret session hint populated across upgrades.
          this.removeLegacyLocal(TOKEN_KEY);
          this.setSessionHint();
          return val;
        }
        // One-time migration from legacy localStorage to Tauri store.
        const legacy = this.readLegacyLocal(TOKEN_KEY);
        if (legacy) {
          await store.set(TOKEN_KEY, legacy);
          await store.save();
          this.removeLegacyLocal(TOKEN_KEY);
          this.setSessionHint();
          return legacy;
        }
        return null;
      } catch (e) {
        console.warn('Error reading token from Tauri store:', e);
      }
    }
    return this.readLegacyLocal(TOKEN_KEY);
  }

  async setToken(token: string): Promise<void> {
    const store = await this.getNativeStore();
    if (store) {
      try {
        await store.set(TOKEN_KEY, token);
        await store.save();
        // Native shell: never mirror the raw token into localStorage.
        this.removeLegacyLocal(TOKEN_KEY);
        this.setSessionHint();
        return;
      } catch (e) {
        console.warn('Error writing token to Tauri store:', e);
      }
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(TOKEN_KEY, token);
      this.setSessionHint();
    }
  }

  async removeToken(): Promise<void> {
    const store = await this.getNativeStore();
    if (store) {
      try {
        await store.delete(TOKEN_KEY);
        await store.save();
      } catch (e) {
        console.warn('Error removing token from Tauri store:', e);
      }
    }
    this.removeLegacyLocal(TOKEN_KEY);
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.removeItem(SESSION_HINT_KEY);
    }
  }

  async getRefreshToken(): Promise<string | null> {
    const store = await this.getNativeStore();
    if (store) {
      try {
        const val = await store.get<string>(REFRESH_TOKEN_KEY);
        if (val !== undefined && val !== null) {
          this.removeLegacyLocal(REFRESH_TOKEN_KEY);
          return val;
        }
        // One-time migration from legacy localStorage to Tauri store.
        const legacy = this.readLegacyLocal(REFRESH_TOKEN_KEY);
        if (legacy) {
          await store.set(REFRESH_TOKEN_KEY, legacy);
          await store.save();
          this.removeLegacyLocal(REFRESH_TOKEN_KEY);
          return legacy;
        }
        return null;
      } catch (e) {
        console.warn('Error reading refresh token from Tauri store:', e);
      }
    }
    return this.readLegacyLocal(REFRESH_TOKEN_KEY);
  }

  async setRefreshToken(token: string): Promise<void> {
    const store = await this.getNativeStore();
    if (store) {
      try {
        await store.set(REFRESH_TOKEN_KEY, token);
        await store.save();
        // Native shell: never mirror the refresh token into localStorage.
        this.removeLegacyLocal(REFRESH_TOKEN_KEY);
        return;
      } catch (e) {
        console.warn('Error writing refresh token to Tauri store:', e);
      }
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(REFRESH_TOKEN_KEY, token);
    }
  }

  async removeRefreshToken(): Promise<void> {
    const store = await this.getNativeStore();
    if (store) {
      try {
        await store.delete(REFRESH_TOKEN_KEY);
        await store.save();
      } catch (e) {
        console.warn('Error removing refresh token from Tauri store:', e);
      }
    }
    this.removeLegacyLocal(REFRESH_TOKEN_KEY);
  }
}

export const TauriTokenStorage = ElectronStoreTokenStorage;
