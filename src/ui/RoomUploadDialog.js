import QRCode from 'qrcode';
import { APP_CONFIG } from '../config/app.config.js';
import { loadOrCreateRoom, renewRoom, roomUploadUrl } from '../storage/RoomSession.js';
import { readTreeShare } from '../storage/TreeShare.js';

const POLL_MS = 4000;

/**
 * 车机端「扫码上传」房间：
 * - 生成并显示一个二维码，手机微信扫码后打开上传页把照片写进这个房间；
 * - 车机端定时轮询房间，发现照片变化就自动加载到圣诞树上。
 */
export class RoomUploadDialog {
  constructor({ experience, onPhotosChanged, onStatus } = {}) {
    this.experience = experience;
    this.onPhotosChanged = onPhotosChanged;
    this.onStatus = onStatus;
    this.room = loadOrCreateRoom();
    this.pollTimer = null;
    this.lastSignature = '';
    this.pendingRoomPhotos = new Map(); // id -> dataUrl（由房间同步来的照片）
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
        <p class="photo-modal-tip">用手机微信扫描下方二维码，选择照片上传。上传后车机会自动显示，无需在车机上选文件。</p>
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
    this.onStatus?.(text, isError);
  }

  async open() {
    this.wrap.classList.remove('hidden');
    await this._renderQr();
    await this.poll(true);
    this._startPolling();
  }

  close() {
    this.wrap.classList.add('hidden');
    this._stopPolling();
  }

  async renew() {
    this.room = renewRoom();
    this.pendingRoomPhotos.clear();
    this.lastSignature = '';
    await this._renderQr();
    this._setStatus('已生成新二维码，请用手机重新扫码。');
    await this.poll(true);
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
      this._setStatus('二维码已就绪，请用手机微信扫码上传照片。');
    } catch {
      this._setStatus('二维码生成失败，请刷新页面重试', true);
    }
  }

  _startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => this.poll(false), POLL_MS);
  }

  _stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async poll(manual = false) {
    try {
      const snapshot = await readTreeShare(this.room.shareId);
      const photos = Array.isArray(snapshot?.photos) ? snapshot.photos : [];
      const signature = photos.map((p) => `${p.id}:${p.url}`).join('|');
      if (signature === this.lastSignature) {
        if (manual) this._setStatus(`已是最新：共 ${photos.length} 张照片。`);
        return;
      }
      this.lastSignature = signature;
      this._syncPhotos(photos);
      this._setStatus(`已同步 ${photos.length} 张照片到圣诞树。`);
    } catch (err) {
      const msg = String(err?.message || '');
      if (/尚未分享|已失效|404/.test(msg)) {
        if (manual) this._setStatus('还没有照片，请先用手机扫码上传。');
        return;
      }
      this._setStatus(msg || '检查照片失败，稍后自动重试', true);
    }
  }

  _syncPhotos(photos) {
    const wall = this.experience?.photoWall;
    if (!wall) return;
    // 移除上次由本房间同步的照片（保留车机本地上传的照片）
    for (const id of this.pendingRoomPhotos.keys()) {
      if (wall.items.some((it) => it.id === id)) wall.removePhoto(id);
    }
    this.pendingRoomPhotos.clear();
    photos.forEach((photo, index) => {
      const id = `room-${photo.id || index}`;
      this.pendingRoomPhotos.set(id, photo.url);
      wall.addPhoto({ id, dataUrl: photo.url });
    });
    this.onPhotosChanged?.();
  }
}
