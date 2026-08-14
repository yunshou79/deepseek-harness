/**
 * Budgeted rendering of the ranked workspace map.
 *
 * Rendering is pure: it consumes ranked paths in order, keeps entries while
 * the caller-supplied pricing fits the budget, and reports the omission count
 * in a fixed footer. When the footer itself exceeds the remaining budget,
 * already-kept entries drop from the tail until the footer fits; when nothing
 * fits, rendering returns `undefined` so the caller injects no map at all.
 *
 * @module @deepseek-ai/dsh-repo-map/render
 */

/** Fixed model-visible header, pinned verbatim in tests and snapshots. */
export const MAP_HEADER = 'Workspace layout snapshot (most relevant first):'

/** One rendered map and how many discovered paths the budget omitted. */
export interface RenderedMap {
  text: string
  omitted: number
}

/** Rendering controls: the budget and the caller's pricing function. */
export interface RenderMapOptions {
  /** Heuristic token budget the complete rendered text must stay within. */
  maxTokens: number
  /** Prices one candidate text under the same heuristic as the budget. */
  price(text: string): number
}

function footerText(omitted: number): string {
  return `... and ${omitted} more files omitted (token budget).`
}

/**
 * Render a ranked path list within the budget.
 * @param paths - ranked display paths (see {@link module:@deepseek-ai/dsh-repo-map/ranking}).
 * @param options - budget and pricing.
 * @returns the rendered map, or `undefined` when not even the header fits.
 */
export function renderMap(paths: readonly string[], options: RenderMapOptions): RenderedMap | undefined {
  if (options.price(MAP_HEADER) > options.maxTokens) return undefined
  const kept: string[] = []
  let text = MAP_HEADER
  for (const path of paths) {
    const candidate = `${text}\n${path}`
    if (options.price(candidate) > options.maxTokens) continue
    kept.push(path)
    text = candidate
  }
  let omitted = paths.length - kept.length
  while (omitted > 0) {
    const footer = footerText(omitted)
    if (options.price(`${text}\n${footer}`) <= options.maxTokens) {
      return { text: `${text}\n${footer}`, omitted }
    }
    if (kept.length === 0) return undefined
    kept.pop()
    omitted += 1
    text = kept.length === 0 ? MAP_HEADER : `${MAP_HEADER}\n${kept.join('\n')}`
  }
  return { text, omitted }
}
