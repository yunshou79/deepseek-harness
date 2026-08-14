import { describe, expect, it } from 'vitest'
import { describeFailure, RepoMapError } from '../src/errors.ts'

describe('repo-map failure vocabulary', () => {
  it('carries the stable code on typed failures', () => {
    const error = new RepoMapError('listing broke', 'REPO_MAP_FAILED', { cause: new Error('root') })
    expect(error).toMatchObject({ message: 'listing broke', code: 'REPO_MAP_FAILED' })
    expect(error.cause).toMatchObject({ message: 'root' })
  })

  it('prefers the error message', () => {
    expect(describeFailure(new Error('boom'))).toBe('boom')
  })

  it('stringifies non-Error throws', () => {
    expect(describeFailure('plain string failure')).toBe('plain string failure')
    expect(describeFailure(42)).toBe('42')
  })
})
