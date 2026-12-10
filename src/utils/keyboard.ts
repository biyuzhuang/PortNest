/** Keyboard activation for non-native controls.
 *
 * Use ONLY on elements that are not natively activatable (div / span with a
 * role="button" or role="menuitem"). Native <button> / <a> already synthesise
 * a click from Enter/Space, so wiring this helper onto them would fire the
 * handler twice.
 *
 * The click is dispatched on currentTarget, which reuses the element's
 * existing onClick handler verbatim — no business logic is duplicated and no
 * event binding is replaced.
 */
export function activateOnKeys(event: KeyboardEvent): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  // Ignore keys bubbling up from nested buttons/inputs (e.g. the delete button
  // inside a preset row) so their own native activation is not doubled.
  if (event.target !== event.currentTarget) return;
  event.preventDefault();
  const target = event.currentTarget as HTMLElement | null;
  if (target && typeof target.click === "function") target.click();
}
