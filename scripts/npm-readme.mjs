// Copies the README into the package. On npm it stands alone, so links into the repository get
// their full address.
import { readFileSync, writeFileSync } from 'node:fs';

const repo = 'strapi-community/plugin-shield';
const root = new URL('../', import.meta.url);
const text = readFileSync(new URL('README.md', root), 'utf8')
  .replace(/(src="|]\()assets\//g, `$1https://raw.githubusercontent.com/${repo}/main/assets/`)
  .replace(/]\((?!https?:|#)/g, `](https://github.com/${repo}/blob/main/`);
writeFileSync(new URL('packages/plugin-shield/README.md', root), text);
