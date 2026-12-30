import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomUploadDialog } from '../src/ui/RoomUploadDialog.js';
import { roomWallId } from '../src/storage/roomPhotoSync.js';

const photo = (id, object, token = 'a') => ({
  id,
  url: `https://demo.supabase.co/storage/v1/object/sign/tree-share-photos/u/${object}.jpg?token=${token}`,
});

function fakeDialog() {
  const events = { added: [], removed: [], refreshed: 0 };
  const wall = {
    items: [],
    addPhoto({ id, dataUrl }) {
      if (this.items.some((it) => it.id === id)) return;
      this.items.push({ id, dataUrl });
      events.added.push(id);
    },
    removePhoto(id) {
      this.items = this.items.filter((it) => it.id !== id);
      events.removed.push(id);
    },
  };
  const dialog = Object.create(RoomUploadDialog.prototype);
  Object.assign(dialog, {
    experience: { photoWall: wall },
    onPhotosChanged: () => { events.refreshed++; },
    timer: null,
    dialogOpen: false,
    inFlight: false,
    started: true,
    lastSignature: null,
    addQueue: [],
    addTimer: null,
    pendingIds: new Set(),
    wantedIds: null,
    cacheMap: new Map(),
    persistTimer: null,
  });
  dialog._cachePhoto = async () => {};
  dialog._persistCache = () => {};
  return { dialog, wall, events };
}

const flush = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

test('room sync adds photos incrementally and never reloads when only signed tokens rotate', async () => {
  const { dialog, wall, events } = fakeDialog();
  const first = [photo('photo-1-0', 'obj1'), photo('photo-2-1', 'obj2'), photo('photo-3-2', 'obj3')];

  dialog._applySnapshot(first);
  await flush();
  assert.equal(wall.items.length, 3);
  assert.equal(events.added.length, 3);

  // 下次轮询同一批照片但签名 token 变了：不应有任何增删
  const rotated = first.map((p) => ({ ...p, url: p.url.replace('token=a', 'token=b') }));
  const changed = dialog._applySnapshot(rotated);
  assert.equal(changed, false);
  assert.equal(events.added.length, 3);
  assert.equal(events.removed.length, 0);

  // 手机端追加 1 张：只新增这一张
  const appended = [...rotated, photo('photo-4-3', 'obj4')];
  dialog._applySnapshot(appended);
  await flush();
  assert.equal(wall.items.length, 4);
  assert.equal(events.added.length, 4);
  assert.deepEqual(events.removed, []);
});

test('room sync replaces photos when a same-length set is swapped in', async () => {
  const { dialog, wall, events } = fakeDialog();
  dialog._applySnapshot([photo('photo-1-0', 'old1'), photo('photo-2-1', 'old2')]);
  await flush();
  const oldIds = wall.items.map((it) => it.id);
  assert.equal(oldIds.length, 2);

  // 同数量但换成另一组对象：id 文本相同、对象路径不同，必须移除旧图并加新图
  dialog._applySnapshot([photo('photo-1-0', 'new1'), photo('photo-2-1', 'new2')]);
  await flush();
  assert.deepEqual(events.removed.sort(), oldIds.sort());
  const newIds = wall.items.map((it) => it.id);
  assert.equal(newIds.length, 2);
  assert.ok(newIds.every((id) => !oldIds.includes(id)));
  assert.deepEqual(newIds, [roomWallId(photo('photo-1-0', 'new1')), roomWallId(photo('photo-2-1', 'new2'))]);
});

test('renewing a room clears only room photos and keeps locally added photos', async () => {
  const { dialog, wall } = fakeDialog();
  wall.items.push({ id: 'photo-local-1', dataUrl: 'data:image/jpeg;base64,AAAA' });
  dialog._applySnapshot([photo('photo-1-0', 'obj1')]);
  await flush();
  assert.equal(wall.items.length, 2);

  dialog._clearRoomPhotos();
  assert.deepEqual(wall.items.map((it) => it.id), ['photo-local-1']);
  assert.equal(dialog.cacheMap.size, 0);
  assert.equal(dialog.addQueue.length, 0);
});
