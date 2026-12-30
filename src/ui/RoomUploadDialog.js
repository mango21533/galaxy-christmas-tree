import QRCode from 'qrcode';
import { APP_CONFIG } from '../config/app.config.js';
import { loadOrCreateRoom, renewRoom, roomUploadUrl } from '../storage/RoomSession.js';
import { clearTreeSharePhotos, readTreeShare, requestTreeShare } from '../storage/TreeShare.js';
import {
  clearCachedRoomPhotos,
  loadCachedRoomPhotos,
  saveCachedRoomPhotos,
} from '../storage/RoomPhotoCache.js';
import { fetchPhotoDataUrl } from '../storage/photoData.js';
import {
  ROOM_PHOTO_PREFIX,
  diffRoomPhotos,
  roomPhotoSignature,
  roomWallId,
} from '../storage/roomPhotoSync.js';

const FAST_POLL_MS = 4000; // 弹窗打开时：快速刷新
const SLOW_POLL_MS = 15000; // 弹窗关闭后：后台低频同步，新上传的照片也能自动出现
const ADD_BATCH = 2; // 每帧最多上墙几张，避免一次性建几十张贴图造成卡顿
const ADD_INTERVAL_MS = 28;
const CACHE_SAVE_DEBOUNCE_MS = 600;

/**
 * 车机端「扫码上传」房间：
 * - 生成并显示一个二维码，手机微信扫码后打开上传页把照片写进这个房间；
 * - 车机端定时轮询房间，按差异增量同步照片，不再整组清空重载；
 * - 同步过的照片会缓存到本机 IndexedDB，下次打开页面自动恢复，无需重新上传。
 */
export class RoomUploadDialog {
  constructor({ experience, onPhotosChanged, onStatus } = {}) {
    this.experience = experience;
    this.onPhotosChanged = onPhotosChanged;
    this.onStatus = onStatus;
    this.room = loadOrCreateRoom();
    this.timer = null;
    this.dialogOpen = false;
    this.inFlight = false;
    this.started = false;
    this.lastSignature = null;
    this.clearing = false;
    this.epoch = 0;
    this.addQueue = [];
    this.addTimer = null;
    this.pendingIds = new Set();
    this.wantedIds = null;
    this.cacheMap = new Map(); // wallId -> dataUrl（本机缓存的照片字节）
    this.persistTimer = null;
    this._build();
  }

  _build() {
    const wrap = document.createElement('div');
    wrap.className = 'room-modal hidden';
    wrap.id = 'room-modal';
    wrap.innerHTML = `
      <div class="room-modal-card">
        <div class="photo-modal-header">
          <strong>扫码上传照片</strong>
          <button class="cam-close" id="room-close" aria-label="关闭">×</button>
        </div>
        <p class="photo-modal-tip">用手机微信扫描下方二维码，选择照片上传。上传后车机会自动显示，无需在车机上选文件。照片会自动保留，下次打开无需重新上传。</p>
        <div class="room-qr-wrap"><canvas id="room-qr" width="220" height="220"></canvas></div>
        <p class="room-status" id="room-status" role="status">正在生成二维码…</p>
        <div class="photo-modal-actions">
          <button class="tool-btn" id="room-renew" type="button">刷新二维码</button>
          <button class="tool-btn active" id="room-refresh" type="button">立即检查照片</button>
        </div>
        <p class="photo-modal-tip">提示：二维码相当于这个房间的上传凭证，请勿发给陌生人。</p>
      </div>`;
    document.body.append(wrap);
    this.wrap = wrap;
    this.statusEl = wrap.querySelector('#room-status');
    this.qrCanvas = wrap.querySelector('#room-qr');
    wrap.querySelector('#room-close').addEventListener('click', () => this.close());
    wrap.querySelector('#room-renew').addEventListener('click', () => this.renew());
    wrap.querySelector('#room-refresh').addEventListener('click', () => this.poll(true));
  }

  _setStatus(text, isError = false) {
    if (this.statusEl) {
      this.statusEl.textContent = text;
      this.statusEl.classList.toggle('err', isError);
    }
    if (this.dialogOpen) this.onStatus?.(text, isError);
  }

