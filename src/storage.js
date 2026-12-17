'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');
const MAX_SAVED_BRIEFS = 25;

function createStorage(dataDir = DEFAULT_DATA_DIR) {
  const filePath = path.join(dataDir, 'briefs.json');

  function ensureStore() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, '[]', 'utf8');
    }
  }

  function listBriefs() {
    ensureStore();
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function getBrief(id) {
    return listBriefs().find((b) => b.id === id) || null;
  }

  function saveBrief(brief) {
    ensureStore();
    const existing = listBriefs().filter((b) => b.id !== brief.id);
    const updated = [brief, ...existing].slice(0, MAX_SAVED_BRIEFS);
    fs.writeFileSync(filePath, JSON.stringify(updated, null, 2), 'utf8');
    return brief;
  }

  function deleteBrief(id) {
    ensureStore();
    const existing = listBriefs();
    const filtered = existing.filter((b) => b.id !== id);
    fs.writeFileSync(filePath, JSON.stringify(filtered, null, 2), 'utf8');
    return existing.length !== filtered.length;
  }

  return { listBriefs, getBrief, saveBrief, deleteBrief };
}

module.exports = { createStorage };
