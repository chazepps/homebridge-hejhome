import { assertSettingsRevision, PartnerAccountStore } from '../dist/partner/accounts.js';
import { MigrationStore } from '../dist/partner/migration.js';
import { sendPartnerRequest } from '../dist/partner/ui-rpc.js';

// Account IDs and ownership are resolved server-side. A browser can neither claim another
// account's cached device nor take an accessory from a previously confirmed migration.
export function migrationRoutes(storagePath, loadState, verifyDevice = sendPartnerRequest) {
  const store = new MigrationStore(storagePath);
  const accounts = new PartnerAccountStore(storagePath);
  return {
    '/partner/migration': async () => {
      const [legacy, bindings] = await Promise.all([store.listLegacy(), store.read()]);
      return { legacy, bindings };
    },
    '/partner/migrate': async (payload) => {
      if (!payload || typeof payload.connectionId !== 'string' || typeof payload.deviceId !== 'string' || !payload.deviceId
        || !(payload.legacyId === null || (typeof payload.legacyId === 'string' && payload.legacyId))) {
        throw new Error('Invalid accessory migration request.');
      }

      const state = await loadState();
      assertSettingsRevision(state, payload.revision);
      const account = state.accounts.find((item) => item.id === payload.connectionId);
      if (!account || !account.enabled) {
        throw new Error('Select a connected partner account.');
      }

      const binding = {
        connectionId: account.id, linkedAccountId: account.linkedAccountId,
        deviceId: payload.deviceId, legacyId: payload.legacyId,
      };
      await verifyDevice(storagePath, {
        kind: 'verifyDevice', accountId: account.id, deviceId: binding.deviceId,
        linkedAccountId: account.linkedAccountId, revision: state.revision,
      });
      return accounts.withRevision(payload.revision, () => store.bind(binding));
    },
  };
}
