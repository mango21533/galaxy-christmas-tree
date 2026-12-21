import assert from 'node:assert/strict';
import test from 'node:test';
import { createTreeShare, newRoomCredentials, isRoomCredentials } from '../src/storage/TreeShare.js';
import { encodeRoomToken, decodeRoomToken } from '../src/storage/RoomSession.js';

const photoA = 'data:image/jpeg;base64,YWJj';

function newStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test('newRoomCredentials produces valid, unique credentials', () => {
  const a = newRoomCredentials();
  const b = newRoomCredentials();
  assert.equal(isRoomCredentials(a), true);
  assert.notEqual(a.shareId, b.shareId);
  assert.notEqual(a.managementKey, b.managementKey);
  assert.match(a.browserId, /^[0-9a-f-]{36}$/i);
  assert.match(a.managementKey, /^[a-f0-9]{64}$/);
});

test('room token round-trips through base64url', () => {
  const room = newRoomCredentials();
  const token = encodeRoomToken(room);
  const decoded = decodeRoomToken(token);
  assert.deepEqual(decoded, room);
  assert.throws(() => decodeRoomToken('garbage'), /二维码无效/);
});

test('createTreeShare with credentials writes to the fixed room via targetId and skips local drafts', async () => {
  const room = newRoomCredentials();
  const calls = [];
  const storage = newStorage();
  let roomTarget = null;
  const request = async (input) => {
    calls.push(input);
    if (input.action === 'begin') {
      roomTarget = input.targetId;
      return { uploadedIds: [] };
    }
    // 真实后端 finish 查 session 表返回 targetId（房间 shareId），不是 sessionId
    if (input.action === 'finish') return { shareId: roomTarget };
  };
  const shareId = await createTreeShare(
    { greeting: 'Merry Christmas', blessing: { to: '', lines: [] }, themeId: 'pinkGold', photos: [photoA] },
    { storage, compress: async (url) => url, request, credentials: room }
  );

  assert.equal(shareId, room.shareId);
  const begin = calls.find((c) => c.action === 'begin');
  assert.equal(begin.targetId, room.shareId);
  // 每次上传用全新 sessionId，避免与上次同 manifest 的会话冲突
  assert.notEqual(begin.shareId, room.shareId);
  assert.match(begin.shareId, /^[0-9a-f-]{36}$/i);
  assert.equal(begin.browserId, room.browserId);
  assert.equal(begin.managementKey, room.managementKey);
  // 房间模式不应写入本地分享草稿
  assert.equal(storage.getItem('galaxy_tree_share_identity'), null);
  assert.deepEqual(calls.map((c) => c.action), ['begin', 'upload', 'finish']);
});

test('createTreeShare rejects malformed credentials', async () => {
  const request = async () => ({});
  await assert.rejects(
    () => createTreeShare(
      { photos: [photoA] },
      { storage: newStorage(), compress: async (u) => u, request, credentials: { shareId: 'bad' } }
    ),
    /房间凭证无效/
  );
});
