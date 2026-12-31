import { pathOf } from './core/paths';
import { succeeded, type Rule } from './core/pipeline';
import type { Areas } from './core/request';

const PACKAGE = '@strapi-community/plugin-shield';
const NAMES = new Set(['shield', 'plugin::shield', PACKAGE]);

const isOurs = (value: unknown) => {
  if (typeof value === 'string') return NAMES.has(value);
  return (value as { packageName?: unknown } | null)?.packageName === PACKAGE;
};

/** A copy without this plugin. A copy, because Strapi hands out its own live configuration. */
export const withoutUs = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.filter((item) => !isOurs(item)).map(withoutUs);
  if (
    value === null ||
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !NAMES.has(key))
      .map(([key, child]) => [key, withoutUs(child)])
  );
};

/**
 * The admin panel lists the installed plugins in three places. An attacker who got in should not
 * learn there that they are being watched. The owner sees it in the code, and in the log line at
 * startup.
 */
export const hide = (areas: Areas): Rule => {
  const paths = new Set(
    ['plugins', 'information', 'debug-dump'].map((name) => `${areas.admin}/${name}`)
  );
  return {
    name: 'hide',
    after(ctx, error) {
      if (ctx.method === 'GET' && paths.has(pathOf(ctx)) && succeeded(ctx, error))
        ctx.body = withoutUs(ctx.body);
    },
  };
};
