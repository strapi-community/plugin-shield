// Fails when the repository or its commit messages name something that must not be public.
// PRIVATE_WORDS holds extra words, separated by commas. The list itself never goes in here.
import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1e9 });
const words = (process.env.PRIVATE_WORDS ?? '')
  .split(',')
  .map((word) => word.trim().toLowerCase())
  .filter(Boolean);
if (words.length === 0) {
  console.warn('::warning::PRIVATE_WORDS is not set, so only advisory ids are looked for.');
}
// Split, so that this file does not find itself.
const advisory = new RegExp('GH' + 'SA(-[0-9a-z]{4}){3}', 'i');

const sources = git('ls-files')
  .split('\n')
  .filter((file) => file && !/^pnpm-lock\.yaml$|\.(png|jpg|ico)$/.test(file))
  .map((file) => [file, git('show', `:${file}`)]);
for (const commit of git('log', '--format=%H').split('\n').filter(Boolean)) {
  sources.push([
    `commit ${commit.slice(0, 7)}`,
    // The message on its own: with a path, git leaves out commits that do not touch it.
    git('log', '-1', '--format=%an%n%B', commit) +
      git('show', '--format=', '--patch', commit, '--', ':!pnpm-lock.yaml'),
  ]);
}

const problems = sources.flatMap(([name, text]) => {
  const lower = text.toLowerCase();
  const found = words.some((word) => lower.includes(word)) || advisory.test(text);
  // Only where, never what.
  return found ? [name] : [];
});

if (problems.length > 0) {
  // The log of a workflow is public, and would show people where to look.
  const where = process.env.CI
    ? 'Run this script on your machine to see where.'
    : problems.join('\n');
  console.error(`Text that must not be public was found.\n${where}`);
  process.exit(1);
}
console.log(`Checked ${sources.length} files and commits.`);
