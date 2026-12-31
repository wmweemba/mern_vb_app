// jest.config.js
// Run tests through `pnpm test [file]`, not `npx jest`. The mongodb 7 driver loads `os` with
// a dynamic import(), which Jest only allows under node --experimental-vm-modules (set in the
// package.json scripts). Without it every database test fails to connect with "Missing
// required sub-document 'driver' in the client metadata document".
module.exports = {
  setupFiles: ['<rootDir>/tests/setupLoopback.js'],
  testEnvironment: 'node',
  verbose: true,
  testMatch: ['**/tests/**/*.test.js', '**/?(*.)+(spec|test).js'],
  coveragePathIgnorePatterns: ['/node_modules/', '/dist/'],
};
