export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // Links and quotes do not fit in a fixed width.
    'body-max-line-length': [0],
    'footer-max-line-length': [0],
  },
};
