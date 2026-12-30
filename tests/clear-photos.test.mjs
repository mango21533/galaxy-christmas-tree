import assert from 'node:assert/strict';
import test from 'node:test';
import { clearTreeSharePhotos } from '../src/storage/TreeShare.js';
import { RoomUploadDialog } from '../src/ui/RoomUploadDialog.js';
import { roomWallId } from '../src/storage/roomPhotoSync.js';

const creds = {
  browserId: '11111111-1111-4111-8111-111111111111',
  browserKey: 'a'.repeat(64),
  shareId: '22222222-2222-4222-8222-222222222222',
  managementKey: 'b'.repeat(64),
};

test('clearTreeSharePhotos republishes the same room with an empty photo list', async () => {
  const calls = [];
  const request = async (input) => {
    calls.push(input);
    if (input.action === 'read') {
      return {
        snapshot: {
          version: 1,
          greeting: '2027 一起跨年',
          blessing: { to: '', lines: ['新年快乐'] },
          themeId: 'newYearGold',
          photos: [{ id: 'photo-1-0', url: 'https://demo.supabase.co/x.jpg?token=a' }],
        },
      };
    }
    if (input.action === 'begin') return { shareId: input.shareId, uploadedIds: [], reusedIds: [] };
    if (input.action === 'finish') return { shareId: creds.shareId };
    return {};
  };

  assert.equal(await clearTreeSharePhotos(creds, { request }), true);
  assert.deepEqual(calls.map((c) => c.action), ['read', 'begin', 'finish']);

  const begin = calls[1];
  // 写回同一个房间 shareId（二维码保持不变），但使用新的上传会话避免与旧会话冲突
  assert.equal(begin.targetId, creds.shareId);
  assert.notEqual(begin.shareId, creds.shareId);
  assert.equal(begin.managementKey, creds.managementKey);
  assert.equal(begin.browserId, creds.browserId);
  assert.equal(begin.browserKey, creds.browserKey);
  assert.deepEqual(begin.manifest.photos, []);
  assert.deepEqual(begin.manifest.files, []);
  // 保留房间原有祝福语与主题，只清空照片
  assert.equal(begin.manifest.greeting, '2027 一起跨年');
  assert.equal(begin.manifest.themeId, 'newYearGold');
  assert.deepEqual(begin.manifest.blessing.lines, ['新年快乐']);

  assert.equal(calls[2].shareId, begin.shareId);
  assert.equal(calls[2].managementKey, creds.managementKey);
});

test('clearTreeSharePhotos treats a never-published room as already empty', async () => {
  const calls = [];
  const request = async (input) => {
    calls.push(input);
    if (input.action === 'read') throw new Error('这份星河圣诞树尚未分享或已失效');
    return {};
  };

  assert.equal(await clearTreeSharePhotos(creds, { request }), true);
  assert.deepEqual(calls.map((c) => c.action), ['read']);
});

function fakeRoomDialog() {
  const events = { refreshed: 0 };
  const wall = {
    items: [],
    addPhoto({ id, dataUrl }) {
      if (!this.items.some((it) => it.id === id)) this.items.push({ id, dataUrl });
    },
    removePhoto(id) {
      this.items = this.items.filter((it) => it.id !== id);
    },
  };
  const dialog = Object.create(RoomUploadDialog.prototype);
  Object.assign(dialog, {
    experience: { photoWall: wall },
    onPhotosChanged: () => { events.refreshed++; },
    onStatus: () => {},
    statusEl: null,
    room: creds,
    timer: null,
    dialogOpen: true,
    inFlight: false,
    clearing: false,
    epoch: 0,
    started: true,
    lastSignature: 'previous',
    addQueue: [],
    addTimer: null,
    pendingIds: new Set(),
    wantedIds: null,
    cacheMap: new Map(),
    persistTimer: null,
  });
  return { dialog, wall, events };
}

test('clearAllPhotos empties the wall, queue and cache for the current room', async (t) => {
  const calls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.action === 'read') {
      return new Response(
        JSON.stringify({
          snapshot: { photos: [{ id: 'photo-1-0', url: 'https://demo.supabase.co/a.jpg?token=a' }] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (body.action === 'begin') {
      return new Response(JSON.stringify({ shareId: body.shareId, uploadedIds: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ shareId: creds.shareId }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  t.after(() => {
    globalThis.fetch = prevFetch;
  });

  const { dialog, wall, events } = fakeRoomDialog();
  const roomId = roomWallId({ id: 'photo-1-0', url: 'https://demo.supabase.co/a.jpg?token=a' });
  wall.items.push({ id: roomId, dataUrl: 'data:image/jpeg;base64,AAAA' });
  wall.items.push({ id: 'photo-local-1', dataUrl: 'data:image/jpeg;base64,BBBB' });
  dialog.cacheMap.set(roomId, 'data:image/jpeg;base64,AAAA');
  dialog.pendingIds.add('room-queued');
  dialog.addQueue.push({ id: 'photo-9-8', url: 'https://demo.supabase.co/q.jpg' });

  await dialog.clearAllPhotos();

  // 只移除房间照片，本地上传的照片由「清空」按钮另行清理
  assert.deepEqual(wall.items.map((it) => it.id), ['photo-local-1']);
  assert.equal(dialog.cacheMap.size, 0);
  assert.equal(dialog.addQueue.length, 0);
  assert.equal(dialog.pendingIds.size, 0);
  assert.equal(dialog.lastSignature, '');
  assert.equal(dialog.wantedIds.size, 0);
  assert.equal(dialog.clearing, false);
  assert.ok(events.refreshed >= 1);

  assert.deepEqual(calls.map((c) => c.action), ['read', 'begin', 'finish']);
  assert.equal(calls[1].targetId, creds.shareId);
  assert.deepEqual(calls[1].manifest.photos, []);
});

test('clearAllPhotos keeps photos intact when the cloud refuses the clear', async (t) => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === 'read') {
      return new Response(JSON.stringify({ snapshot: { photos: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: '今天生成海报次数较多，请明天再试' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  t.after(() => {
    globalThis.fetch = prevFetch;
  });

  const { dialog, wall } = fakeRoomDialog();
  const roomId = roomWallId({ id: 'photo-1-0', url: 'https://demo.supabase.co/a.jpg?token=a' });
  wall.items.push({ id: roomId, dataUrl: 'data:image/jpeg;base64,AAAA' });
  dialog.cacheMap.set(roomId, 'data:image/jpeg;base64,AAAA');

  await assert.rejects(() => dialog.clearAllPhotos(), /今天生成海报次数较多/);
  assert.deepEqual(wall.items.map((it) => it.id), [roomId]);
  assert.equal(dialog.cacheMap.size, 1);
  assert.equal(dialog.clearing, false);
});
