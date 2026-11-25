// jest.config.js
module.exports = {
  setupFiles: ['<rootDir>/tests/setupLoopback.js'],
  testEnvironment: 'node',
  verbose: true,
  testMatch: ['**/tests/**/*.test.js', '**/?(*.)+(spec|test).js'],
  coveragePathIgnorePatterns: ['/node_modules/', '/dist/'],
};
