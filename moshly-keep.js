/**
 * MoshlyKeep, Moshly's side: holds a copy of what each tool stores on this device.
 *
 * Safari throws away the localStorage of a page inside a frame when the app is closed, even on our own
 * subdomains (https://bugs.webkit.org/show_bug.cgi?id=231879). moshly.io is not in a frame, so its own
 * storage stays. The copy never leaves the device. One record per account, tool and key.
 * The tool's side and the messages: emptytown/moshly-modules (modules/MoshlyKeep).
 */
window.MoshlyKeep = (() => {
  'use strict';

  const DB = 'moshly-keep';
  const STORE = 'items';
  /** Per tool. localStorage itself holds about 5 million characters. */
  const MAX_CHARS = 6_000_000;

  let opening = null;
  const open = () => (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      // "Erase" in the dashboard, maybe in another tab, must not wait for this page to close.
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      resolve(req.result);
    };
    req.onerror = () => { opening = null; reject(req.error); };
  }));

  const rangeOf = (user, tool) => IDBKeyRange.bound([user, tool, ''], [user, tool, []], false, true);

  /** Everything kept for a tool: { key: value }. */
  async function read(user, tool) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE);
      const store = tx.objectStore(STORE);
      const keys = store.getAllKeys(rangeOf(user, tool));
      const values = store.getAll(rangeOf(user, tool));
      tx.oncomplete = () => resolve(Object.fromEntries(keys.result.map((key, i) => [key[2], values.result[i]])));
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  /** `changes`: { key: value, or null when removed }. All of them or none. */
  async function write(user, tool, changes) {
    const valid = Object.entries(changes).filter(([, value]) => value === null || typeof value === 'string');
    if (valid.reduce((sum, [, value]) => sum + (value?.length ?? 0), 0) > MAX_CHARS) throw new Error('too much to keep');
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const [key, value] of valid) {
        if (value === null) store.delete([user, tool, key]);
        else store.put(value, [user, tool, key]);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  return { read, write };
})();
