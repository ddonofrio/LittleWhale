import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import { parseSummary } from '../src/prompt.ts'

describe('compact plain-language report output', () => {
  const response = (progress: string[]) => JSON.stringify({ progress, uncertainties: [], userActions: [] })
  it('accepts short English output and preserves empty optional groups', () => {
    const summary = parseSummary(
      response([
        'Opening another plan now keeps the selected task.',
        'Next, check that older plans still open.',
      ]),
    )
    expect(summary.progress).toHaveLength(2)
    expect(summary.uncertainties).toEqual([])
  })
  it('rejects long sentences, code and more than four progress entries', () => {
    expect(() => parseSummary(response(['Ready.', 'x'.repeat(321)]))).toThrow()
    expect(() => parseSummary(response(['Changed `activeTreeId`.']))).toThrow()
    expect(() => parseSummary(response(['The guide is ready.\nCheck it now.']))).toThrow()
    expect(() => parseSummary(response(['One.', 'Two.', 'Three.', 'Four.', 'Five.']))).toThrow()
    expect(() => parseSummary(response(['x'.repeat(321)]))).toThrow()
    expect(parseSummary(response(['x'.repeat(320)])).progress).toHaveLength(1)
  })
  it('rejects an oversized malformed report without expanding its repair diagnostics per entry', () => {
    try {
      parseSummary(
        JSON.stringify({ progress: Array(20000).fill(null), uncertainties: [], userActions: [] }),
      )
    } catch (error: unknown) {
      if (!(error instanceof ZodError)) throw error
      expect(error.issues.length).toBeLessThanOrEqual(4)
      expect(error.message.length).toBeLessThan(4096)
      return
    }
    throw new Error('An oversized malformed report must fail validation')
  })
  it('keeps bounded useful sentences without a format retry for a small word-count overrun', () => {
    const progress = [
      'The restart check passed.',
      'The saved plan and all its completed tasks were still present when the user opened the same session after a restart.',
    ]
    expect(progress[1]?.split(' ').length).toBeGreaterThan(20)
    expect(parseSummary(response(progress)).progress).toEqual(progress)
    expect(parseSummary(response(['x'.repeat(101)])).progress).toHaveLength(1)
    expect(parseSummary(response(['The guide is ready. Check it now.'])).progress).toHaveLength(1)
  })
  it('keeps a short preview and accepts supporting evidence, limits and a decided next step', () => {
    const progress = [
      'The planner keeps saved changes after restart.',
      'A restart check preserved the edited plan and completed work.',
      'Recovery after an interrupted save still needs a check.',
      'Next, test that interruption before the release.',
    ]
    expect(parseSummary(response(progress)).progress).toEqual(progress)
  })
})
