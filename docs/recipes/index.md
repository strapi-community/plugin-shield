# Which one fits?

Each recipe is a complete configuration for one kind of project, with the reasons behind it. More than one can apply. They combine.

| Your project                                              | Recipe                                      |
| --------------------------------------------------------- | ------------------------------------------- |
| A website or blog with a few editors                      | [Small site](./small-site)                  |
| An API for an app or a static site, with a lot of traffic | [Public API](./public-api)                  |
| Visitors have accounts, or pay for things                 | [Members and shops](./members)              |
| Many admins, freelancers, single sign-on                  | [Teams and agencies](./teams)               |
| More than one Strapi server, or a proxy or CDN in front   | [Several servers](./several-servers)        |
| Hosted on Strapi Cloud                                    | [Strapi Cloud](./strapi-cloud)              |
| The admin panel is on its own domain                      | [Panel on another domain](./separate-panel) |
| Personal, medical or financial data                       | [High security](./high-security)            |

All examples use `config/plugins.js`. In TypeScript, the same goes in `config/plugins.ts` with `export default`.
