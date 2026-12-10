// How big B3 may be drawn. Kept free of the browser so the rule can be tested.

/**
 * B3 is drawn on a 96 x 94 grid and is only ever shown at a whole number of device pixels per
 * sprite pixel. The compact size is the smallest such size that is still at least 44 CSS pixels
 * wide: 48 on a 2x screen, 64 on a 3x screen. On a 1x screen there is no smaller exact size, so
 * compact and full are the same 96.
 */
export function compactWidth(dpr: number): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  let k = 1;
  while ((96 * k) / ratio < 44) k += 1;
  return (96 * k) / ratio;
}
