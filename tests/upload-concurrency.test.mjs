import assert from 'node:assert/strict';
import test from 'node:test';
import { createTreeShare } from '../src/storage/TreeShare.js';

function newStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

const credentials = {
  browserId: '12345678-1234-4234-8234-123456789abc',
  browserKey: 'a'.repeat(64),
  shareId: '95c39200-6ebb-4ee8-8fd1-fc323b236d3b',
  managementKey: 'b'.repeat(64),
};

const photos = Array.from({ length: 9 }, (_, i) => `data:image/jpeg;base64,${btoa('photo-' + i)}`);

test('createTreeShare uploads photos concurrently (max 3) and reports structured progress', async () => {
  let active = 0;
  let maxActive = 0;
  const uploaded = [];
  const events = [];
  let targetId = null;
  const request = async (input) => {
    if (input.action === 'begin') {
      targetId = input.targetId;
      assert.equal(input.targetId, credentials.shareId);
      const manifest = input.manifest;
      assert.equal(manifest.photos.length, photos.length);
      return { uploadedIds: [manifest.files[0].fileId] };
    }
    if (input.action === 'upload') {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      uploaded.push(input.fileId);
      return { fileId: input.fileId, bytes: 10 };
    }
    if (input.action === 'finish') return { shareId: targetId };
    throw new Error('unexpected action ' + input.action);
  };

  const shareId = await createTreeShare(
    { greeting: 'Happy New Year 2027', blessing: { to: '', lines: [] }, themeId: 'newYearGold', photos },
    {
      storage: newStorage(),
      request,
      compress: async (url) => url,
      credentials,
      onProgress: (message, info) => events.push({ message, info }),
    }
  );

  assert.equal(shareId, credentials.shareId);
  // 9 张去重后共 9 个文件，其中 1 个 begin 已标记上传，剩 8 张并发上传
  assert.equal(uploaded.length, photos.length - 1);
  assert.equal(new Set(uploaded).size, photos.length - 1);
  assert.equal(maxActive, 3, '最多 3 路并发，既提速又不过度占用手机上行');

  const uploadEvents = events.filter((event) => event.info?.phase === 'upload');
  // 首条进度（1 / 9，复用的那 1 张已算完成）+ 每完成 1 张上报一次，直到 9 / 9
  assert.equal(uploadEvents.length, photos.length);
  assert.deepEqual(
    uploadEvents.map((event) => event.info.done),
    Array.from({ length: photos.length }, (_, i) => i + 1)
  );
  assert.ok(uploadEvents.every((event) => event.info.total === photos.length));
  assert.equal(events.at(-1).info.phase, 'finish');
});

test('createTreeShare stops dispatching new uploads after a failure and does not finish', async () => {
  let finishCalled = false;
  let uploadCalls = 0;
  const request = async (input) => {
    if (input.action === 'begin') return { uploadedIds: [] };
    if (input.action === 'upload') {
      const call = ++uploadCalls;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (call === 2) throw new Error('照片上传失败，请重试');
      return { fileId: input.fileId, bytes: 10 };
    }
    if (input.action === 'finish') {
      finishCalled = true;
      return { shareId: input.shareId };
    }
  };
  await assert.rejects(
    createTreeShare(
      { greeting: 'Happy New Year 2027', blessing: { to: '', lines: [] }, themeId: 'newYearGold', photos: photos.slice(0, 6) },
      { storage: newStorage(), request, compress: async (url) => url, credentials }
    ),
    /照片上传失败/
  );
  assert.equal(finishCalled, false, '有照片失败时不能发布');
  assert.ok(uploadCalls <= 4, '失败后不再派发剩余照片（首轮 3 路 + 至多 1 路已在进行）');
});
