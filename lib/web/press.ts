import type { KeyboardEvent, MouseEvent } from "react";

/**
 * For a button that confirms. The confirmation has to be its own press, not the second half of
 * a double-click or a held Enter.
 */
export const deliberate = (act: () => void) => ({
  onClick: (event: MouseEvent) => {
    if (event.detail <= 1) act();
  },
  onKeyDown: (event: KeyboardEvent) => {
    if (event.repeat) event.preventDefault();
  },
});
