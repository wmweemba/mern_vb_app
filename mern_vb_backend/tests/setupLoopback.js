// supertest starts each app on a random port on all interfaces (IPv6 wildcard), then
// connects to 127.0.0.1. On macOS another local program may already own that port on
// 127.0.0.1 alone; the request then reaches that program and the test fails with a stray
// 404 or a timeout. Connecting to ::1 reaches our own server instead. Falls back to
// 127.0.0.1 where the server has no IPv6 address.
const Test = require('supertest/lib/test');
const original = Test.prototype.serverAddress;
Test.prototype.serverAddress = function (app, path) {
  const url = original.call(this, app, path);
  const server = this._server || app;
  const address = server && server.address && server.address();
  return address && address.family === 'IPv6' ? url.replace('//127.0.0.1:', '//[::1]:') : url;
};
