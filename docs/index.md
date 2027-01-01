---
layout: home
title: Attack detection for Strapi 5
hero:
  name: Shield
  text: Attack detection for Strapi 5
  tagline: Plugin to detect, block and alert on attacks against your Strapi server.
  image: { src: /logo.svg, alt: A shield with a visor }
  actions:
    - { theme: brand, text: Get started, link: /guide/getting-started }
    - { theme: alt, text: Find your setup, link: /recipes/ }
features:
  - {
      icon: 🛑,
      title: Blocks,
      details: 'Queries on password and token fields, password guessing, floods of reset and login emails.',
      link: /reference/rules,
    }
  - {
      icon: ✂️,
      title: Contains,
      details: 'An admin account that was attacked and then taken over is cut off at its first dangerous step.',
      link: /guide/takeovers,
    }
  - {
      icon: 🚨,
      title: Locks down,
      details: 'One environment variable. The site stays readable, and only the admins you name get in.',
      link: /guide/lockdown,
    }
  - {
      icon: 📣,
      title: Tells you,
      details: 'Email, Slack, Discord, Teams, a signed webhook, or a function of your own.',
      link: /guide/alerts,
    }
---

<img src="/takeover.png" alt="02:14: someone tries hundreds of passwords, each from another address. Blocked. 02:20: you log in to the same account in the browser you always use. Let in. 04:51: they come back with the right password. Urgent alert. 04:52: they create an API token to keep a way in. Cut off: refused, and logged out everywhere." style="margin-top: 48px" />
