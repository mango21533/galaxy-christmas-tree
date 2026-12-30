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

// 一次压缩到位（900px 以内、单张 ≤300KB），与云端校验规格一致，上传前不再二次处理
const FINAL_IMAGE = { maxSide: 900, quality: 0.72, maxBytes: 300 * 1024 };

let credentials = null;
let existing = []; // 树上已有的照片（dataURL，字节与云端一致，上传时直接复用，不重复上传）
let existingLoaded = false;
let existingPromise = null;
let selected = []; // 本次新选的照片（已按最终规格压缩）

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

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

function updateCounts() {
  if (existing.length) {
    count.textContent = `树上已有 ${existing.length} 张（自动保留）· 本次新增 ${selected.length} 张 · 最多 ${MAX_SHARE_PHOTOS} 张`;
  } else {
    count.textContent = `已选 ${selected.length} 张 · 最多 ${MAX_SHARE_PHOTOS} 张`;
  }
  btnUpload.disabled = selected.length === 0;
}

function renderGrid() {
  grid.innerHTML = '';
  selected.forEach((dataUrl, index) => {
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
      renderGrid();
    });
    cell.append(img, del);
    grid.append(cell);
  });
  updateCounts();
}

/** 预读房间树上已有的照片；读不到已有照片时上传前会再次校验，避免误覆盖旧照片 */
async function loadExistingPhotos() {
  try {
    const snapshot = await readTreeShare(credentials.shareId);
    const photos = Array.isArray(snapshot?.photos) ? snapshot.photos : [];
    const list = [];
    for (const photo of photos) {
      list.push(await fetchPhotoDataUrl(photo.url));
    }
    return list;
  } catch (err) {
    const msg = String(err?.message || '');
    // 新房间还没有发布过照片属于正常情况
    if (/尚未分享|已失效/.test(msg)) return [];
    throw err;
  }
}

function ensureExisting() {
  if (existingLoaded) return Promise.resolve();
  if (!existingPromise) {
    existingPromise = loadExistingPhotos()
      .then((list) => {
        existing = list;
        existingLoaded = true;
        updateCounts();
      })
      .catch((err) => {
        existingPromise = null;
        throw err;
      });
  }
  return existingPromise;
}

async function onFiles(files) {
  const incoming = Array.from(files || []).filter((f) => f && /^image\//i.test(f.type));
  if (!incoming.length) return;
  try {
    await ensureExisting();
  } catch {
    // 已有照片稍后在上传前再确认
  }
  const used = existing.length + selected.length;
  const room = MAX_SHARE_PHOTOS - used;
  if (room <= 0) {
    setStatus(`最多 ${MAX_SHARE_PHOTOS} 张${existing.length ? `，树上已有 ${existing.length} 张` : ''}，请先删除一些照片`, true);
    fileInput.value = '';
    return;
  }
  const batch = incoming.slice(0, room);
  btnSelect.disabled = true;
  try {
    for (let i = 0; i < batch.length; i++) {
      setStatus(`正在处理照片 ${i + 1} / ${batch.length}…`);
      await nextTick(); // 先让进度文字刷新，避免界面看起来卡住
      const { dataUrl } = await normalizeImageFile(batch[i], FINAL_IMAGE);
      selected.push(dataUrl);
      await nextTick();
    }
    if (batch.length < incoming.length) {
      setStatus(`最多 ${MAX_SHARE_PHOTOS} 张，已保留前 ${batch.length} 张`, true);
    } else {
      setStatus('');
    }
  } catch (err) {
    setStatus(err?.message || '读取照片失败，请重试', true);
  } finally {
    renderGrid();
    btnSelect.disabled = false;
    fileInput.value = '';
  }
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

  // 后台预读树上已有照片，选图期间就能完成；失败时上传前会重试
  ensureExisting().catch(() => {});

  btnSelect.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => onFiles(fileInput.files));
  btnUpload.addEventListener('click', async () => {
    if (!selected.length || !credentials) return;
    btnUpload.disabled = true;
    btnSelect.disabled = true;
    setStatus('正在确认树上已有照片…');
    try {
      await ensureExisting();
      const photos = [...existing, ...selected];
      if (photos.length > MAX_SHARE_PHOTOS) {
        throw new Error(`树上已有 ${existing.length} 张，最多还能添加 ${MAX_SHARE_PHOTOS - existing.length} 张`);
      }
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
          onProgress: (msg) => setStatus(msg),
        }
      );
      // 已上传的照片并入“已有”，再点“继续添加”时只传新增部分
      existing = photos;
      selected = [];
      renderGrid();
      stepPick.classList.add('hidden');
      stepDone.classList.remove('hidden');
      setStatus('');
    } catch (err) {
      setStatus(err?.message || '上传失败，请检查网络后重试', true);
      btnUpload.disabled = selected.length === 0;
      btnSelect.disabled = false;
    }
  });
  btnMore.addEventListener('click', () => {
    stepDone.classList.add('hidden');
    stepPick.classList.remove('hidden');
    updateCounts();
    btnSelect.disabled = false;
    setStatus('');
  });
}

init();
