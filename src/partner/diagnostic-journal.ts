import { appendFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

const dayMs = 86_400_000;

// Retain at least seven full days, rotating whole UTC-day files.
export class PartnerDiagnosticJournal {
  private pending = Promise.resolve();
  private lastDay?: string;

  constructor(private readonly directory: string, private readonly onError?: (error: Error) => void) {}

  prune() {
    this.enqueue();
  }

  record(event: object) {
    this.enqueue(event);
  }

  flush() {
    return this.pending;
  }

  private enqueue(event?: object) {
    const now = Date.now();
    const at = new Date(now).toISOString();
    const day = at.slice(0, 10);
    this.pending = this.pending.then(async () => {
      if (day !== this.lastDay) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const cutoff = new Date(now - 7 * dayMs).toISOString().slice(0, 10);
        const files = await readdir(this.directory);
        await Promise.all(files.filter(file => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(file) && file.slice(0, 10) < cutoff)
          .map(file => rm(path.join(this.directory, file), { force: true })));
        this.lastDay = day;
      }
      if (event) {
        await appendFile(path.join(this.directory, day + '.jsonl'), JSON.stringify({ ...event, at }) + '\n', { mode: 0o600 });
      }
    }).catch(() => {
      this.onError?.(new Error('Unable to write the Partners diagnostic journal.'));
    });
  }
}
