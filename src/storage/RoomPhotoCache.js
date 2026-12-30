const DB_NAME = 'GalaxyTreeRoomDB';
const STORE_NAME = 'photos';
const DB_VERSION = 1;

function openCacheDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('open failed'));
  });
}

/** 读取车机本地缓存的上次扫码照片（dataURL 形式，不依赖会过期的签名链接） */
export async function loadCachedRoomPhotos() {
  try {
    const db = await openCacheDb();
    try {
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      });
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** 用完整照片集合覆盖写入缓存 */
export async function saveCachedRoomPhotos(items) {
  if (!Array.isArray(items)) return false;
  try {
    const db = await openCacheDb();
    try {
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        for (const item of items) {
          if (item?.id && typeof item.dataUrl === 'string' && item.dataUrl) store.put(item);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export async function clearCachedRoomPhotos() {
  return saveCachedRoomPhotos([]);
}
