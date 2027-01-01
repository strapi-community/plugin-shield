// Works out what a run of the `publish` workflow publishes: the version, and the npm tag for it.
// The tag always follows from the version, so the two cannot get mixed up:
//
//   1.2.0                       latest        only from a GitHub release
//   1.2.0-beta.0                beta          also alpha and rc
//   0.0.0-experimental.<sha>    experimental  the scheme Strapi uses
//
// An experimental version starts with 0.0.0, so that no range can ever select it.
const STABLE = /^\d+\.\d+\.\d+$/;
const PRERELEASE = /^\d+\.\d+\.\d+-(alpha|beta|rc)\.\d+$/;
const EXPERIMENTAL = /^0\.0\.0-experimental\.[0-9a-f]{40}$/;

export const tagOf = (version) => {
  if (STABLE.test(version)) return 'latest';
  if (EXPERIMENTAL.test(version)) return 'experimental';
  return PRERELEASE.exec(version)?.[1];
};

export const plan = ({ event, releaseTag = '', committed, channel, version = '', sha = '' }) => {
  if (event === 'release') {
    const released = releaseTag.replace(/^v/, '');
    if (released !== committed)
      throw new Error(`The release is ${released}, but package.json says ${committed}`);
    const tag = tagOf(released);
    if (!tag || tag === 'experimental') throw new Error(`${released} is not a version to release`);
    return { version: released, tag };
  }
  if (channel === 'experimental') {
    if (version) throw new Error('Leave the version empty for an experimental build');
    const experimental = `0.0.0-experimental.${sha}`;
    if (tagOf(experimental) !== 'experimental') throw new Error('No full commit to name it after');
    return { version: experimental, tag: 'experimental' };
  }
  const tag = tagOf(version);
  if (!tag || tag === 'latest' || tag === 'experimental')
    throw new Error('A prerelease needs a version such as 0.2.0-beta.0 (alpha, beta or rc)');
  return { version, tag };
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { EVENT, RELEASE_TAG, COMMITTED, CHANNEL, VERSION, SHA } = process.env;
  try {
    const { version, tag } = plan({
      event: EVENT,
      releaseTag: RELEASE_TAG,
      committed: COMMITTED,
      channel: CHANNEL,
      version: VERSION,
      sha: SHA,
    });
    console.log(`version=${version}\ntag=${tag}`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
