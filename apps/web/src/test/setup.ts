import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach } from "vitest";

// Vitest globals are off, so Testing Library's automatic cleanup is not registered.
afterEach(() => {
  cleanup();
  // Sonner keeps toasts in a module-level store and replays active ones to the next Toaster;
  // dismissing them keeps one test's toasts out of the next.
  toast.dismiss();
});

// jsdom has no ResizeObserver; Radix primitives (checkbox) measure themselves with it.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

// jsdom has no pointer capture; sonner and Radix call it on pointerdown.
for (const method of ["setPointerCapture", "releasePointerCapture"] as const) {
  if (typeof Element.prototype[method] !== "function") Element.prototype[method] = () => undefined;
}
if (typeof Element.prototype.hasPointerCapture !== "function")
  Element.prototype.hasPointerCapture = () => false;
