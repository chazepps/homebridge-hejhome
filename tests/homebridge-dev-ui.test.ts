import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';

import { createHomebridgeArgs, homebridgeLogPath } from '../tools/homebridge/dev-ui-logging.mjs';

const fromUi = createRequire(createRequire(import.meta.url).resolve('homebridge-config-ui-x/package.json'));

describe('Homebridge dev UI launcher', () => {
  test('writes to the log file Homebridge UI reads and enables insecure accessory access', () => {
    const storagePath = path.join('/tmp', 'hb-storage');
    const pluginPath = path.join('/tmp', 'hb-plugins');
    const args = createHomebridgeArgs({ pluginPath, storagePath });

    expect(homebridgeLogPath(storagePath)).toBe(path.join(storagePath, 'homebridge.log'));
    expect(args).toEqual(expect.arrayContaining(['-I', '-U', storagePath, '-P', pluginPath]));
    expect(args).toEqual(expect.arrayContaining(['--strict-plugin-resolution', '-D']));
  });

  test('the Fastify adapter can load the static file plugin used at UI startup', () => {
    const fromFastify = createRequire(fromUi.resolve('@nestjs/platform-fastify'));
    expect(typeof fromFastify('@fastify/static')).toBe('function');
  });

  test('Homebridge UI cron and calendar jobs recur and can be cancelled', () => {
    const schedule = fromUi('node-schedule');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    try {
      const fired: string[] = [];
      const rule = new schedule.RecurrenceRule();
      rule.second = 30;
      schedule.scheduleJob('calendar', rule, () => fired.push('calendar'));
      schedule.scheduleJob('cron', '* * * * *', () => fired.push('cron'));
      vi.advanceTimersByTime(120_000);
      expect(fired).toEqual(['calendar', 'cron', 'calendar', 'cron']);
      schedule.cancelJob('cron');
      vi.advanceTimersByTime(60_000);
      expect(fired).toEqual(['calendar', 'cron', 'calendar', 'cron', 'calendar']);
    } finally {
      schedule.cancelJob('calendar');
      schedule.cancelJob('cron');
      vi.useRealTimers();
    }
  });
});
