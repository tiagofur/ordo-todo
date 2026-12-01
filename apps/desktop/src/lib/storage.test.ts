import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Store } from '@tauri-apps/plugin-store';
import {
  ElectronStoreTokenStorage,
  SESSION_HINT_KEY,
  hasSessionHint,
  clearSessionHint,
} from './storage';

vi.mock('@tauri-apps/plugin-store', () => ({
  Store: {
    load: vi.fn(),
  },
}));

describe('TauriTokenStorage', () => {
  let storage: ElectronStoreTokenStorage;

  beforeEach(() => {
    localStorage.clear();
    storage = new ElectronStoreTokenStorage();
  });

  it('should store and retrieve token via localStorage fallback', async () => {
    const mockToken = 'test-token-123';
    await storage.setToken(mockToken);

    const token = await storage.getToken();
    expect(token).toBe(mockToken);
  });

  it('should remove token', async () => {
    await storage.setToken('test-token');
    await storage.removeToken();

    const token = await storage.getToken();
    expect(token).toBeNull();
  });

  it('should store and retrieve refresh token', async () => {
    const mockToken = 'test-refresh-token-456';
    await storage.setRefreshToken(mockToken);

    const token = await storage.getRefreshToken();
    expect(token).toBe(mockToken);
  });

  it('should remove refresh token', async () => {
    await storage.setRefreshToken('test-refresh-token');
    await storage.removeRefreshToken();

    const token = await storage.getRefreshToken();
    expect(token).toBeNull();
  });

  describe('native Tauri shell isolation (ODD 026 D8)', () => {
    const originalTauri = (window as unknown as Record<string, unknown>)
      .__TAURI_INTERNALS__;

    function createFakeStore() {
      const map = new Map<string, unknown>();
      return {
        map,
        get: vi.fn(async (k: string) => map.get(k)),
        set: vi.fn(async (k: string, v: unknown) => {
          map.set(k, v);
        }),
        delete: vi.fn(async (k: string) => {
          map.delete(k);
        }),
        save: vi.fn(async () => {}),
      };
    }

    beforeEach(() => {
      vi.clearAllMocks();
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    });

    afterEach(() => {
      if (originalTauri !== undefined) {
        (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ =
          originalTauri;
      } else {
        delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      }
    });

    it('writes tokens ONLY to Tauri store and never mirrors them to localStorage', async () => {
      const fakeStore = createFakeStore();
      vi.mocked(Store.load).mockResolvedValue(fakeStore as unknown as Store);

      const nativeStorage = new ElectronStoreTokenStorage();
      await nativeStorage.setToken('access-secret');
      await nativeStorage.setRefreshToken('refresh-secret');

      expect(fakeStore.map.get('auth_token')).toBe('access-secret');
      expect(fakeStore.map.get('refresh_token')).toBe('refresh-secret');
      expect(localStorage.getItem('auth_token')).toBeNull();
      expect(localStorage.getItem('refresh_token')).toBeNull();
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1');
      expect(hasSessionHint()).toBe(true);

      await nativeStorage.removeToken();
      expect(hasSessionHint()).toBe(false);
    });

    it('migrates legacy localStorage tokens into Tauri store and deletes them from localStorage', async () => {
      const fakeStore = createFakeStore();
      vi.mocked(Store.load).mockResolvedValue(fakeStore as unknown as Store);

      localStorage.setItem('auth_token', 'legacy-access');
      localStorage.setItem('refresh_token', 'legacy-refresh');

      const nativeStorage = new ElectronStoreTokenStorage();
      expect(await nativeStorage.getToken()).toBe('legacy-access');
      expect(await nativeStorage.getRefreshToken()).toBe('legacy-refresh');

      expect(fakeStore.map.get('auth_token')).toBe('legacy-access');
      expect(fakeStore.map.get('refresh_token')).toBe('legacy-refresh');
      expect(localStorage.getItem('auth_token')).toBeNull();
      expect(localStorage.getItem('refresh_token')).toBeNull();
      expect(hasSessionHint()).toBe(true);

      clearSessionHint();
      expect(hasSessionHint()).toBe(false);
    });

    it('preserves session hint on upgrade when Tauri store already has token and legacy localStorage copy is cleaned', async () => {
      const fakeStore = createFakeStore();
      fakeStore.map.set('auth_token', 'existing-native-token');
      vi.mocked(Store.load).mockResolvedValue(fakeStore as unknown as Store);

      // Simulate pre-upgrade state: both native store and legacy localStorage had token,
      // and ordo_has_session did not exist yet.
      localStorage.setItem('auth_token', 'existing-native-token');
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull();

      const nativeStorage = new ElectronStoreTokenStorage();
      expect(await nativeStorage.getToken()).toBe('existing-native-token');

      expect(localStorage.getItem('auth_token')).toBeNull();
      expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1');
      expect(hasSessionHint()).toBe(true);
    });
  });
});
