import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { OrdoApiClient } from "@ordo-todo/api-client";
import { DesktopApiClient } from "./api-client";

/**
 * D4 (ODD 026): main + mini-timer comparten un refresh token single-use.
 * El mutex cross-window debe garantizar UNA sola llamada de red y que la
 * segunda ventana adopte el resultado (o propague el fallo) sin re-consumir
 * el token, y limpiar credenciales cacheadas al hacer logout.
 */
describe("DesktopApiClient cross-window refresh mutex", () => {
  beforeEach(() => {
    window.localStorage.removeItem("ordo_refresh_lock");
    window.localStorage.removeItem("ordo_refresh_result");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem("ordo_refresh_lock");
    window.localStorage.removeItem("ordo_refresh_result");
  });

  it("two concurrent refreshes hit the network once and share the result", async () => {
    const response = {
      accessToken: "new-access",
      refreshToken: "new-refresh",
      user: {
        id: "user-1",
        email: "a@b.c",
        username: "ab",
        name: "A B",
      },
    };

    const network = vi
      .spyOn(OrdoApiClient.prototype, "refreshToken")
      .mockImplementation(
        () =>
          new Promise((resolve) => setTimeout(() => resolve(response), 150)),
      );

    const main = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });
    const timer = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });

    const [a, b] = await Promise.all([
      main.refreshToken({ refreshToken: "shared-token" }),
      timer.refreshToken({ refreshToken: "shared-token" }),
    ]);

    expect(network).toHaveBeenCalledTimes(1);
    expect(a.accessToken).toBe("new-access");
    expect(b.accessToken).toBe("new-access");
    expect(b.refreshToken).toBe("new-refresh");
    expect(window.localStorage.getItem("ordo_refresh_lock")).toBeNull();
  });

  it("staggered second window arriving after lock release adopts result without re-sending consumed token", async () => {
    const response = {
      accessToken: "rotated-access",
      refreshToken: "rotated-refresh",
      user: { id: "user-1", email: "a@b.c", username: "ab", name: "A B" },
    };

    const network = vi
      .spyOn(OrdoApiClient.prototype, "refreshToken")
      .mockResolvedValue(response as any);

    const main = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });
    const timer = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });

    // Window A completes and releases the lock BEFORE Window B starts
    const first = await main.refreshToken({ refreshToken: "rt-consumed-once" });
    expect(window.localStorage.getItem("ordo_refresh_lock")).toBeNull();

    const second = await timer.refreshToken({ refreshToken: "rt-consumed-once" });
    expect(network).toHaveBeenCalledTimes(1);
    expect(second.accessToken).toBe(first.accessToken);
    expect(second.refreshToken).toBe(first.refreshToken);
  });

  it("propagates refresh failure to waiting window without firing a second network call", async () => {
    const network = vi
      .spyOn(OrdoApiClient.prototype, "refreshToken")
      .mockImplementation(
        () =>
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Refresh token revoked")), 120),
          ),
      );

    const main = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });
    const timer = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });

    const [r1, r2] = await Promise.allSettled([
      main.refreshToken({ refreshToken: "revoked-token" }),
      timer.refreshToken({ refreshToken: "revoked-token" }),
    ]);

    expect(r1.status).toBe("rejected");
    expect(r2.status).toBe("rejected");
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("clears cached refresh credentials on logout", async () => {
    vi.spyOn(OrdoApiClient.prototype, "refreshToken").mockResolvedValue({
      accessToken: "a",
      refreshToken: "r",
      user: { id: "u", email: "e", username: "n", name: "N" },
    } as any);
    vi.spyOn(OrdoApiClient.prototype, "logout").mockResolvedValue(undefined);

    const client = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });
    await client.refreshToken({ refreshToken: "t-logout" });
    expect(window.localStorage.getItem("ordo_refresh_result")).not.toBeNull();

    await client.logout();
    expect(window.localStorage.getItem("ordo_refresh_lock")).toBeNull();
    expect(window.localStorage.getItem("ordo_refresh_result")).toBeNull();
  });

  it("a stale lock does not block a new refresh", async () => {
    window.localStorage.setItem(
      "ordo_refresh_lock",
      JSON.stringify({ owner: "dead-window", ts: Date.now() - 60_000 }),
    );

    const response = {
      accessToken: "fresh",
      refreshToken: "fresh-refresh",
      user: { id: "u", email: "e", username: "n", name: "N" },
    };
    const network = vi
      .spyOn(OrdoApiClient.prototype, "refreshToken")
      .mockResolvedValue(response as any);

    const client = new DesktopApiClient({ baseURL: "http://localhost:3101/api/v1" });
    const result = await client.refreshToken({ refreshToken: "t" });

    expect(network).toHaveBeenCalledTimes(1);
    expect(result.accessToken).toBe("fresh");
  });
});
