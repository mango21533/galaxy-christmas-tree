/** 把 Blob 读成 dataURL（字节保持不变，便于复用同 sha256 的云端照片） */
export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取照片失败'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

/** 拉取图片地址并转成 dataURL（签名链接过期后本地缓存仍可使用） */
export async function fetchPhotoDataUrl(url, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('当前环境不支持读取照片');
  const res = await fetchImpl(url);
  if (!res?.ok) throw new Error('读取照片失败');
  return blobToDataUrl(await res.blob());
}
