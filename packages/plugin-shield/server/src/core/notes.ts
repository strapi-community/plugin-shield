import type { Context } from 'koa';

/**
 * What database hooks noticed during a request, for the rules to act on when it is over. A hook
 * can run inside a transaction, which on SQLite holds the only connection there is: writing
 * something of our own from there would wait for itself.
 */
interface Notes {
  tokens: { uid: string; id: string | number }[];
  /** Admins whose password was changed. */
  passwords: Set<string>;
}

const NOTES = Symbol('shield.notes');

export const notesOf = (ctx: Context): Notes => {
  const state = ctx.state as Record<symbol, Notes | undefined>;
  return (state[NOTES] ??= { tokens: [], passwords: new Set() });
};
