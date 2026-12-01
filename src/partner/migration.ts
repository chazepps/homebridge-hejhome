import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { DeviceSnapshotStore } from '../storage/deviceSnapshotStore.js';

export interface PartnerIdentity {
  connectionId: string;
  linkedAccountId: string;
  deviceId: string;
}

export interface MigrationBinding extends PartnerIdentity {
  legacyId: string | null;
}

export interface LegacyItem {
  id: string;
  name: string;
  kind: 'device' | 'scene';
  deviceType?: string;
  modelName?: string;
  eligible: boolean;
}

type Decision = { kind: 'hold' } | { kind: 'adopt' | 'new'; legacyId: string | null; hap: string; matter: string };

interface RestoredAccessory {
  displayName: string;
  UUID: string;
  context?: unknown;
  serialNumber?: string;
}

const unsupportedTypes = new Set(['Curtain', 'Blind', 'Blind2', 'HomeCamera', 'HomeCameraPro', 'HomeCameraProPlus']);

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function isId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0;
}

function sameTarget(target: PartnerIdentity, binding: MigrationBinding): boolean {
  return binding.connectionId === target.connectionId && binding.linkedAccountId === target.linkedAccountId && binding.deviceId === target.deviceId;
}

function validateBinding(binding: MigrationBinding): void {
  if (!binding || !isId(binding.connectionId) || !isId(binding.linkedAccountId) || !isId(binding.deviceId)
      || !(binding.legacyId === null || isId(binding.legacyId))) {
    throw new Error('Invalid accessory migration decision.');
  }
}

export function resolvePartnerIdentity(target: PartnerIdentity, legacy: LegacyItem[], bindings: MigrationBinding[]): Decision {
  const binding = bindings.find((item) => sameTarget(target, item));
  if (binding?.legacyId) {
    return { kind: 'adopt', legacyId: binding.legacyId, hap: binding.legacyId, matter: `hejhome:matter:${binding.legacyId}` };
  }
  if (!binding) {
    const claimed = new Set(bindings.map((record) => record.legacyId));
    if (legacy.some((item) => item.eligible && !claimed.has(item.id))) {
      return { kind: 'hold' };
    }
  }

  // The linkage identity changes on unlink/relink but survives rotating an API key for the same account.
  const scope = JSON.stringify([target.connectionId, target.linkedAccountId, target.deviceId]);
  return { kind: 'new', legacyId: null, hap: `hejhome:partner:hap:${scope}`, matter: `hejhome:partner:matter:${scope}` };
}

function deviceItem(id: string, name: string, deviceType?: string, modelName?: string): LegacyItem {
  return {
    id, name, kind: 'device', ...(deviceType ? { deviceType } : {}), ...(modelName ? { modelName } : {}),
    eligible: !unsupportedTypes.has(deviceType ?? '') && modelName !== 'GKW-SL241',
  };
}

