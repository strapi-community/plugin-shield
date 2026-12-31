module.exports = ({ env }) => ({
  shield: { enabled: env.bool('SHIELD_ENABLED', true), config: global.__playground?.shield ?? {} },
  'users-permissions': {
    config: { jwtSecret: env('JWT_SECRET', 'playground-jwt-secret'), ratelimit: { enabled: false } },
  },
  graphql: { config: { shadowCRUD: true } },
});
