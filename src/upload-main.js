import { decodeRoomToken } from './storage/RoomSession.js';
import { normalizeImageFile } from './storage/PhotoStore.js';
import { createTreeShare, readTreeShare, MAX_SHARE_PHOTOS } from './storage/TreeShare.js';
import { fetchPhotoDataUrl } from './storage/photoData.js';

const $ = (id) => document.getElementById(id);
const fileInput = $('file-input');
const grid = $('grid');
const count = $('count');
const btnSelect = $('btn-select');
const btnUpload = $('btn-upload');
const stepPick = $('step-pick');
const stepDone = $('step-done');
const btnMore = $('btn-more');
const statusEl = $('status');
const subtitle = $('subtitle');
const progressEl = $('progress');
const progressBar = $('progress-bar');

// 一次压缩到位（900px 以内、单张 ≤300KB），与云端校验规格一致，上传前不再二次处理
const FINAL_IMAGE = { maxSide: 900, quality: 0.72, maxBytes: 300 * 1024 };

let credentials = null;
let selected = []; // 本次新选的照片（已按最终规格压缩）

// 树上已有的照片分两步加载：
// 1) 先只读清单拿到张数（很快），选图时就能立刻算额度、立刻开始处理；
// 2) 真正点上传时再并行下载已有照片的字节（用于原样保留），避免一打开页面就下载十几 MB 拖慢选图。
let existingUrls = [];
let metaLoaded = false;
let metaPromise = null;
let existing = []; // 树上已有照片的 dataURL（与云端字节一致，上传时直接复用）
let existingLoaded = false;
let existingPromise = null;

let processing = false;
let uploading = false;
let trimNotice = '';

const nextPaint = () => new Promise((resolve) => {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  } else {
    setTimeout(resolve, 0);
  }
});

function setStatus(message, isError = false) {
  if (!message) {
    statusEl.classList.add('hidden');
    statusEl.textContent = '';
    return;
  }
  statusEl.classList.remove('hidden');
  statusEl.classList.toggle('err', isError);
  statusEl.textContent = message;
}

/** percent 为 null 时显示来回滑动的“处理中”动画，避免看起来卡死 */
function setProgress({ visible = true, percent = null } = {}) {
  if (!progressEl || !progressBar) return;
  progressEl.classList.toggle('hidden', !visible);
  if (!visible) {
    progressEl.classList.remove('indeterminate');
    return;
  }
  if (percent === null) {
    progressEl.classList.add('indeterminate');
    progressBar.style.width = '';
  } else {
    progressEl.classList.remove('indeterminate');
    const value = Math.max(0, Math.min(100, percent));
    progressBar.style.width = value + '%';
  }
}

function existingCount() {
  if (existingLoaded) return existing.length;
  return metaLoaded ? existingUrls.length : 0;
}

function updateCounts() {
  const ex = existingCount();
  if (ex) {
    count.textContent = `树上已有 ${ex} 张（自动保留）· 本次新增 ${selected.length} 张 · 最多 ${MAX_SHARE_PHOTOS} 张`;
  } else {
    count.textContent = `已选 ${selected.length} 张 · 最多 ${MAX_SHARE_PHOTOS} 张`;
  }
  if (!uploading && !processing) {
    btnUpload.disabled = selected.length === 0;
    btnUpload.textContent = selected.length ? `上传到车机（${selected.length} 张）` : '上传到车机';
  }
}

function limitMessage() {
  const ex = existingCount();
  if (ex) {
    const room = Math.max(0, MAX_SHARE_PHOTOS - ex);
    return `最多 ${MAX_SHARE_PHOTOS} 张，树上已有 ${ex} 张，最多还能添加 ${room} 张`;
  }
  return `最多 ${MAX_SHARE_PHOTOS} 张`;
}

function createThumb(dataUrl, index) {
  const cell = document.createElement('div');
  cell.className = 'thumb';
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = `第 ${index + 1} 张照片`;
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'del';
  del.textContent = '×';
  del.setAttribute('aria-label', `删除第 ${index + 1} 张`);
  del.addEventListener('click', () => {
    selected.splice(index, 1);
    trimNotice = '';
    renderGrid();
    if (!selected.length) setStatus('');
  });
  cell.append(img, del);
  return cell;
}

