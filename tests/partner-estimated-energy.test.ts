import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { partnerEnergyDeviceKey, PartnerEstimatedEnergy, readPartnerEstimatedEnergy, supportsPartnerEstimate } from '../src/partner/estimated-energy.js';
import type { RuntimeDevice } from '../src/partner/runtime.js';

const spec = { activeWatts: 60, standbyWatts: 0 };
const first = Date.parse('2026-12-01T02:00:00Z');
const target = (time: number, on = true): RuntimeDevice => ({
  device: { linkedAccountId: 'linked', id: '__proto__', name: 'Fixture' },
  descriptors: [{ type: 'onOff', access: 'READ_WRITE', instance: '1' }],
  available: true, spaceIds: [], lastPollAt: new Date(first + time * 1000).toISOString(),
  reported: [{ instance: '1', onOff: { on } }],
});

describe('Partner rating-based energy estimates', () => {
  let dir: string;
  let estimator: PartnerEstimatedEnergy;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hej-partner-energy-'));
    estimator = new PartnerEstimatedEnergy(dir);
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const observe = (d: RuntimeDevice, account = 'linked') => estimator.observe('connection', account, d, spec, 60);

  it('integrates rated mW only across bounded consecutive evidence and does not duplicate a poll', async () => {
    expect(await observe(target(0))).toEqual({ activePower: 60_000, cumulativeEnergyImported: 0 });
    expect((await observe(target(60)))?.cumulativeEnergyImported).toBe(1000);
    expect((await observe(target(60)))?.cumulativeEnergyImported).toBe(1000);
    expect((await observe(target(180)))?.cumulativeEnergyImported).toBe(1000);
    expect(await observe(target(240, false))).toEqual({ activePower: 0, cumulativeEnergyImported: 1000 });
    expect(await observe(target(300, false))).toEqual({ activePower: 0, cumulativeEnergyImported: 1000 });
  });

  it('cannot count an interval twice when the poll clock moves backwards', async () => {
    await observe(target(0));
    expect((await observe(target(60)))?.cumulativeEnergyImported).toBe(1000);
    await observe(target(30));
    expect((await observe(target(60)))?.cumulativeEnergyImported).toBe(1000);
    expect((await observe(target(120)))?.cumulativeEnergyImported).toBe(1000);
    expect((await observe(target(180)))?.cumulativeEnergyImported).toBe(2000);
  });

  it('losing a device, a partial reading, or an offline account breaks the energy interval', async () => {
    await observe(target(0));
    estimator.begin();
    await estimator.end();
    expect((await observe(target(60)))?.cumulativeEnergyImported).toBe(0);
    expect(await observe({ ...target(90), available: false })).toEqual({ activePower: null, cumulativeEnergyImported: 0 });
    await observe(target(120));
    expect((await observe({ ...target(140), reported: [{ instance: '1', readStatus: 'UNAVAILABLE', onOff: {} }] }))?.activePower).toBeNull();
    expect((await observe(target(180)))?.cumulativeEnergyImported).toBe(0);
    expect((await observe(target(240)))?.cumulativeEnergyImported).toBe(1000);
  });

  it('keeps totals across restart/key rotation, isolates relink and never fills process downtime', async () => {
    await observe(target(0));
    await observe(target(60));
    await estimator.flush();
    const totals = await readPartnerEstimatedEnergy(dir, 'connection', 'linked');
    expect(totals[partnerEnergyDeviceKey('__proto__')]).toBe(1000);
    estimator = new PartnerEstimatedEnergy(dir);
    expect((await observe(target(120)))?.cumulativeEnergyImported).toBe(1000);
    expect((await observe(target(200), 'relinked'))?.cumulativeEnergyImported).toBe(0);
    expect((await estimator.observe('different', 'linked', target(200), spec, 60))?.cumulativeEnergyImported).toBe(0);
  });

  it('requires a single readable native power channel, prefers vendor metering, and never estimates missing watts', async () => {
    const row = target(0);
    expect(supportsPartnerEstimate(row.device, [...row.descriptors, { type: 'onOff', instance: '2', access: 'READ' }])).toBe(false);
    expect(supportsPartnerEstimate(row.device, [...row.descriptors, { type: 'energyMeter', access: 'READ' }])).toBe(false);
    expect(supportsPartnerEstimate({ ...row.device, connection: 'IR' }, row.descriptors)).toBe(false);
    expect(supportsPartnerEstimate(row.device, [{ type: 'onOff', access: 'WRITE' }])).toBe(false);
    expect(await estimator.observe('con', 'linked', target(0), { standbyWatts: 0 }, 60)).toEqual({
      activePower: null, cumulativeEnergyImported: null,
    });
  });
});
