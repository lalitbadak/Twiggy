/** Always visible, always one line (P33). A long allergen list scrolls sideways on a phone. */
export function SafetyStrip({ text }: { text: string }) {
  return (
    <p
      data-testid="safety-strip"
      className="h-7 overflow-x-auto overflow-y-hidden border-b border-line bg-void px-2
        text-center text-[11px] leading-[27px] whitespace-nowrap text-cream max-sm:tracking-tight
        sm:px-4 sm:text-xs"
    >
      <span
        aria-hidden
        className="beat mr-1.5 inline-block size-1.5 rounded-full bg-amber align-middle
          shadow-[0_0_8px_var(--color-amber)] sm:mr-2"
      />
      {text}
    </p>
  );
}
