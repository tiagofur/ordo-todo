import { afterEach, describe, expect, it } from "vitest";
import { isModalDialogOpen } from "../is-modal-dialog-open";

describe("isModalDialogOpen", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("false sin diálogos", () => {
    expect(isModalDialogOpen()).toBe(false);
  });

  it("detecta un diálogo Radix abierto", () => {
    document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
    expect(isModalDialogOpen()).toBe(true);
  });

  it("ignora un diálogo Radix cerrado", () => {
    document.body.innerHTML = '<div role="dialog" data-state="closed"></div>';
    expect(isModalDialogOpen()).toBe(false);
  });

  it("detecta un diálogo modal nativo (aria-modal)", () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(isModalDialogOpen()).toBe(true);
  });
});
