'use strict';

const fs = require('fs');
const path = require('path');

const storageDir = process.env.STORAGE_DIR || path.join(__dirname, 'storage');
const dataDir = path.join(storageDir, 'data');
const queueFile = path.join(dataDir, 'review-queue.json');

function ensureStore() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(queueFile)) {
    fs.writeFileSync(queueFile, JSON.stringify({ nextId: 1, items: [], history: [] }, null, 2));
  }
}

function readStore() {
  ensureStore();
  try {
    const value = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
    return {
      nextId: Number.isInteger(value.nextId) ? value.nextId : 1,
      items: Array.isArray(value.items) ? value.items : [],
      history: Array.isArray(value.history) ? value.history : [],
    };
  } catch (err) {
    throw new Error('Review queue data is unreadable; refusing to overwrite it: ' + err.message);
  }
}

function writeStore(store) {
  ensureStore();
  const temp = queueFile + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(temp, queueFile);
}

function enqueueReview(input) {
  if (!input || !input.groupJid || !input.senderJid || !input.messageKey) {
    throw new TypeError('Review item requires groupJid, senderJid and messageKey');
  }
  const store = readStore();
  const now = Date.now();
  const duplicate = store.items.find((item) =>
    item.groupJid === input.groupJid &&
    item.senderJid === input.senderJid &&
    item.reason === input.reason &&
    now - item.createdAt < 30000
  );
  if (duplicate) return duplicate;

  const item = {
    id: store.nextId++,
    groupJid: input.groupJid,
    senderJid: input.senderJid,
    messageKey: input.messageKey,
    reason: String(input.reason || 'possible_violation'),
    matchedTerm: String(input.matchedTerm || '').slice(0, 100),
    text: String(input.text || '').slice(0, 500),
    createdAt: now,
  };
  store.items.push(item);
  // Keep a bounded queue so a burst cannot grow storage without limit.
  if (store.items.length > 1000) store.items.splice(0, store.items.length - 1000);
  writeStore(store);
  return item;
}

function listPending(groupJid) {
  return readStore().items
    .filter((item) => !groupJid || item.groupJid === groupJid)
    .sort((a, b) => a.createdAt - b.createdAt);
}

function resolveReview(id, groupJid, reviewer, approved) {
  const store = readStore();
  const index = store.items.findIndex((item) => item.id === id && item.groupJid === groupJid);
  if (index < 0) return null;
  const [item] = store.items.splice(index, 1);
  store.history.push({
    id: item.id,
    groupJid: item.groupJid,
    senderJid: item.senderJid,
    reason: item.reason,
    decision: approved ? 'approved' : 'rejected',
    reviewer,
    createdAt: item.createdAt,
    decidedAt: Date.now(),
  });
  if (store.history.length > 2000) store.history.splice(0, store.history.length - 2000);
  writeStore(store);
  return item;
}

module.exports = { enqueueReview, listPending, resolveReview };
