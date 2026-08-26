export class LocalMetadataStore {
  constructor() { this.records = new Map(); }
  async insert(record) { this.records.set(record.id, structuredClone(record)); }
  async get(id) { return this.records.get(id) || null; }
  async finalize(id, patch) { Object.assign(this.records.get(id), patch); }
  async expiredOrDeleting(now) { return [...this.records.values()].filter((r) => ["uploading", "active", "deleting"].includes(r.status) && new Date(r.expiresAt) <= now); }
  async markDeleted(id) { Object.assign(this.records.get(id), { status: "deleted", deletionState: "provider_confirmed", deletedAt: new Date().toISOString(), storageDeleteConfirmedAt: new Date().toISOString() }); }
}
