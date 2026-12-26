/** Always visible, always one line (P33). A long allergen list scrolls sideways on a phone. */
export function SafetyStrip({ text }: { text: string }) {
  return (
    <p
      data-testid="safety-strip"
      className="overflow-x-auto border-b border-line bg-raised px-2 py-1.5 text-center
        text-[11px] whitespace-nowrap text-muted sm:px-4 sm:text-xs"
    >
      <span
        aria-hidden
        className="mr-2 inline-block size-1.5 rounded-full bg-amber align-middle max-sm:hidden"
      />
      {text}
    </p>
  );
}
