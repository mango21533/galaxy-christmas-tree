import { decodeRoomToken } from './storage/RoomSession.js';
import { normalizeImageFile } from './storage/PhotoStore.js';
import { createTreeShare, MAX_SHARE_PHOTOS } from './storage/TreeShare.js';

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

let credentials = null;
let selected = []; // 已选文件的压缩后 dataUrl 列表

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
  count.textContent = `已选 ${selected.length} 张 · 最多 ${MAX_SHARE_PHOTOS} 张`;
  btnUpload.disabled = selected.length === 0;
}

async function onFiles(files) {
  const incoming = Array.from(files || []).filter((f) => f && /^image\//i.test(f.type));
  if (!incoming.length) return;
  setStatus('正在读取照片…');
  try {
    const room = MAX_SHARE_PHOTOS - selected.length;
    if (room <= 0) {
      setStatus(`最多 ${MAX_SHARE_PHOTOS} 张，请先删除一些照片`, true);
      return;
    }
    for (const file of incoming.slice(0, room)) {
      const { dataUrl } = await normalizeImageFile(file, { maxSide: 1000, quality: 0.82 });
      selected.push(dataUrl);
    }
    renderGrid();
    setStatus('');
  } catch (err) {
    setStatus(err?.message || '读取照片失败，请重试', true);
  } finally {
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

  btnSelect.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => onFiles(fileInput.files));
  btnUpload.addEventListener('click', async () => {
    if (!selected.length || !credentials) return;
    btnUpload.disabled = true;
    btnSelect.disabled = true;
    setStatus('正在上传到你的云端…');
    try {
      await createTreeShare(
        {
          greeting: 'Happy New Year 2027',
          blessing: { to: '', lines: [] },
          themeId: 'newYearGold',
          photos: selected,
        },
        {
          credentials,
          onProgress: (msg) => setStatus(msg),
        }
      );
      stepPick.classList.add('hidden');
      stepDone.classList.remove('hidden');
      setStatus('');
    } catch (err) {
      setStatus(err?.message || '上传失败，请检查网络后重试', true);
      btnUpload.disabled = false;
      btnSelect.disabled = false;
    }
  });
  btnMore.addEventListener('click', () => {
    stepDone.classList.add('hidden');
    stepPick.classList.remove('hidden');
    btnUpload.disabled = selected.length === 0;
    btnSelect.disabled = false;
    setStatus('');
  });
}

init();
