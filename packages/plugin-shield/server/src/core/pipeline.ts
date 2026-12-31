import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { Core } from '@strapi/types';
import type { Context, Next } from 'koa';

import type { Runtime } from '../runtime';

export interface Rule {
  name: string;
  /** Runs before Strapi handles the request. Throw a `Refusal` or an `Answer` to stop it. */
  before?(ctx: Context): Promise<void> | void;
  /** Runs once the outcome is known, with the error when there was one. */
  after?(ctx: Context, error?: unknown): Promise<void> | void;
}

/** Stops a request with an answer of our own. */
export class Answer {
  constructor(
    readonly body: unknown,
    readonly status = 200
  ) {}
}

/** Stops a request by letting an error through, as if nothing had been in its way. */
export class Refusal {
  constructor(readonly error: Error) {}
}

type ErrorName = 'ValidationError' | 'UnauthorizedError' | 'ForbiddenError' | 'RateLimitError';
type ErrorClass = new (message?: string, details?: object) => Error;

const STATUS: Record<ErrorName, number> = {
  ValidationError: 400,
  UnauthorizedError: 401,
  ForbiddenError: 403,
  RateLimitError: 429,
};
let classes: Partial<Record<ErrorName, ErrorClass>> = {};

/**
 * Finds the error classes Strapi itself uses. It only recognises its own copy, and a plugin that
 * brings another one along would have its errors reported as crashes.
 */
export const loadStrapiErrors = (strapi: Core.Strapi) => {
  classes = {};
  const plugins = strapi.config.get('enabledPlugins') as
    Record<string, { pathToPlugin?: string } | undefined> | undefined;
  // Always there, and part of Strapi.
  const path = plugins?.['content-manager']?.pathToPlugin;
  try {
    if (path) classes = createRequire(join(path, 'package.json'))('@strapi/utils').errors;
  } catch {
    // Written out by hand instead, see below.
  }
};

/** One of Strapi's own errors, thrown so that it takes the same way out as the real one. */
export const strapiError = (name: ErrorName, message: string, details: object = {}) => {
  const StrapiError = classes[name];
  if (StrapiError) return new Refusal(new StrapiError(message, details));
  const status = STATUS[name];
  return new Answer({ data: null, error: { status, name, message, details } }, status);
};
export const forbidden = () => strapiError('ForbiddenError', 'Forbidden');

/** Whether the request did what it asked for. */
export const succeeded = (ctx: Context, error?: unknown) =>
  error === undefined && ctx.status >= 200 && ctx.status < 400;

export const createPipeline = (
  { strapi, counters }: Pick<Runtime, 'strapi' | 'counters'>,
  rules: Rule[]
) => {
  /** A broken rule must not take the site down, or fill the log while it is broken. */
  const failed = (rule: Rule, error: unknown) => {
    // Not its message: that of a database error can hold the values of the query.
    const { code, name } = (error ?? {}) as { code?: string; name?: string };
    if (counters.hit(`rule-error:${rule.name}`, 60_000) === 1) {
      strapi.log.error(`shield: rule ${rule.name} failed and was skipped (${code ?? name})`);
    }
  };

  return async (ctx: Context, next: Next) => {
    for (const rule of rules) {
      if (!rule.before) continue;
      try {
        await rule.before(ctx);
      } catch (error) {
        if (error instanceof Refusal) throw error.error;
        if (error instanceof Answer) {
          ctx.status = error.status;
          ctx.body = error.body;
          return;
        }
        failed(rule, error);
      }
    }

    let failure: unknown;
    let hasFailed = false;
    try {
      await next();
    } catch (error) {
      failure = error ?? new Error('unknown');
      hasFailed = true;
    }

    for (const rule of rules) {
      if (!rule.after) continue;
      try {
        await rule.after(ctx, failure);
      } catch (error) {
        failed(rule, error);
      }
    }

    if (hasFailed) throw failure;
  };
};
