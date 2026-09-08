type ProcessOutput = NodeJS.WriteStream;

const guardedOutputs = new WeakSet<ProcessOutput>();

function guardOutput(stream: ProcessOutput): void {
  if (guardedOutputs.has(stream)) return;
  guardedOutputs.add(stream);

  // GUI applications launched without a terminal can inherit stdout/stderr
  // descriptors that later fail with EIO or EPIPE. Diagnostic output must
  // never be able to terminate the Electron main process.
  stream.on('error', () => undefined);
}

export function installProcessOutputGuards(): void {
  guardOutput(process.stdout);
  guardOutput(process.stderr);
}

export function writeProcessOutput(target: 'stdout' | 'stderr', message: string): void {
  const stream = target === 'stdout' ? process.stdout : process.stderr;
  guardOutput(stream);
  if (stream.destroyed || !stream.writable) return;

  try {
    stream.write(message);
  } catch {
    // Logging is best-effort. The original operation must remain recoverable
    // when the parent terminal or log collector has gone away.
  }
}

installProcessOutputGuards();
