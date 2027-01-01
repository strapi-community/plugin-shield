# Several servers

More than one Strapi process with the same database, or a proxy, load balancer or CDN in front.

```mermaid
flowchart LR
  I([Internet]) --> L[Load balancer]
  L --> A[Strapi 1 + Shield]
  L --> B[Strapi 2 + Shield]
  A <--> D[(Database:<br>attacked, suspicious<br>and cut-off accounts)]
  B <--> D
  A -.- C1[Own counters]
  B -.- C2[Own counters]
```

There is nothing to set up. Shield uses your database, and needs no Redis.

## What the servers share

| Shared, within 10 seconds                         | Counted by each server      |
| ------------------------------------------------- | --------------------------- |
| Failed admin logins                               | Failed logins of site users |
| Accounts that are attacked, suspicious or cut off | Password resets             |
| Which browsers are known                          | Reads, uploads, sign-ups    |

What matters most does not wait: a suspicious login and an account that was cut off are written at once, and before a dangerous step, a server looks in the database.

For the rest, a threshold counts per server. With four servers, `patternedReads` fires after 50 on **one** of them. If you want to hear about it as early as with one server, divide the thresholds:

```js
// config/plugins.js
module.exports = {
  shield: {
    config: {
      rules: {
        patternedReads: { threshold: 15 },
        siteLoginGuessing: { threshold: 3 },
      },
    },
  },
};
```

Each server also sends its own alerts, so the same attack can reach you once per server.

## The address behind a proxy

Behind a proxy, Strapi sees the proxy's address unless you tell it to look further:

```js
// config/server.js
module.exports = {
  proxy: { koa: true },
};
```

Strapi then believes the header `X-Forwarded-For`, which **anyone can write**. Make sure that your proxy replaces it instead of adding to it. Newer versions of Strapi also have `proxy.maxIpsCount`: set it to the number of proxies in front of Strapi.

Shield never blocks by address, so a wrong setting does not let anyone in or lock anyone out. It makes the address in alerts useless, and `siteLoginGuessing` cannot tell one attacker from many visitors.

## Rolling deploys

Set the same `SHIELD_` variables on every server. During a [lockdown](../guide/lockdown), a server that still runs without it lets everything through until it is restarted as well. Take it out of the load balancer if you cannot wait.
