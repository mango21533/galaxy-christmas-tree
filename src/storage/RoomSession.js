import { newRoomCredentials, isRoomCredentials } from './TreeShare.js';

const ROOM_KEY = 'galaxy_tree_room_session';
const ROOM_VERSION = 1;

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** 把房间凭证编码为二维码里携带的 token */
export function encodeRoomToken(credentials) {
  if (!isRoomCredentials(credentials)) throw new Error('房间凭证无效');
  return b64urlEncode(JSON.stringify({ v: ROOM_VERSION, ...credentials }));
}

/** 从 token 还原并校验房间凭证 */
export function decodeRoomToken(token) {
  try {
    const data = JSON.parse(b64urlDecode(String(token || '')));
    if (data.v !== ROOM_VERSION) throw new Error('版本不符');
    const credentials = {
      browserId: data.browserId,
      browserKey: data.browserKey,
      shareId: data.shareId,
      managementKey: data.managementKey,
    };
    if (!isRoomCredentials(credentials)) throw new Error('凭证无效');
    return credentials;
  } catch {
    throw new Error('二维码无效或已损坏，请重新打开车机上的二维码');
  }
}

/** 车机端：读取本地房间凭证，没有则新建并持久化（刷新页面后房间不变） */
export function loadOrCreateRoom(storage = localStorage) {
  let raw = null;
  try {
    raw = JSON.parse(storage.getItem(ROOM_KEY));
  } catch {
    // 忽略损坏的本地缓存
  }
  if (isRoomCredentials(raw)) return raw;
  const room = newRoomCredentials();
  try {
    storage.setItem(ROOM_KEY, JSON.stringify(room));
  } catch {
    // 本地存储不可用时仍可在本次会话中使用
  }
  return room;
}

/** 车机端：作废并重建房间（旧二维码里的照片将不再可写） */
export function renewRoom(storage = localStorage) {
  const room = newRoomCredentials();
  try {
    storage.setItem(ROOM_KEY, JSON.stringify(room));
  } catch {
    // 忽略本地存储异常
  }
  return room;
}

/** 生成手机端上传页地址：优先使用配置的公开地址，否则用当前站点相对路径 */
export function roomUploadUrl(credentials, uploadPage) {
  const base = uploadPage || 'upload.html';
  const url = new URL(base, location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', encodeRoomToken(credentials));
  return url.href;
}
