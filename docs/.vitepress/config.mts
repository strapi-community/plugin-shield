import { withMermaid } from 'vitepress-plugin-mermaid';

const repo = 'https://github.com/strapi-community/plugin-shield';
const site = 'https://strapi-community.github.io/plugin-shield/';

export default withMermaid({
  title: 'Shield',
  titleTemplate: ':title · Shield for Strapi',
  description: 'Attack detection for Strapi 5: blocks, warns, and cuts off accounts taken over.',
  base: '/plugin-shield/',
  cleanUrls: true,
  lastUpdated: true,
  sitemap: { hostname: site },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/plugin-shield/logo.svg' }],
    ['meta', { property: 'og:image', content: `${site}social-preview.png` }],
    ['meta', { name: 'theme-color', content: '#24186b' }],
  ],
  themeConfig: {
    logo: '/logo.svg',
    nav: [
      { text: 'Guide', link: '/guide/getting-started', activeMatch: '^/guide/' },
      { text: 'Recipes', link: '/recipes/', activeMatch: '^/recipes/' },
      { text: 'Reference', link: '/reference/settings', activeMatch: '^/reference/' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'How it works', link: '/guide/how-it-works' },
          { text: 'Takeovers', link: '/guide/takeovers' },
          { text: 'Alerts', link: '/guide/alerts' },
          { text: 'Tuning', link: '/guide/tuning' },
          { text: 'Lockdown', link: '/guide/lockdown' },
          { text: 'You got an alert', link: '/guide/respond' },
        ],
      },
      {
        text: 'Recipes',
        items: [
          { text: 'Which one fits?', link: '/recipes/' },
          { text: 'Small site', link: '/recipes/small-site' },
          { text: 'Public API', link: '/recipes/public-api' },
          { text: 'Members and shops', link: '/recipes/members' },
          { text: 'Teams and agencies', link: '/recipes/teams' },
          { text: 'Several servers', link: '/recipes/several-servers' },
          { text: 'Strapi Cloud', link: '/recipes/strapi-cloud' },
          { text: 'Panel on another domain', link: '/recipes/separate-panel' },
          { text: 'High security', link: '/recipes/high-security' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Settings', link: '/reference/settings' },
          { text: 'Rules', link: '/reference/rules' },
          { text: 'Events and webhooks', link: '/reference/events' },
          { text: 'Compatibility and limits', link: '/reference/compatibility' },
        ],
      },
    ],
    outline: [2, 3],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: repo }],
    editLink: { pattern: `${repo}/edit/main/docs/:path`, text: 'Improve this page' },
    footer: { message: 'A community plugin, not an official product of Strapi. MIT license.' },
  },
});
