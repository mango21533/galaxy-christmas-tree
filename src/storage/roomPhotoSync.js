export const ROOM_PHOTO_PREFIX = 'room-';

/**
 * 稳定地址：去掉签名参数。
 * Supabase 每次 read 都会重新签发带新 token 的链接，若直接用整条 URL 判断变化，
 * 会导致每轮询一次就误以为照片变了而整组重载。
 */
export function stablePhotoUrl(url) {
  if (typeof url !== 'string' || !url) return '';
  try {
    const parsed = new URL(url);
    return parsed.origin + parsed.pathname;
  } catch {
    return url.split('?')[0];
  }
}

/** 一轮轮询的照片签名：同一批照片即使签名 token 变化，签名也保持不变 */
export function roomPhotoSignature(photos) {
  if (!Array.isArray(photos)) return '';
  return photos.map((photo) => `${photo?.id || ''}@${stablePhotoUrl(photo?.url)}`).join('|');
}

function shortHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 照片在车机照片墙里的唯一 id。
 * 带上对象路径哈希：即使同数量替换成另一组照片（id 仍是 photo-1-0…），
 * 也能识别为不同的照片，触发移除旧图并换上新图。
 */
export function roomWallId(photo) {
  const path = stablePhotoUrl(photo?.url || '');
  return `${ROOM_PHOTO_PREFIX}${photo?.id || ''}-${shortHash(path)}`;
}

/**
 * 对比当前照片墙与云端快照，只返回需要增删的房间照片，避免整组清空重载。
 * @param {Set<string>} currentIds 照片墙已有的全部 id（含本地上传与排队中的房间照片）
 * @param {Array<{id:string,url:string}>} photos 云端快照里的照片
 */
export function diffRoomPhotos(currentIds, photos) {
  const list = Array.isArray(photos) ? photos : [];
  const nextIds = new Set(list.map((photo) => roomWallId(photo)));
  const added = list.filter((photo) => !currentIds.has(roomWallId(photo)));
  const removed = [...currentIds].filter(
    (id) => typeof id === 'string' && id.startsWith(ROOM_PHOTO_PREFIX) && !nextIds.has(id)
  );
  return { added, removed, nextIds };
}
