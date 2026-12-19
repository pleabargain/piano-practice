import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApiError, notFound } from './errors.js';

// A tiny JSON-file collection: loaded into memory, written atomically on every change.
export class Collection {
  constructor(dir, name, resource = name.replace(/s$/, '')) {
    this.name = name;
    this.resource = resource;
    this.file = path.join(dir, `${name}.json`);
    fs.mkdirSync(dir, { recursive: true });
    this.existed = fs.existsSync(this.file);
    this.items = new Map();
    if (this.existed) {
      try {
        const arr = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (!Array.isArray(arr)) throw new Error('top level must be an array');
        for (const it of arr) this.items.set(it.id, it);
      } catch (e) {
        throw new Error(`Cannot read ${this.file}: ${e.message}. Fix the file or delete it to start fresh.`);
      }
    }
  }

  save() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify([...this.items.values()], null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      throw new ApiError(500, 'storage_failed', `Could not save ${this.name} to ${this.file} (${e.code || e.message}).`, {
        hint: 'Check that the data folder is writable and the disk is not full.',
        details: [{ field: 'file', problem: `${this.file}: ${e.code || ''} ${e.message}` }],
      });
    }
  }

  list({ limit = 50, offset = 0, filter } = {}) {
    let all = [...this.items.values()].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (filter) all = all.filter(filter);
    return { items: all.slice(offset, offset + limit), total: all.length, limit, offset };
  }

  find(id) { return this.items.get(id); }

  get(id) {
    const it = this.items.get(id);
    if (!it) throw notFound(this.resource, id);
    return it;
  }

  create(data, id = `${this.resource[0]}_${crypto.randomUUID().slice(0, 8)}`) {
    const now = new Date().toISOString();
    const it = { id, ...data, createdAt: now, updatedAt: now };
    this.items.set(id, it);
    this.save();
    return it;
  }

  replace(id, data) {
    const old = this.get(id);
    const it = { id, ...data, createdAt: old.createdAt, updatedAt: new Date().toISOString() };
    this.items.set(id, it);
    this.save();
    return it;
  }

  delete(id) {
    this.get(id);
    this.items.delete(id);
    this.save();
  }
}
