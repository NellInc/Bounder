// Keyboard focus for both simulator views. Presentation only.
export const focusWithoutScroll = (element) => {
  try {
    element.focus({ preventScroll: true });
  } catch (error) {
    console.warn("Bounder could not move keyboard focus", error);
  }
};

// Before a control disables itself, move keyboard focus to a sensible neighbour so focus never
// falls back to the document body.
export const disableKeepingFocus = (control, fallback) => {
  if (document.activeElement === control && fallback && !fallback.disabled) focusWithoutScroll(fallback);
  control.disabled = true;
};
