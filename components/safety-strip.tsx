/** Always visible (P33). One line where it fits; it wraps on a phone, so nothing is cut off. */
export function SafetyStrip({ text }: { text: string }) {
  return (
    <p
      data-testid="safety-strip"
      className="min-h-7 border-b border-line bg-void px-2 py-1 text-center text-[11px]
        leading-[19px] text-balance text-cream max-sm:tracking-tight sm:px-4 sm:text-xs"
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
