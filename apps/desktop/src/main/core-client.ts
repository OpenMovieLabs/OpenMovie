import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import {
  coreResponseSchema,
  type CoreCommand,
  type CoreError,
  type CoreResponse,
} from '@openmovie/contracts';

import { writeProcessOutput } from './process-output.js';

type PendingRequest = {
  resolve: (response: CoreResponse) => void;
  reject: (error: Error) => void;
  timeout?: NodeJS.Timeout;
};

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
export type CoreRequest = WithoutId<CoreCommand>;

export class CoreClient {
  private child: ChildProcess | undefined;
  private readonly pending = new Map<string, PendingRequest>();

  constructor(
    private readonly entry: string,
    private readonly environment: NodeJS.ProcessEnv = {},
  ) {}

  async start(): Promise<void> {
    if (this.child) return;

    const child = fork(this.entry, [], {
      env: { ...process.env, ...this.environment, ELECTRON_RUN_AS_NODE: '1' },
      execArgv: [],
      silent: true,
    });
    this.child = child;

    child.stdout?.on('data', (chunk: Buffer) =>
      writeProcessOutput('stdout', `[core] ${chunk.toString()}`),
    );
    child.stderr?.on('data', (chunk: Buffer) =>
      writeProcessOutput('stderr', `[core] ${chunk.toString()}`),
    );
    child.on('message', (message: unknown) => this.receive(message));
    child.on('exit', (code, signal) => {
      this.failChild(
        child,
        new Error(`OpenMovie Core exited (code=${String(code)}, signal=${signal ?? 'none'})`),
      );
    });
    child.on('error', (error) =>
      this.failChild(
        child,
        new Error(`OpenMovie Core process error: ${error.message}`, { cause: error }),
      ),
    );

    await new Promise<void>((resolve, reject) => {
      const onSpawn = () => {
        child.off('error', onStartError);
        resolve();
      };
      const onStartError = (error: Error) => {
        child.off('spawn', onSpawn);
        reject(error);
      };
      child.once('spawn', onSpawn);
      child.once('error', onStartError);
    });
  }

  async request(command: CoreRequest, timeoutMs = 10_000): Promise<unknown> {
    if (!this.child?.connected) throw new Error('OpenMovie Core is not connected');

    const id = randomUUID();
    const child = this.child;
    const response = await new Promise<CoreResponse>((resolve, reject) => {
      const timeout =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`Core request timed out: ${command.method}`));
            }, timeoutMs)
          : undefined;

      this.pending.set(id, { resolve, reject, ...(timeout ? { timeout } : {}) });
      try {
        child.send({ ...command, id }, (error) => {
          if (!error) return;
          this.failChild(
            child,
            new Error(`Failed to send Core request: ${command.method}`, { cause: error }),
          );
        });
      } catch (error) {
        this.failChild(
          child,
          new Error(`Failed to send Core request: ${command.method}`, { cause: error }),
        );
      }
    });

    if (!response.ok) throw this.toError(response.error);
    return response.result;
  }

  stop(): void {
    const child = this.child;
    this.child = undefined;
    this.rejectPending(new Error('OpenMovie Core stopped'));
    child?.kill();
  }

  private receive(message: unknown): void {
    const parsed = coreResponseSchema.safeParse(message);
    if (!parsed.success) {
      writeProcessOutput('stderr', `[core] Invalid response: ${parsed.error.message}\n`);
      return;
    }

    const request = this.pending.get(parsed.data.id);
    if (!request) return;
    if (request.timeout) clearTimeout(request.timeout);
    this.pending.delete(parsed.data.id);
    request.resolve(parsed.data);
  }

  private toError(error: CoreError): Error {
    return Object.assign(new Error(error.message), {
      code: error.code,
      retryable: error.retryable,
    });
  }

  private failChild(child: ChildProcess, reason: Error): void {
    if (this.child !== child) return;
    this.child = undefined;
    this.rejectPending(reason);
  }

  private rejectPending(reason: Error): void {
    for (const request of this.pending.values()) {
      if (request.timeout) clearTimeout(request.timeout);
      request.reject(reason);
    }
    this.pending.clear();
  }
}
