const isInstalled = (name) => {
  try {
    return Boolean(require.resolve(`${name}/package.json`));
  } catch {
    return false;
  }
};

module.exports = ({ env }) => ({
  shield: { enabled: env.bool('SHIELD_ENABLED', true), config: global.__playground?.shield ?? {} },
  // A project has one of these two for the users of its site.
  ...(isInstalled('@strapi/plugin-end-users')
    ? {
        'end-users': {
          config: {
            secret: 'playground-end-users-secret-of-32-chars',
            rateLimit: { enabled: false },
            ...global.__playground?.endUsers,
          },
        },
      }
    : {
        'users-permissions': {
          config: {
            jwtSecret: env('JWT_SECRET', 'playground-jwt-secret'),
            ratelimit: { enabled: false },
          },
        },
      }),
  graphql: { config: { shadowCRUD: true } },
});
