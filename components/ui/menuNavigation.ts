import type { KeyboardEvent } from "react";

export function navigateMenu(event: KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'));
  if (!items.length) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  let next: number;
  switch (event.key) {
    case "Home": next = 0; break;
    case "End": next = items.length - 1; break;
    case "ArrowRight":
    case "ArrowDown": next = (index + 1) % items.length; break;
    case "ArrowLeft":
    case "ArrowUp": next = index <= 0 ? items.length - 1 : index - 1; break;
    default: return;
  }
  event.preventDefault();
  items[next]?.focus();
}