function renderGrid() {
  grid.innerHTML = '';
  selected.forEach((dataUrl, index) => grid.append(createThumb(dataUrl, index)));
  updateCounts();
}

function appendThumb(dataUrl, index) {
  grid.append(createThumb(dataUrl, index));
  updateCounts();
}

/** 树上已有照片数变化时，确保本次新增不超过剩余额度 */
function reconcileSelection() {
  const ex = existingCount();
  const maxNew = Math.max(0, MAX_SHARE_PHOTOS - ex);
  if (selected.length > maxNew) {
    const dropped = selected.length - maxNew;
    selected = selected.slice(0, maxNew);
    renderGrid();
    trimNotice = ex
      ? `树上已有 ${ex} 张，最多还能添加 ${maxNew} 张（已移除超出的 ${dropped} 张）`
      : `最多 ${MAX_SHARE_PHOTOS} 张（已移除超出的 ${dropped} 张）`;
    if (!processing) setStatus(trimNotice, true);
  } else {
    updateCounts();
  }
}

/** 只读取房间清单（张数 + 图片地址），不下载图片字节 */
function ensureMeta() {
  if (metaLoaded) return Promise.resolve();
  if (!metaPromise) {
    metaPromise = readTreeShare(credentials.shareId)
      .then((snapshot) => {
        existingUrls = Array.isArray(snapshot?.photos) ? snapshot.photos.map((photo) => photo.url) : [];
        metaLoaded = true;
        metaPromise = null;
        reconcileSelection();
      })
      .catch((err) => {
        const msg = String(err?.message || '');
        // 新房间还没有发布过照片属于正常情况
        if (/尚未分享|已失效/.test(msg)) {
          existingUrls = [];
          metaLoaded = true;
          metaPromise = null;
          updateCounts();
          return;
        }
        metaPromise = null;
        throw err;
      });
  }
  return metaPromise;
}

