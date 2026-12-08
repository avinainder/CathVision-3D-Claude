// "Suggested angle" hook for the Fluoro pane.
//
// The app had no next-angle / suggested-angle feature, so this is the single
// integration point for one. Today it returns the view with the least
// foreshortening of the selected segment (mild penalty for steep angles) from
// the fluoro core. A smarter planner (vessel overlap, C-arm reach, previous
// runs) can replace getSuggestedAngle without touching the UI.
import { suggestAngle } from '../fluoro/foreshortening.js';

/**
 * @param {{ segment?: number[][] }} ctx segment = centreline points in LPS mm
 * @returns {{ alpha, beta, percent, source } | null} α > 0 LAO, β > 0 CRA
 */
export function getSuggestedAngle(ctx) {
  if (!ctx?.segment || ctx.segment.length < 2) return null;
  const s = suggestAngle(ctx.segment, { step: 2 });
  return { ...s, source: 'min-foreshortening' };
}
