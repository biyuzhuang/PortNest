/** One document-level focus guard for every modal dialog in the app.
 *
 * Installed once from src/index.tsx, so it covers both the main window and the
 * standalone settings window without touching any component's event logic.
 * It does three things and nothing else:
 *   1. when a dialog with aria-modal="true" appears, move focus inside it if
 *      the component did not already focus something there;
 *   2. keep Tab / Shift+Tab inside the topmost visible dialog;
 *   3. return focus to the element that opened the dialog when it closes.
 * Dialogs without aria-modal, inline regions and the rest of the app keep
 * their existing keyboard behaviour unchanged.
 */

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function isVisible(el: Element): boolean {
  return (el as HTMLElement).getClientRects().length > 0;
}

function topDialog(): HTMLElement | null {
  const all = Array.from(
    document.querySelectorAll<HTMLElement>('[aria-modal="true"]'),
  ).filter(isVisible);
  return all.length ? all[all.length - 1] : null;
}

function focusableInside(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);
}

export function installFocusManager(): () => void {
  let opener: HTMLElement | null = null;
  let hadDialog = false;
  let frame = 0;

  const restore = () => {
    if (opener && document.contains(opener)) opener.focus();
    opener = null;
  };

  const sync = () => {
    const dialog = topDialog();
    if (dialog) {
      if (!hadDialog) {
        hadDialog = true;
        const active = document.activeElement as HTMLElement | null;
        opener = active && !dialog.contains(active) ? active : null;
      }
      if (!dialog.contains(document.activeElement)) {
        const first = focusableInside(dialog)[0];
        if (first) first.focus();
      }
    } else if (hadDialog) {
      hadDialog = false;
      restore();
    }
  };

  // Terminal output, streamed AI text and hover transitions mutate the DOM
  // constantly. Only react when a dialog could actually have appeared,
  // disappeared or flipped aria-modal, so idle repaints stay free.
  const schedule = (records: MutationRecord[]) => {
    const relevant = records.some(record => {
      if (record.type === "attributes") return true;
      const touches = (nodes: NodeList) => Array.from(nodes).some(node => {
        const el = node as Element;
        if (node.nodeType !== 1 || !el.matches) return false;
        return el.matches('[aria-modal]') || !!el.querySelector?.('[aria-modal]');
      });
      return touches(record.addedNodes) || touches(record.removedNodes);
    });
    if (!relevant || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab") return;
    const dialog = topDialog();
    if (!dialog) return;
    const items = focusableInside(dialog);
    if (!items.length) return;
    const active = document.activeElement as HTMLElement | null;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  // Only structural changes and aria-modal flips matter. Watching `style` or
  // `class` would wake this on every terminal paint or hover transition.
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-modal"],
  });
  document.addEventListener("keydown", onKeyDown, true);

  return () => {
    observer.disconnect();
    document.removeEventListener("keydown", onKeyDown, true);
    if (frame) cancelAnimationFrame(frame);
    restore();
  };
}
