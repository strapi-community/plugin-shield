'use strict';

const { randomBytes } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const supertest = require('supertest');

const ADMIN = {
  email: 'admin@example.com',
  password: 'Password123',
  firstname: 'Ada',
  lastname: 'Admin',
};
let app;
let logs = [];
let database = {};
const realNow = Date.now;
let offset = 0;

// One database per jest worker, in memory-backed storage where there is one: creating the
// schema on a disk that syncs every write takes most of a boot.
const dbDir = path.join(
  fs.existsSync('/dev/shm') ? '/dev/shm' : os.tmpdir(),
  'strapi-playground-tests'
);
const dbFile = () => path.join(dbDir, `${process.ppid}-${process.env.JEST_WORKER_ID || 1}.db`);
const removeDb = () => {
  if ((process.env.DATABASE_CLIENT || 'sqlite') !== 'sqlite') return;
  for (const suffix of ['', '-shm', '-wal', '-journal'])
    fs.rmSync(dbFile() + suffix, { force: true });
};

/** On a database server, every fresh start gets a new database, so that tests can run side by side. */
const createDatabase = async () => {
  const client = process.env.DATABASE_CLIENT || 'sqlite';
  if (client === 'sqlite') return {};
  const name = `playground_${randomBytes(6).toString('hex')}`;
  const options = {
    host: process.env.DATABASE_HOST || '127.0.0.1',
    port: Number(process.env.DATABASE_PORT),
    user: process.env.DATABASE_ROOT_USERNAME,
    password: process.env.DATABASE_ROOT_PASSWORD,
  };
  if (client === 'postgres') {
    const connection = new (require('pg').Client)({ ...options, database: 'postgres' });
    await connection.connect();
    await connection.query(`CREATE DATABASE ${name}`);
    await connection.end();
  } else {
    const connection = await require('mysql2/promise').createConnection({
      ...options,
      // A throwaway server on this machine.
      allowPublicKeyRetrieval: true,
    });
    await connection.query(`CREATE DATABASE ${name} CHARACTER SET utf8mb4`);
    await connection.end();
  }
  return {
    DATABASE_NAME: name,
    DATABASE_USERNAME: options.user,
    DATABASE_PASSWORD: options.password,
  };
};

/** Boots the playground. `keepDb` restarts on the same data. */
const start = async ({
  shield = {},
  env = {},
  admin,
  server,
  features,
  endUsers,
  keepDb = false,
} = {}) => {
  const { createStrapi } = require('@strapi/strapi');
  if (!keepDb) {
    removeDb();
    database = await createDatabase();
  }
  fs.mkdirSync(path.dirname(dbFile()), { recursive: true });
  for (const key of Object.keys(process.env))
    if (key.startsWith('SHIELD_')) delete process.env[key];
  Object.assign(process.env, { DATABASE_FILENAME: dbFile() }, database, env);
  global.__playground = { shield, admin, server, features, endUsers };
  logs = [];
  const root = process.cwd();
  app = createStrapi({ appDir: root, distDir: root });
  // Kept apart: Strapi still logs from work in the background after `app` is gone.
  const { log } = app;
  for (const level of ['error', 'warn', 'info', 'http', 'debug']) {
    log[level] = (...args) => {
      logs.push({
        level,
        text: args
          .map((a) => (typeof a === 'string' ? a : (a?.message ?? JSON.stringify(a))))
          .join(' '),
      });
      return log;
    };
  }
  await app.load();
  app.server.mount();
  return app;
};

const stop = async ({ keepDb = false } = {}) => {
  if (typeof jest !== 'undefined') jest.restoreAllMocks();
  offset = 0;
  if (app) await app.destroy();
  app = undefined;
  if (!keepDb) removeDb();
};

const agent = () => supertest.agent(app.server.httpServer);
const createFirstAdmin = async () => {
  const res = await agent().post('/admin/register-admin').send(ADMIN);
  if (res.status !== 200)
    throw new Error(`register-admin: ${res.status} ${JSON.stringify(res.body)}`);
};

const login = async (credentials = ADMIN) => {
  const { email, password } = credentials;
  const res = await agent().post('/admin/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.accessToken ?? res.body.data.token;
};

/** Moves the clock forward, for the plugin and for Strapi alike. */
const advance = (ms) => {
  offset += ms;
  if (!jest.isMockFunction(Date.now))
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
};

/** The plugin's events, read back from its log lines. */
const shieldEvents = () =>
  logs
    .filter(({ text }) => text.startsWith('shield event '))
    .map(({ text }) => JSON.parse(text.slice('shield event '.length)));

/** Login tokens carry whole seconds, so a new one has to be from a later second to count as new. */
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1_050));

module.exports = {
  nextSecond,
  shieldEvents,
  login,
  advance,
  ADMIN,
  start,
  stop,
  agent,
  createFirstAdmin,
  logs: () => logs,
};
