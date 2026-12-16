import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export async function acquireStartupLock(lockPath: string, depth = 0): Promise<(() => Promise<void>) | undefined> {
  if (depth > 16) {
    return undefined;
  }
  const candidate = `${lockPath}.${randomUUID()}`;
  await fs.mkdir(candidate, { mode: 0o700 });
  await fs.writeFile(path.join(candidate, 'owner.json'), JSON.stringify({ pid: process.pid }), { mode: 0o600 });
  try {
    try {
      await fs.rename(candidate, lockPath);
    } catch {
      if (!await recoverStartupLock(lockPath, depth)) {
        return undefined;
      }
      await fs.rename(candidate, lockPath);
    }
    const owned = await fs.lstat(lockPath);
    return async () => {
      const current = await fs.lstat(lockPath).catch(() => null);
      if (current?.ino === owned.ino) {
        await fs.rm(lockPath, { recursive: true, force: true });
      }
    };
  } finally {
    await fs.rm(candidate, { recursive: true, force: true });
  }
}

async function recoverStartupLock(lockPath: string, depth: number): Promise<boolean> {
  try {
    const previous = await fs.lstat(lockPath);
    const owner = JSON.parse(await fs.readFile(path.join(lockPath, 'owner.json'), 'utf8')) as { pid?: number };
    if (!Number.isInteger(owner.pid) || !owner.pid || processAlive(owner.pid)) {
      return false;
    }
    // Recovery itself is a PID-owned lock, so a crash during recovery is recoverable too.
    const releaseRecovery = await acquireStartupLock(path.join(lockPath, 'recovering'), depth + 1);
    if (!releaseRecovery) {
      return false;
    }
    try {
      // A different owner may already have recovered and replaced the stale directory.
      const current = await fs.lstat(lockPath);
      if (previous.ino !== current.ino || previous.dev !== current.dev ||
        (JSON.parse(await fs.readFile(path.join(lockPath, 'owner.json'), 'utf8')) as { pid?: number }).pid !== owner.pid) {
        return false;
      }
      const abandoned = `${lockPath}.abandoned-${randomUUID()}`;
      await fs.rename(lockPath, abandoned);
      await fs.rm(abandoned, { recursive: true, force: true });
      return true;
    } finally {
      await releaseRecovery();
    }
  } catch {
    return false;
  }
}
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
