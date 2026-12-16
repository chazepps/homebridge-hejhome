import { describe, expect, test } from 'vitest';
import { releaseChannel } from '../tools/release/channel.mjs';

describe('release channel policy', () => {
  test.each(['alpha', 'beta', 'latest'])('requires matching version, tag, lockfile and %s channel', channel => {
    const version = channel === 'latest' ? '4.0.0' : '4.0.0-' + channel + '.1';
    expect(releaseChannel(version, 'v' + version, version, channel)).toBe(channel);
    for (const wrong of ['alpha', 'beta', 'latest'].filter(other => other !== channel)) {
      expect(() => releaseChannel(version, 'v' + version, version, wrong)).toThrow();
    }
    expect(() => releaseChannel(version, 'v3.0.0', version, channel)).toThrow();
    expect(() => releaseChannel(version, 'v' + version, '3.0.0', channel)).toThrow();
  });

  test.each(['4.0.0-alpha.01', '4.0.0-alpha', '4.0.0-beta.01', '4.0.0-beta', '4.0.0-rc.1', '4.0.0+build'])(
    'rejects unreviewed version shape %s', version => {
      for (const channel of ['alpha', 'beta', 'latest']) {
        expect(() => releaseChannel(version, 'v' + version, version, channel)).toThrow();
      }
    },
  );
});
