import fs from 'fs';
import path from 'path';

const root = process.cwd();

describe('service worker never keeps API responses', () => {
  test('vite.config.js has no runtime caching and imports the cleanup script', () => {
    const config = fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8');
    expect(config).not.toMatch(/runtimeCaching\s*:/);
    expect(config).toMatch(/importScripts:\s*\['\/sw-cleanup\.js'\]/);
  });

  test.each(['install', 'activate'])('the cleanup script deletes the old api-cache on %s and waits for it', (type) => {
    const listeners = {};
    const self = {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      indexedDB: { deleteDatabase: jest.fn() },
    };
    const deletion = Promise.resolve(true);
    const caches = { delete: jest.fn(() => deletion) };
    const source = fs.readFileSync(path.join(root, 'public/sw-cleanup.js'), 'utf8');
    new Function('self', 'caches', source)(self, caches);

    const event = { waitUntil: jest.fn() };
    listeners[type](event);

    expect(caches.delete).toHaveBeenCalledWith('api-cache');
    expect(event.waitUntil).toHaveBeenCalledWith(deletion);
    if (type === 'activate') {
      expect(self.indexedDB.deleteDatabase).toHaveBeenCalledWith('workbox-expiration');
    }
  });
});
