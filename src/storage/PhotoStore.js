const DB_NAME = 'GalaxyTreePhotosDB';
const STORE_NAME = 'photos';
const DB_VERSION = 1;

const readBlobAsDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('读取图片文件失败'));
  reader.onload = () => resolve(String(reader.result || ''));
  reader.readAsDataURL(blob);
});

const canvasToJpegBlob = (canvas, quality) => new Promise((resolve, reject) => {
  if (typeof canvas.toBlob !== 'function') {
    reject(new Error('当前浏览器不支持异步导出图片'));
    return;
  }
  canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('无法将照片压缩到分享大小'));
  }, 'image/jpeg', quality);
});

/** 优先用 createImageBitmap 后台解码（支持 EXIF 方向），解码失败时回退到 <img> */
async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      };
    } catch {
      // 某些浏览器/格式不支持 createImageBitmap（或 imageOrientation 参数），走兼容分支
    }
  }
  const dataUrl = await readBlobAsDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('图片解码失败'));
    image.onload = () => resolve(image);
    image.src = dataUrl;
  });
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    release: () => {},
  };
}

function drawScaled(ctx, canvas, source, w, h) {
  canvas.width = w;
  canvas.height = h;
  ctx.fillStyle = '#09070c';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
}

/** 旧版同步导出（toDataURL），仅在异步 toBlob 不可用时兜底 */
async function normalizeImageFileLegacy(file, { maxSide, quality, maxBytes }) {
  const dataUrlSource = await readBlobAsDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('图片解码失败'));
    image.onload = () => resolve(image);
    image.src = dataUrlSource;
  });
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
  let w = Math.max(1, Math.round(img.width * scale));
  let h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) || canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建图片画布');
  while (true) {
    drawScaled(ctx, canvas, img, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
    const bytes = (dataUrl.length - 23) * 3 / 4 - padding;
    if (dataUrl.startsWith('data:image/jpeg;base64,') && bytes <= maxBytes) {
      return { dataUrl, width: w, height: h };
    }
    if (Math.max(w, h) <= 64) throw new Error('无法将照片压缩到分享大小');
    w = Math.max(1, Math.floor(w * 0.8));
    h = Math.max(1, Math.floor(h * 0.8));
  }
}

/**
 * 将用户上传的任意图片文件统一规范化为 sRGB 像素的 JPEG DataURL，
 * 最长边限制在 maxSide（默认 1024px），防止大图占满显存及广色域偏色。
 * 采用后台解码 + 异步 toBlob 编码，避免多选大图时阻塞页面导致“点了没反应”。
 */
export async function normalizeImageFile(file, { maxSide = 1024, quality = 0.88, maxBytes = Infinity } = {}) {
  let decoded;
  try {
    decoded = await decodeImageSource(file);
  } catch (err) {
    throw err?.message ? err : new Error('图片解码失败');
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height, 1));
    let w = Math.max(1, Math.round(decoded.width * scale));
    let h = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) || canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建图片画布');
    while (true) {
      drawScaled(ctx, canvas, decoded.source, w, h);
      let blob;
      try {
        blob = await canvasToJpegBlob(canvas, quality);
      } catch {
        // toBlob 不可用（极老浏览器）时退回旧实现
        return await normalizeImageFileLegacy(file, { maxSide, quality, maxBytes });
      }
      if (blob.type === 'image/jpeg' && blob.size <= maxBytes) {
        const dataUrl = await readBlobAsDataUrl(blob);
        if (dataUrl.startsWith('data:image/jpeg;base64,')) {
          return { dataUrl, width: w, height: h };
        }
      }
      if (Math.max(w, h) <= 64) throw new Error('无法将照片压缩到分享大小');
      w = Math.max(1, Math.floor(w * 0.8));
      h = Math.max(1, Math.floor(h * 0.8));
    }
  } finally {
    decoded.release?.();
  }
}

export class PhotoStore {
  constructor() {
    this.db = null;
    this.memory = [];
  }

  async init() {
    if (!('indexedDB' in window)) return;
    try {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('IndexedDB unavailable, using in-memory store:', err);
      this.db = null;
    }
  }

  async getAll() {
    if (!this.db) return [...this.memory];
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([...this.memory]);
      } catch {
        resolve([...this.memory]);
      }
    });
  }

  async add(item) {
    this.memory.push(item);
    if (!this.db) return;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async remove(id) {
    this.memory = this.memory.filter((p) => p.id !== id);
    if (!this.db) return;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async clear() {
    this.memory = [];
    if (!this.db) return;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
