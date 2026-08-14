/**
 * Shared scriptable subprocess fakes for repo-map tests. Fixtures live here
 * because both the discovery suite and the plugin-behavior suite script the
 * same seam shapes; importing a spec re-registers its describes.
 */

import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type {
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessOutputRead,
  SubprocessOutputReader,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'

/** One scripted listing run: its outcome and the collect-stream contents. */
export interface ScriptedRun {
  outcome: SubprocessOutcome | Promise<SubprocessOutcome>
  stdout?: { text: string; lossy?: boolean }
  stderr?: { text: string; lossy?: boolean }
  /** Drop the collect readers entirely (the defensive no-streams branch). */
  dropReaders?: boolean
}

/** A fixed-response collect-mode reader: discovery reads each stream once, from 0. */
class FakeReader implements SubprocessOutputReader {
  constructor(private readonly stream: { text: string; lossy?: boolean }) {}

  readFrom(_fromByte: number): SubprocessOutputRead {
    return {
      text: this.stream.text,
      nextOffset: 0,
      lossy: this.stream.lossy ?? false,
    }
  }
}

/**
 * A scriptable subprocess handle: `done` settles with the scripted outcome,
 * and the spec's abort signal marks the handle terminated — mirroring the
 * seam's abort-to-terminate escalation.
 */
export class FakeHandle implements SubprocessHandle {
  readonly pid = 4242
  readonly stdin = undefined
  readonly stdout = undefined
  readonly stderr = undefined
  readonly collected: SubprocessHandle['collected']
  readonly done: Promise<SubprocessOutcome>
  /** True when the spec's abort signal fired the termination path. */
  terminated = false

  constructor(spec: SubprocessSpawnSpec, run: ScriptedRun) {
    spec.signal?.addEventListener('abort', () => { this.terminated = true }, { once: true })
    if (run.dropReaders === true) {
      this.collected = {}
    } else {
      this.collected = {
        stdout: new FakeReader(run.stdout ?? { text: '' }),
        stderr: new FakeReader(run.stderr ?? { text: '' }),
      }
    }
    this.done = Promise.resolve(run.outcome)
  }

  terminate(): void {
    this.terminated = true
  }

  waitForExit(_signal?: AbortSignal): Promise<boolean> {
    return Promise.resolve(true)
  }
}

/**
 * A scriptable fake subprocess service: `spawn()` records every spec and
 * returns a handle scripted by the armed `handler`. Discovery must never
 * spawn outside one awaited foreground call, so every test can assert on the
 * exact spawn specs and settled handles.
 */
export class FakeSubprocess extends SubprocessRuntime {
  spawns: SubprocessSpawnSpec[] = []
  handles: FakeHandle[] = []
  /** Arms the per-spawn script; a `{ reject }` return scripts a spawn-level failure. */
  handler: (spec: SubprocessSpawnSpec, index: number) => ScriptedRun | { reject: Error } =
    () => ({ outcome: { exitCode: 0, signal: null } })
  /** When true, `spawn()` throws synchronously (the NUL-argv launch domain). */
  syncThrow = false

  override spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    if (this.syncThrow) throw new Error('fake spawn failure')
    // Mirror the seam's launch contract: a spec whose signal is already
    // aborted throws synchronously instead of spawning an unescalatable tree.
    if (spec.signal?.aborted) throw new Error('aborted before spawn')
    this.spawns.push(spec)
    const scripted = this.handler(spec, this.spawns.length - 1)
    if ('reject' in scripted) {
      return {
        pid: -1,
        stdin: undefined,
        stdout: undefined,
        stderr: undefined,
        collected: {},
        done: Promise.reject(scripted.reject),
        terminate: () => {},
        waitForExit: () => Promise.resolve(true),
      }
    }
    const handle = new FakeHandle(spec, scripted)
    this.handles.push(handle)
    return handle
  }

  override async resolveExecutable(command: string): Promise<string> {
    return command
  }

  override spawnTerminal(): Promise<never> {
    throw new Error('repo-map lists files, never terminals')
  }
}