  /**
   * 页面启动后调用一次：先恢复本机缓存（秒出照片），再后台与云端对账并持续低频同步。
   * 这样刷新页面 / 车机重启后照片仍在，无需重新扫码上传。
   */
  async start() {
    if (this.started) return;
    this.started = true;
    await this._restoreCache();
    this._schedule(SLOW_POLL_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.poll(false);
    });
    this.poll(false);
  }

  async _restoreCache() {
    const items = await loadCachedRoomPhotos();
    const wall = this.experience?.photoWall;
    if (!Array.isArray(items) || !items.length || !wall) return;
    for (const item of items) {
      if (!item?.id?.startsWith(ROOM_PHOTO_PREFIX) || !item.dataUrl) continue;
      this.cacheMap.set(item.id, item.dataUrl);
      if (!wall.items.some((it) => it.id === item.id)) {
        wall.addPhoto({ id: item.id, dataUrl: item.dataUrl });
      }
    }
    if (this.cacheMap.size > 0) this.onPhotosChanged?.();
  }

  async open() {
    this.dialogOpen = true;
    this.wrap.classList.remove('hidden');
    this._schedule(FAST_POLL_MS);
    await this._renderQr();
    await this.poll(true);
  }

  close() {
    this.dialogOpen = false;
    this.wrap.classList.add('hidden');
    this._schedule(SLOW_POLL_MS);
  }

  async renew() {
    const oldRoom = this.room;
    this.epoch++;
    // 移除本房间旧照片与缓存，再换新房间（旧房间尽力通知云端回收，释放配额）
    this._clearRoomPhotos();
    this.room = renewRoom();
    try {
      requestTreeShare({
        action: 'revoke',
        shareId: oldRoom.shareId,
        browserId: oldRoom.browserId,
        browserKey: oldRoom.browserKey,
      }).catch(() => {});
    } catch {
      // 回收失败不影响新房间使用
    }
    this.lastSignature = null;
    this.wantedIds = null;
    await clearCachedRoomPhotos();
    this.onPhotosChanged?.();
    await this._renderQr();
    this._setStatus('已生成新二维码，请用手机重新扫码。');
    await this.poll(true);
  }

  /**
   * 清空全部扫码照片（车机「清空」按钮调用）：
   * 1. 让云端房间发布空快照——二维码/房间凭证不变，之后仍可继续扫码上传，旧照片由云端回收；
   * 2. 移除照片墙上的房间照片，清掉同步队列与本机缓存，避免下一轮轮询又把照片同步回来。
   */
  async clearAllPhotos() {
    this.clearing = true;
    this.epoch++;
    try {
      await clearTreeSharePhotos(this.room);
      this.lastSignature = '';
      this.wantedIds = new Set();
      this._clearRoomPhotos();
      await clearCachedRoomPhotos();
    } finally {
      this.clearing = false;
    }
    this.onPhotosChanged?.();
    if (this.dialogOpen) this._setStatus('已清空全部照片，可继续用手机扫码上传。');
  }

  _clearRoomPhotos() {
    const wall = this.experience?.photoWall;
    if (wall) {
      for (const item of [...wall.items]) {
        if (item.id.startsWith(ROOM_PHOTO_PREFIX)) wall.removePhoto(item.id);
      }
    }
    this.addQueue = [];
    this.pendingIds.clear();
    if (this.addTimer) {
      clearTimeout(this.addTimer);
      this.addTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.cacheMap.clear();
  }

  async _renderQr() {
    const url = roomUploadUrl(this.room, APP_CONFIG.UPLOAD_PAGE);
    try {
      await QRCode.toCanvas(this.qrCanvas, url, {
        width: 220,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#1a1020', light: '#ffffff' },
      });
      if (this.dialogOpen) this._setStatus('二维码已就绪，请用手机微信扫码上传照片。');
    } catch {
      this._setStatus('二维码生成失败，请刷新页面重试', true);
    }
  }

  _schedule(ms) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      this.timer = null;
      if (typeof document === 'undefined' || !document.hidden) {
        await this.poll(false);
      }
      this._schedule(this.dialogOpen ? FAST_POLL_MS : SLOW_POLL_MS);
    }, ms);
  }

  async poll(manual = false) {
    if (this.inFlight || this.clearing) return;
    this.inFlight = true;
    const epoch = this.epoch;
    try {
      const snapshot = await readTreeShare(this.room.shareId);
      // 请求期间用户点了清空或换了房间，丢弃这份过期快照，避免把已清空的照片又同步回来
      if (epoch !== this.epoch) return;
      const photos = Array.isArray(snapshot?.photos) ? snapshot.photos : [];
      // 只比较稳定的照片标识（去掉每次都会变化的签名 token），避免每 4 秒整组重载
      const signature = roomPhotoSignature(photos);
      if (signature === this.lastSignature) {
        if (manual) this._setStatus(`已是最新：共 ${photos.length} 张照片。`);
        return;
      }
      this.lastSignature = signature;
      const changed = this._applySnapshot(photos);
      if (changed && photos.length === 0) this.onPhotosChanged?.();
      if (this.dialogOpen) this._setStatus(`已同步 ${photos.length} 张照片到跨年树。`);
    } catch (err) {
      const msg = String(err?.message || '');
      if (/尚未分享|已失效|404/.test(msg)) {
        if (manual) this._setStatus('还没有照片，请先用手机扫码上传。');
        return;
      }
      if (manual) this._setStatus(msg || '检查照片失败，稍后自动重试', true);
    } finally {
      this.inFlight = false;
    }
  }

  _applySnapshot(photos) {
    const wall = this.experience?.photoWall;
    if (!wall) return false;
    const knownIds = new Set(wall.items.map((it) => it.id));
    for (const id of this.pendingIds) knownIds.add(id);
    const { added, removed } = diffRoomPhotos(knownIds, photos);
    this.wantedIds = new Set(photos.map((photo) => roomWallId(photo)));
    let changed = false;

    for (const id of removed) {
      this.pendingIds.delete(id);
      this.addQueue = this.addQueue.filter((photo) => roomWallId(photo) !== id);
      if (wall.items.some((it) => it.id === id)) wall.removePhoto(id);
      this.cacheMap.delete(id);
      changed = true;
    }
    if (removed.length) this._persistCache();

    if (added.length) {
      this._enqueue(added);
      changed = true;
    }
    return changed;
  }

  _enqueue(photos) {
    for (const photo of photos) {
      const id = roomWallId(photo);
      if (this.pendingIds.has(id)) continue;
      this.pendingIds.add(id);
      this.addQueue.push(photo);
    }
    this._drain();
  }

  _drain() {
    const wall = this.experience?.photoWall;
    if (!wall) return;
    if (this.addTimer) return;
    let count = 0;
    while (count < ADD_BATCH && this.addQueue.length) {
      const photo = this.addQueue.shift();
      const id = roomWallId(photo);
      if (!wall.items.some((it) => it.id === id)) {
        wall.addPhoto({ id, dataUrl: photo.url });
      }
      this.pendingIds.delete(id);
      this._cachePhoto(id, photo.url);
      count++;
    }
    if (this.addQueue.length) {
      this.addTimer = setTimeout(() => {
        this.addTimer = null;
        this._drain();
        if (!this.addQueue.length) this.onPhotosChanged?.();
      }, ADD_INTERVAL_MS);
    } else {
      this.onPhotosChanged?.();
    }
  }

  /** 把云端照片字节转存到本机缓存，供下次打开页面直接恢复（不依赖会过期的签名链接） */
  async _cachePhoto(id, url) {
    if (!id || !url || this.cacheMap.has(id)) return;
    try {
      const dataUrl = await fetchPhotoDataUrl(url);
      // 抓取期间照片可能已被移除或房间已刷新
      if (this.wantedIds && !this.wantedIds.has(id)) return;
      this.cacheMap.set(id, dataUrl);
      this._persistCache();
    } catch {
      // 缓存失败不影响本次显示，下次打开会自动从云端重新拉取
    }
  }

  _persistCache() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      const wanted = this.wantedIds;
      const items = [...this.cacheMap.entries()]
        .filter(([id]) => !wanted || wanted.has(id))
        .map(([id, dataUrl]) => ({ id, dataUrl }));
      saveCachedRoomPhotos(items).catch(() => {});
    }, CACHE_SAVE_DEBOUNCE_MS);
  }
}
