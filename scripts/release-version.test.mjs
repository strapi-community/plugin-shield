import assert from 'node:assert/strict';
import { test } from 'node:test';

import { plan, tagOf } from './release-version.mjs';

const sha = 'a'.repeat(40);

test('the tag follows from the version', () => {
  const tags = {
    '1.2.0': 'latest',
    '1.2.0-alpha.0': 'alpha',
    '1.2.0-beta.12': 'beta',
    '1.2.0-rc.1': 'rc',
    [`0.0.0-experimental.${sha}`]: 'experimental',
    '1.2.0-beta': undefined,
    '1.2.0-next.0': undefined,
    1.2: undefined,
    '1.2.0\nx': undefined,
    '5.0.0-experimental.1': undefined,
  };
  for (const [version, tag] of Object.entries(tags)) assert.equal(tagOf(version), tag, version);
});

test('a GitHub release publishes the version that was committed', () => {
  const release = (releaseTag, committed) => plan({ event: 'release', releaseTag, committed });
  assert.deepEqual(release('v1.2.0', '1.2.0'), { version: '1.2.0', tag: 'latest' });
  assert.deepEqual(release('v1.2.0-rc.0', '1.2.0-rc.0'), { version: '1.2.0-rc.0', tag: 'rc' });
  assert.throws(() => release('v1.2.0', '1.1.0'));
  assert.throws(() => release('v1.2.0-foo', '1.2.0-foo'));
});

test('by hand: prereleases and experimental builds, never a stable version', () => {
  const run = (input) => plan({ event: 'workflow_dispatch', committed: '1.0.0', sha, ...input });
  assert.equal(run({ channel: 'prerelease', version: '1.1.0-beta.0' }).tag, 'beta');
  assert.deepEqual(run({ channel: 'experimental' }), {
    version: `0.0.0-experimental.${sha}`,
    tag: 'experimental',
  });
  assert.throws(() => run({ channel: 'prerelease', version: '1.1.0' }));
  assert.throws(() => run({ channel: 'prerelease', version: '' }));
  assert.throws(() => run({ channel: 'prerelease', version: `0.0.0-experimental.${sha}` }));
  assert.throws(() => run({ channel: 'experimental', version: '9.9.9' }));
  assert.throws(() => run({ channel: 'experimental', sha: 'main' }));
});
