# Getting started

You need Strapi 5.0.0 or later, on the Community or Enterprise edition.

## Install

::: code-group

```bash [npm]
npm install @strapi-community/plugin-shield
```

```bash [yarn]
yarn add @strapi-community/plugin-shield
```

```bash [pnpm]
pnpm add @strapi-community/plugin-shield
```

:::

Start Strapi. The server log now has this line, which is the only place where Shield shows itself:

```
shield active (mode: protect, lockdown: off)
```

## 1. Get alerts

Without a channel, events only go to the server log. One variable is enough to change that:

```bash
SHIELD_SLACK_URL=https://hooks.slack.com/services/...
```

[Alerts](./alerts) has the other channels.

## 2. Watch first

```bash
SHIELD_MODE=observe
```

In observe mode, Shield reports everything and blocks nothing. Leave it on for a week or two, over your busiest days. [Tuning](./tuning) says what to do with what you see.

::: warning Observe mode does not protect you
An attack that happens during these weeks goes through. You only hear about it.
:::

## 3. Turn it on

Remove `SHIELD_MODE` and restart. From now on, clear attacks are blocked.

## 4. Prepare for a bad day

Two minutes now save you a lot later:

- Decide who may get in during a [lockdown](./lockdown), and write down how to start one.
- If your site receives requests from others, such as payment webhooks, add them to [`allowRoutes`](./lockdown#requests-that-have-to-get-through).
- Know how to [restore an account](./takeovers#restore-an-account) when there is nobody left who can log in.

## Where to go next

- [How it works](./how-it-works), with pictures
- [Recipes](../recipes/) for your kind of project
