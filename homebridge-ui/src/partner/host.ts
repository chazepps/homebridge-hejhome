import type { HomebridgeHost } from '../core/types';
type Block = Record<string, unknown>;
type ConfigHost = HomebridgeHost & {
  getPluginConfig(): Promise<Block[]>;
  updatePluginConfig(blocks: Block[]): Promise<unknown>;
  savePluginConfig(): Promise<unknown>;
};
let pendingSave = false;
export async function ensurePlatform(): Promise<boolean> {
  const host = window.homebridge as ConfigHost,
    blocks = await host.getPluginConfig();
  if (!Array.isArray(blocks)) {
    throw Error('Homebridge 설정을 확인할 수 없습니다. / Could not read Homebridge configuration.');
  }
  if (!blocks.some((b) => b.platform === 'Hejhome')) {
    await host.updatePluginConfig([...blocks, { platform: 'Hejhome', name: 'Hejhome' }]);
    pendingSave = true;
  }
  if (!pendingSave) {
    return false;
  }
  await host.savePluginConfig();
  pendingSave = false;
  host.disableSaveButton?.();
  return true;
}

export interface BridgeOptions {
  adaptiveLighting: boolean;
  matter: 'default' | 'on' | 'off';
}
export async function readBridgeOptions(): Promise<BridgeOptions | null> {
  const host = window.homebridge as ConfigHost;
  const block = (await host.getPluginConfig()).find((b) => b.platform === 'Hejhome');
  if (!block) {
    return null;
  }
  const features = block.features as Record<string, unknown> | undefined;
  return {
    adaptiveLighting: features?.adaptiveLighting === true,
    matter: features?.matter === undefined ? 'default' : features.matter === true ? 'on' : 'off',
  };
}
export async function saveBridgeOptions(options: BridgeOptions): Promise<void> {
  const host = window.homebridge as ConfigHost,
    blocks = await host.getPluginConfig();
  const index = blocks.findIndex((b) => b.platform === 'Hejhome');
  if (index < 0) {
    throw Error('Homebridge 플랫폼 설정을 찾을 수 없습니다. / Platform configuration unavailable.');
  }
  const block = blocks[index]!;
  const features = { ...((block.features as Record<string, unknown>) ?? {}), adaptiveLighting: options.adaptiveLighting };
  const next: Record<string, unknown> = { ...features };
  if (options.matter === 'default') {
    delete next.matter;
  } else {
    next.matter = options.matter === 'on';
  }
  blocks[index] = { ...block, features: next };
  await host.updatePluginConfig(blocks);
  await host.savePluginConfig();
  host.disableSaveButton?.();
}
