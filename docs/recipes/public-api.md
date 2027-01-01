# Public API

An app, a static site generator or a server-rendered site reads from Strapi, thousands of times an hour.

```mermaid
flowchart LR
  V([Visitors]) --> C[CDN] --> F[Front end]
  F -->|API token,<br>read-only| S[Strapi + Shield]
  B([Site build]) -->|hundreds of<br>reads at once| S
  E([Editors]) --> S
```

```js
// config/plugins.js
module.exports = ({ env }) => ({
  shield: {
    config: {
      alerts: {
        slack: { url: env('SHIELD_SLACK_URL'), minLevel: 'warning' },
      },
      rules: {
        // A search box and filters make many different partial queries.
        patternedReads: { threshold: 500 },
      },
    },
  },
});
```

## What does not count

Shield is made for this kind of traffic. These never trigger a rule, however many there are:

- Exact filters, such as `filters[slug][$eq]=my-article`
- Filters with a date, a time or a number, such as `filters[publishedAt][$lte]=…`, which are different on every request
- Paging, sorting and populating

What `patternedReads` counts are different text values tested with `$startsWith`, `$contains` and the like, on the same field of the same route, within 10 minutes, by everyone together.

## Finding the right threshold

Run in [observe mode](../guide/getting-started#_2-watch-first) over a busy day. If the rule fires on your search route, double the threshold until it stops. If you have no search, leave it at 50: then an alert means something.

## Use an API token for your front end

If only your front end needs the data, give it a read-only token and close the Public role. Then a stranger cannot query your API at all, which is better than anything Shield can do.

Reads with an API token keep working during a lockdown.

## Preview and revalidation

Webhooks that Strapi sends **out**, to rebuild your site for example, are not affected by anything here. Creating or changing one sends an `info` alert, because attackers use webhooks to copy content.