// Only publish a complete file. An atomic hard-link elects one winner even across UI and bridge processes.
async function createOnce(filename: string, value: unknown): Promise<boolean> {
  const directory = path.dirname(filename);
  await fs.mkdir(directory, { mode: 0o700, recursive: true });
  const temporary = path.join(directory, `.pending-${randomUUID()}`);
  try {
    await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    await fs.link(temporary, filename);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false;
    }
    throw error;
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function listNames(directory: string): Promise<string[]> {
  try {
    return await fs.readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

export class MigrationStore {
  private readonly legacyDirectory: string;
  private readonly decisionsDirectory: string;
  private readonly snapshots: DeviceSnapshotStore;

  constructor(storagePath: string) {
    const root = path.join(storagePath, 'hejhome', 'partner-migration');
    this.legacyDirectory = path.join(root, 'legacy');
    this.decisionsDirectory = path.join(root, 'bindings');
    this.snapshots = new DeviceSnapshotStore(storagePath);
  }

  async recordRestored(protocol: 'hap' | 'matter', accessory: RestoredAccessory): Promise<void> {
    const context = object(accessory.context);
    if (context?.partner) {
      return;
    }

    const scene = object(context?.scene);
    const device = object(context?.device);
    const id = device?.id ?? context?.deviceId ?? (protocol === 'matter' ? accessory.serialNumber : undefined);
    let item: LegacyItem;
    if (scene && typeof scene.familyId === 'number' && isId(scene.sceneId)) {
      item = { kind: 'scene', id: `scene:${scene.familyId}:${scene.sceneId}`, name: accessory.displayName, eligible: false };
    } else if (isId(id)) {
      item = deviceItem(id, accessory.displayName, typeof device?.deviceType === 'string' ? device.deviceType : undefined,
        typeof device?.modelName === 'string' ? device.modelName : undefined);
    } else {
      return;
    }

    const key = createHash('sha256').update(JSON.stringify([protocol, item.kind, item.id])).digest('hex');
    await createOnce(path.join(this.legacyDirectory, `${key}.json`), item);
  }

  async listLegacy(): Promise<LegacyItem[]> {
    const result = new Map<string, LegacyItem>();
    const add = (item: LegacyItem) => {
      const key = JSON.stringify([item.kind, item.id]);
      const existing = result.get(key);
      if (!existing) {
        result.set(key, item);
      } else {
        // A cached Matter record may have only the device ID. Keep richer HAP/snapshot metadata.
        result.set(key, { ...existing, ...item, eligible: item.eligible && existing.eligible });
      }
    };

    const names = await listNames(this.legacyDirectory);
    for (const filename of names.sort()) {
      if (/^[a-f0-9]{64}\.json$/.test(filename)) {
        const item = JSON.parse(await fs.readFile(path.join(this.legacyDirectory, filename), 'utf8')) as LegacyItem;
        if (!isId(item.id) || !['device', 'scene'].includes(item.kind) || typeof item.eligible !== 'boolean') {
          throw new Error('Invalid legacy accessory catalog.');
        }
        add(item);
      }
    }

    const snapshot = await this.snapshots.load();
    if (snapshot) {
      for (const { devices } of snapshot.families) {
        for (const device of devices) {
          if (isId(device.id)) {
            add(deviceItem(device.id, device.name || device.id, device.deviceType, device.modelName ?? undefined));
          }
        }
      }
    }

    return [...result.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  async read(): Promise<MigrationBinding[]> {
    const names = (await listNames(this.decisionsDirectory)).filter((filename) => /^\d{10}\.json$/.test(filename)).sort();
    const records: MigrationBinding[] = [];
    for (const filename of names) {
      if (Number(filename.slice(0, -5)) !== records.length + 1) {
        throw new Error('Accessory migration history is incomplete.');
      }
      const binding = JSON.parse(await fs.readFile(path.join(this.decisionsDirectory, filename), 'utf8')) as MigrationBinding;
      validateBinding(binding);
      records.push(binding);
    }
    return records;
  }

  async bind(decision: MigrationBinding): Promise<MigrationBinding> {
    validateBinding(decision);
    const { connectionId, linkedAccountId, deviceId, legacyId } = decision;
    const binding = { connectionId, linkedAccountId, deviceId, legacyId };

    for (;;) {
      const bindings = await this.read();
      const current = bindings.find((candidate) => sameTarget(candidate, binding));
      if (current) {
        if (current.legacyId !== legacyId) {
          throw new Error('This device already has a permanent accessory identity.');
        }
        return current;
      }
      if (legacyId !== null) {
        const legacy = await this.listLegacy();
        if (!legacy.some((item) => item.kind === 'device' && item.eligible && item.id === legacyId)) {
          throw new Error('This legacy device is unavailable for migration.');
        }
        if (bindings.some((candidate) => candidate.legacyId === legacyId)) {
          throw new Error('This legacy accessory already belongs to a different device.');
        }
      }
      // Appending at the same next index serializes competing claims, regardless of which side of the mapping conflicts.
      const next = `${String(bindings.length + 1).padStart(10, '0')}.json`;
      if (await createOnce(path.join(this.decisionsDirectory, next), binding)) {
        return binding;
      }
    }
  }
}
