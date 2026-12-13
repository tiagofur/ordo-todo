/**
 * true si hay un diálogo modal abierto (Radix `data-state="open"` o un
 * `role="dialog"` nativo con `aria-modal`). Los tours automáticos lo usan
 * para no abrirse encima de un diálogo que el usuario está usando.
 */
export function isModalDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  return !!document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"]',
  );
}
