/** The confidence score as shown everywhere: one decimal ("52.5"), 100 without one. Rule weights
 * are multiples of 2.5 in practice, so one decimal is exact while lists stay narrow. */
export function formatScore(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return '--';
  const clamped = Math.max(0, Math.min(100, score));
  return clamped >= 100 ? '100' : clamped.toFixed(1);
}
