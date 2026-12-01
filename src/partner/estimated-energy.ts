import { createHash } from 'node:crypto';

import type { EstimatedElectricalState } from '../runtime/powerEstimates.js';
import { MAX_ESTIMATED_ENERGY_MWH, EstimatedEnergyStore } from '../storage/estimatedEnergyStore.js';
import type { RuntimeDevice } from './runtime.js';
import type { CapabilityDescriptor, Device } from './types.js';

export interface PartnerPowerSpec {
  activeWatts?: number;
  standbyWatts?: number;
}

function ownerKey(connectionId: string, linkedAccountId: string): string {
  return JSON.stringify(['partner-estimated-energy-v1', connectionId, linkedAccountId]);
}

export function partnerEnergyDeviceKey(deviceId: string): string {
  return createHash('sha256').update(deviceId).digest('hex');
}

function scopedStore(storagePath: string) {
  // If this file is corrupt, surface the error instead of writing a new zero baseline over it.
  return new EstimatedEnergyStore(storagePath, error => {
    throw error;
  });
}

export function readPartnerEstimatedEnergy(storagePath: string, connectionId: string, linkedAccountId: string): Promise<Record<string, number>> {
  return scopedStore(storagePath).load(ownerKey(connectionId, linkedAccountId));
}

export function supportsPartnerEstimate(device: Device, descriptors: CapabilityDescriptor[]): boolean {
  const switches = descriptors.filter(c => c.type === 'onOff');
  return device.connection !== 'IR' && switches.length === 1 && switches[0]?.access !== 'WRITE'
    && !descriptors.some(c => c.type === 'energyMeter');
}

export function partnerRatedPower(row: RuntimeDevice, spec: PartnerPowerSpec): number | null {
  const channel = row.descriptors.find(c => c.type === 'onOff');
  if (!row.available || !channel || !supportsPartnerEstimate(row.device, row.descriptors)) {
    return null;
  }
  const state = row.reported.find(s => s.instance === channel.instance && s.onOff !== undefined && !s.readStatus)?.onOff?.on;
  const watts = state === true ? spec.activeWatts : state === false ? spec.standbyWatts : undefined;
  return typeof watts === 'number' && Number.isFinite(watts) && watts >= 0 && watts <= 1_000_000 ? Math.round(watts * 1000) : null;
}

interface Sample {
  observed: number;
  power: number | null;
  intervalMs: number;
}

interface AccountEnergy {
  totals: Record<string, number>;
  lastSaved: number;
  dirty: boolean;
}

/** Called by the platform's serialized inventory reconciliation. Only consecutive bounded poll observations contribute energy. */
export class PartnerEstimatedEnergy {
  private readonly store: EstimatedEnergyStore;
  private readonly accounts = new Map<string, AccountEnergy>();
  private readonly anchors = new Map<string, Sample>();
  private seen = new Set<string>();

  constructor(storagePath: string) {
    this.store = scopedStore(storagePath);
  }

  begin(): void {
    this.seen = new Set();
  }

  async observe(connectionId: string, linkedAccountId: string, row: RuntimeDevice, spec: PartnerPowerSpec | undefined,
    intervalSeconds: number): Promise<EstimatedElectricalState | undefined> {
    if (!spec || (spec.activeWatts === undefined && spec.standbyWatts === undefined) || !supportsPartnerEstimate(row.device, row.descriptors)) {
      return;
    }
    const owner = ownerKey(connectionId, linkedAccountId);
    const id = partnerEnergyDeviceKey(row.device.id);
    const key = owner + '/' + id;
    this.seen.add(key);

    let account = this.accounts.get(owner);
    if (!account) {
      account = { totals: await this.store.load(owner), dirty: false, lastSaved: Date.now() };
      this.accounts.set(owner, account);
    }

    const power = partnerRatedPower(row, spec);
    const observed = Date.parse(row.lastPollAt ?? '');
    if (power === null || !Number.isFinite(observed)) {
      this.anchors.delete(key);
    } else {
      const previous = this.anchors.get(key);
      const delta = previous ? observed - previous.observed : 0;
      const intervalMs = intervalSeconds * 1000;
      // Polling cannot locate a transition between two samples. Skip changed loads, missing/overdue polls,
      // clock anomalies, rate changes and the first sample after launch rather than integrating through those gaps.
      if (previous && delta > 0 && previous.power === power && previous.intervalMs === intervalMs
        && delta <= intervalMs + Math.min(5000, intervalMs * 0.15)) {
        const before = account.totals[id] ?? 0;
        account.totals[id] = Math.min(MAX_ESTIMATED_ENERGY_MWH, before + power * delta / 3600000);
        account.dirty ||= account.totals[id] !== before;
      }
      if (account.totals[id] === undefined) {
        account.totals[id] = 0;
        account.dirty = true;
      }
      if (previous && (delta < 0 || (delta === 0 && previous.power !== power))) {
        // Preserve the high-water timestamp. A wall-clock rollback, or a changed rating applied
        // to the same observation, must not make an already counted interval count again.
        this.anchors.set(key, { ...previous, power: null });
      } else {
        this.anchors.set(key, { observed, power, intervalMs });
      }
    }
    const total = account.totals[id];
    return { activePower: power, cumulativeEnergyImported: total === undefined ? null : Math.floor(total) };
  }

  async end(): Promise<void> {
    for (const key of this.anchors.keys()) {
      if (!this.seen.has(key)) {
        this.anchors.delete(key);
      }
    }
    await this.flush(false);
  }

  async flush(force = true): Promise<void> {
    for (const [owner, account] of this.accounts) {
      if (account.dirty && (force || Date.now() - account.lastSaved >= 60_000)) {
        await this.store.save(owner, account.totals);
        account.dirty = false;
        account.lastSaved = Date.now();
      }
    }
  }
}
