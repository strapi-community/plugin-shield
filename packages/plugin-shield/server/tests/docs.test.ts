import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runInNewContext } from 'node:vm';

import { defaultRules } from '../src/config/defaults';
import { resolveConfig } from '../src/config/resolve';
import { RULE_NAMES } from '../src/types';

const root = join(__dirname, '../../../..');
const pages = [
  'README.md',
  ...readdirSync(join(root, 'docs'), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.md') && !/node_modules|\.vitepress/.test(file))
    .map((file) => join('docs', file)),
];
const blocks = (language: string) =>
  pages.flatMap((page) =>
    [...readFileSync(join(root, page), 'utf8').matchAll(/```(\w+)[^\n]*\n([\s\S]*?)```/g)]
      .filter(([, given]) => given === language)
      .map(([, , code], i) => ({ name: `${relative('', page)} (${i + 1})`, code }))
  );

/** Every plugin configuration in the documentation, as Strapi would load it. */
const examples = blocks('js').filter(({ code }) => code.startsWith('// config/plugins.js'));

test('there are examples to check', () => {
  expect(examples.length).toBeGreaterThan(10);
});

test.each(examples)('the configuration in $name is valid', ({ code }) => {
  const module = { exports: undefined as unknown };
  runInNewContext(code, { module });
  const values: Record<string, string> = { SHIELD_WEBHOOK_SECRET: 's' };
  const env = (name: string) => values[name] ?? 'https://hooks.example.com/x';
  const plugins = typeof module.exports === 'function' ? module.exports({ env }) : module.exports;
  const { config = {}, ...rest } = structuredCloneable(plugins).shield;
  expect(Object.keys(rest).filter((key) => key !== 'enabled')).toEqual([]);
  expect(() => resolveConfig(config, {})).not.toThrow();
});

/** Objects from another context have other prototypes, which only matters for this test. */
const structuredCloneable = (value: unknown): { shield: Record<string, never> } =>
  value as { shield: Record<string, never> };

test.each(blocks('bash').filter(({ code }) => /^SHIELD_/m.test(code)))(
  'the variables in $name exist and are valid',
  ({ code }) => {
    const env = Object.fromEntries(
      code
        .split('\n')
        .filter((line) => line.startsWith('SHIELD_'))
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
    );
    const plain = JSON.stringify(resolveConfig({}, {}));
    for (const [name, value] of Object.entries(env)) {
      const isDefault = /^(false|protect)$/.test(value);
      // A name Shield does not know would change nothing.
      if (!isDefault)
        expect([name, JSON.stringify(resolveConfig({}, { [name]: value }))]).not.toEqual([
          name,
          plain,
        ]);
    }
  }
);

test('the settings page shows the real defaults, and the rules page has every rule', () => {
  const settings = examples.find(({ name }) => name.includes('settings.md (1)'));
  const module = { exports: {} as { shield: { config: { rules: unknown } } } };
  runInNewContext(settings!.code, { module });
  expect(JSON.parse(JSON.stringify(module.exports.shield.config.rules))).toEqual(defaultRules());
  const rules = readFileSync(join(root, 'docs/reference/rules.md'), 'utf8');
  for (const name of RULE_NAMES) expect(rules).toContain(`## \`${name}\``);
});
