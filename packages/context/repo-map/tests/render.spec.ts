import { describe, expect, it } from 'vitest'
import { MAP_HEADER, renderMap } from '../src/render.ts'

/** Deterministic pricing: one token per four characters. */
function price(text: string): number {
  return Math.ceil(text.length / 4)
}

/** A 40-character path (10 tokens under the pricing function). */
function longPath(n: number): string {
  return `${'f'.repeat(36)}${String(n).padStart(4, '0')}.ts`
}

/** A 400-character path (100 tokens under the pricing function). */
const HUGE = 'y'.repeat(400)

describe('renderMap', () => {
  it('renders the header alone for an empty path list', () => {
    expect(renderMap([], { maxTokens: 1000, price })).toEqual({ text: MAP_HEADER, omitted: 0 })
  })

  it('renders every path in order when the budget fits', () => {
    expect(renderMap(['README.md', 'src/index.ts'], { maxTokens: 1000, price })).toEqual({
      text: `${MAP_HEADER}\nREADME.md\nsrc/index.ts`,
      omitted: 0,
    })
  })

  it('drops tail paths beyond the budget and reports the omission count', () => {
    const paths = [longPath(1), longPath(2), longPath(3), longPath(4)]
    const budget = price(`${MAP_HEADER}\n${longPath(1)}\n${longPath(2)}\n... and 2 more files omitted (token budget).`)
    expect(renderMap(paths, { maxTokens: budget, price })).toEqual({
      text: `${MAP_HEADER}\n${longPath(1)}\n${longPath(2)}\n... and 2 more files omitted (token budget).`,
      omitted: 2,
    })
  })

  it('skips one entry too large to join the kept prefix and keeps later small entries', () => {
    const budget = price(`${MAP_HEADER}\nREADME.md\n... and 2 more files omitted (token budget).`)
    expect(renderMap(['README.md', HUGE, 'src/index.ts'], { maxTokens: budget, price })).toEqual({
      text: `${MAP_HEADER}\nREADME.md\n... and 2 more files omitted (token budget).`,
      omitted: 2,
    })
  })

  it('drops kept entries when the omission footer exceeds the remaining budget', () => {
    const budget = price(`${MAP_HEADER}\na.md\n... and 1 more files omitted (token budget).`)
    expect(renderMap(['a.md', HUGE], { maxTokens: budget, price })).toEqual({
      text: `${MAP_HEADER}\na.md\n... and 1 more files omitted (token budget).`,
      omitted: 1,
    })
  })

  it('rebuilds the kept prefix while dropping entries for the footer', () => {
    const budget = price(`${MAP_HEADER}\na.md\n... and 2 more files omitted (token budget).`)
    expect(renderMap(['a.md', 'b.md', HUGE], { maxTokens: budget, price })).toEqual({
      text: `${MAP_HEADER}\na.md\n... and 2 more files omitted (token budget).`,
      omitted: 2,
    })
  })

  it('renders the header alone when every kept entry drops for the footer', () => {
    const budget = price(`${MAP_HEADER}\n... and 3 more files omitted (token budget).`)
    expect(renderMap(['a.md', HUGE, 'b'.repeat(400)], { maxTokens: budget, price })).toEqual({
      text: `${MAP_HEADER}\n... and 3 more files omitted (token budget).`,
      omitted: 3,
    })
  })

  it('returns undefined when not even the header fits', () => {
    expect(renderMap(['a.md'], { maxTokens: price(MAP_HEADER) - 1, price })).toBeUndefined()
  })

  it('returns undefined when the footer cannot fit beside any entry', () => {
    expect(renderMap([HUGE], { maxTokens: price(MAP_HEADER), price })).toBeUndefined()
  })

  it('reports the omission count of every skipped path', () => {
    const budget = price(`${MAP_HEADER}\na.md\n... and 2 more files omitted (token budget).`)
    expect(renderMap(['a.md', HUGE, 'b'.repeat(400)], { maxTokens: budget, price })).toEqual({
      text: `${MAP_HEADER}\na.md\n... and 2 more files omitted (token budget).`,
      omitted: 2,
    })
  })

  it('treats the exact budget boundary as a fit', () => {
    const text = `${MAP_HEADER}\nREADME.md`
    expect(renderMap(['README.md'], { maxTokens: price(text), price })).toEqual({ text, omitted: 0 })
  })
})