/** 并行拉取已有照片字节（最多 4 路并发），失败会抛出并由上传按钮重试 */
async function fetchExistingPhotos() {
  const urls = existingUrls;
  if (!urls.length) return [];
  const results = new Array(urls.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      const index = cursor++;
      results[index] = await fetchPhotoDataUrl(urls[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, () => worker()));
  return results;
}

function ensureExisting() {
  if (existingLoaded) return Promise.resolve();
  if (!existingPromise) {
    existingPromise = (async () => {
      await ensureMeta();
      const list = await fetchExistingPhotos();
      existing = list;
      existingLoaded = true;
      existingPromise = null;
      reconcileSelection();
      updateCounts();
    })().catch((err) => {
      existingPromise = null;
      throw err;
    });
  }
  return existingPromise;
}

/** 选图后立即开始处理：不等云端、逐张压缩并实时出现缩略图，界面始终有反馈 */
async function onFiles(files) {
  const incoming = Array.from(files || []).filter((f) => f && /^image\//i.test(f.type));
  fileInput.value = '';
  if (!incoming.length || processing) return;
  processing = true;
  trimNotice = '';
  btnSelect.disabled = true;
  btnUpload.disabled = true;
  setStatus('开始处理照片…');
  setProgress({ percent: 0 });
  await nextPaint();

  // 还没拿到已有照片张数时先按最多 50 张处理，拿到清单后再自动裁剪并提示
  const candidates = incoming.slice(0, MAX_SHARE_PHOTOS);
  let overflow = incoming.length > candidates.length;
  let failed = 0;
  let added = 0;

  try {
    for (let i = 0; i < candidates.length; i++) {
      if (existingCount() + selected.length >= MAX_SHARE_PHOTOS) {
        overflow = true;
        break;
      }
      setStatus(`正在处理照片 ${i + 1} / ${candidates.length}…`);
      setProgress({ percent: Math.round((i / candidates.length) * 100) });
      await nextPaint();
      try {
        const { dataUrl } = await normalizeImageFile(candidates[i], FINAL_IMAGE);
        selected.push(dataUrl);
        appendThumb(dataUrl, selected.length - 1);
        added += 1;
      } catch {
        failed += 1;
      }
    }
  } finally {
    processing = false;
    btnSelect.disabled = false;
    setProgress({ visible: false });
    updateCounts();
  }

  if (trimNotice) {
    setStatus(trimNotice, true);
  } else if (overflow && added) {
    setStatus(`${limitMessage()}，已保留前 ${added} 张${failed ? `，${failed} 张无法读取` : ''}`, true);
  } else if (failed && added) {
    setStatus(`有 ${failed} 张照片无法读取已跳过，成功添加 ${added} 张`, true);
  } else if (failed) {
    setStatus(`${failed} 张照片无法读取，请换几张再试`, true);
  } else if (overflow) {
    setStatus(limitMessage(), true);
  } else {
    setStatus('');
  }
  updateCounts();
}

function init() {
  const params = new URL(location.href).searchParams;
  const token = params.get('room');
  if (!token) {
    subtitle.textContent = '本页需要从车机上的二维码打开，请扫描车机屏幕上的二维码。';
    btnSelect.disabled = true;
    btnUpload.disabled = true;
    setStatus('缺少房间信息，请用微信扫描车机上的二维码', true);
    return;
  }
  try {
    credentials = decodeRoomToken(token);
  } catch (err) {
    btnSelect.disabled = true;
    btnUpload.disabled = true;
    setStatus(err.message, true);
    return;
  }

  // 后台只拉清单（不下载图片字节），很快完成；失败时上传前会重试
  ensureMeta().catch(() => {});

  btnSelect.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => onFiles(fileInput.files));
  btnUpload.addEventListener('click', async () => {
    if (!selected.length || !credentials || uploading || processing) return;
    uploading = true;
    btnSelect.disabled = true;
    btnUpload.disabled = true;
    btnUpload.textContent = '正在准备上传…';
    setStatus(existingLoaded ? '正在整理照片…' : '正在读取树上已有照片…');
    setProgress({ percent: null });
    await nextPaint();
    try {
      await ensureExisting();
      reconcileSelection();
      if (!selected.length) {
        throw new Error(trimNotice || limitMessage());
      }
      const photos = [...existing, ...selected];
      if (photos.length > MAX_SHARE_PHOTOS) {
        throw new Error(`树上已有 ${existing.length} 张，最多还能添加 ${MAX_SHARE_PHOTOS - existing.length} 张`);
      }
      btnUpload.textContent = '正在上传…';
      await createTreeShare(
        {
          greeting: 'Happy New Year 2027',
          blessing: { to: '', lines: [] },
          themeId: 'newYearGold',
          photos,
        },
        {
          credentials,
          compress: async (url) => url, // 选图时已压缩到最终规格，避免上传前二次处理造成卡顿
          onProgress: (msg, info) => {
            setStatus(msg);
            if (info?.phase === 'upload' && info.total) {
              setProgress({ percent: 5 + Math.round((info.done / info.total) * 92) });
              btnUpload.textContent = `正在上传 ${info.done} / ${info.total}`;
            } else if (info?.phase === 'prepare' && info.total) {
              setProgress({ percent: Math.min(5, Math.round((info.done / info.total) * 5)) });
            } else if (info?.phase === 'finish') {
              setProgress({ percent: 98 });
              btnUpload.textContent = '即将完成…';
            } else {
              setProgress({ percent: null });
            }
          },
        }
      );
      // 已上传的照片并入“已有”，再点“继续添加”时只传新增部分
      existing = photos;
      existingLoaded = true;
      selected = [];
      renderGrid();
      setProgress({ visible: false });
      stepPick.classList.add('hidden');
      stepDone.classList.remove('hidden');
      setStatus('');
    } catch (err) {
      setProgress({ visible: false });
      setStatus(err?.message || '上传失败，请检查网络后重试', true);
    } finally {
      uploading = false;
      btnSelect.disabled = false;
      updateCounts();
    }
  });
  btnMore.addEventListener('click', () => {
    stepDone.classList.add('hidden');
    stepPick.classList.remove('hidden');
    setStatus('');
    setProgress({ visible: false });
    updateCounts();
    btnSelect.disabled = false;
  });
}

init();
