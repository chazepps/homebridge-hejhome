// Cloud control has no proven native transition. Bound the software approximation
// to one request per second, 20 requests and 20 seconds per move.
export class MatterDimmingController {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private serial: Promise<void> = Promise.resolve();
  private virtualLevel: number | null = null;
  private readonly requestTimes: number[] = [];
  private recentTargets: Array<{ value: number; at: number }> = [];

  constructor(private readonly onError: (error: unknown) => void = () => {}) {}

  cancel(clearTargets = false): void {
    this.generation++;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.virtualLevel = null;
    if (clearTargets) {
      this.recentTargets = [];
    }
  }

  expectsBrightness(value: unknown): boolean {
    const reported = number(value);
    this.pruneTargets();
    return reported !== null && this.recentTargets.some((target) => reported === target.value);
  }

  async stop(): Promise<void> {
    this.cancel();
    await this.serial.catch(() => undefined);
  }

  async step(mode: number, size: number, transitionTime: number | null,
    read: () => number | null, write: (level: number) => Promise<void>): Promise<void> {
    await this.stop();
    validateMode(mode);
    bounded(size, 1, 254);
    if (transitionTime !== null && transitionTime !== undefined && transitionTime !== 0) {
      throw new Error('Timed relative dimming is not supported.');
    }
    return this.enqueue(async () => {
      const currentLevel = read();
      if (currentLevel === null) {
        throw new Error('Current brightness is unknown.');
      }
      const target = Math.max(1, Math.min(254, currentLevel + (mode === 0 ? size : -size)));
      await write(target);
    });
  }

  async move(mode: number, rate: number | null, read: () => number | null,
    write: (level: number) => Promise<void>): Promise<void> {
    await this.stop();
    validateMode(mode);
    if (rate === null || rate === undefined) {
      throw new Error('Move rate is required when no default rate is configured.');
    }
    bounded(rate, 1, 254);
    const start = read();
    if (start === null) {
      throw new Error('Current brightness is unknown.');
    }
    this.virtualLevel = start;
    const generation = this.generation;
    const startedAt = Date.now();
    let requests = 0;
    const tick = async () => {
      if (generation !== this.generation || requests >= 20 || Date.now() - startedAt >= 20_000) {
        return;
      }
      await this.enqueue(async () => {
        if (generation !== this.generation) {
          return;
        }
        const level = this.virtualLevel;
        if (level === null) {
          throw new Error('Current brightness is unknown.');
        }
        const target = Math.max(1, Math.min(254, level + (mode === 0 ? rate : -rate)));
        if (target === level) {
          this.cancel();
          return;
        }
        this.reserveRequest();
        this.pruneTargets();
        const planned = { value: vendorLevel(target), at: Date.now() };
        this.recentTargets.push(planned);
        if (this.recentTargets.length > 3) {
          this.recentTargets.shift();
        }
        try {
          await write(target);
        } catch (error) {
          this.recentTargets = this.recentTargets.filter((entry) => entry !== planned);
          throw error;
        }
        if (generation === this.generation) {
          this.virtualLevel = target;
          requests++;
        }
      });
      if (generation === this.generation && requests < 20 && Date.now() - startedAt < 20_000) {
        this.timer = setTimeout(() => {
          void tick().catch((error) => {
            this.cancel(true);
            this.onError(error);
          });
        }, 1000);
        this.timer.unref?.();
      }
    };
    await tick();
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.serial.catch(() => undefined).then(task);
    this.serial = next;
    return next;
  }

  private reserveRequest(): void {
    const now = Date.now();
    while (this.requestTimes.length > 0 && now - this.requestTimes[0]! >= 20_000) {
      this.requestTimes.shift();
    }
    const last = this.requestTimes.at(-1);
    if ((last !== undefined && now - last < 1000) || this.requestTimes.length >= 20) {
      throw new Error('Continuous dimming request budget exceeded.');
    }
    // Count an attempted cloud request even when the vendor later rejects it.
    this.requestTimes.push(now);
  }

  private pruneTargets(): void {
    const now = Date.now();
    this.recentTargets = this.recentTargets.filter((target) => now - target.at <= 2000);
  }
}

function validateMode(mode: number): void {
  if (mode !== 0 && mode !== 1) {
    throw new Error('Invalid dimming direction.');
  }
}
function vendorLevel(level: number): number {
  return Math.max(1, Math.round(level * 100 / 254));
}

function number(value: unknown, fallback: number | null = null): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function bounded(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error('Invalid Matter command value.');
  }
  return value;
}
