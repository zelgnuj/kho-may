// Logic gộp đóng góp — dùng chung cho script build và cho app (đóng góp chờ đồng bộ trên máy).

/** Gộp sâu: object gộp từng khóa; mảng và giá trị đơn thì thay hẳn; null = xóa trường */
export function deepMerge(target, patch) {
  if (patch === null) return undefined;
  if (Array.isArray(patch) || typeof patch !== 'object') return patch;
  const out = { ...(target && typeof target === 'object' && !Array.isArray(target) ? target : {}) };
  for (const [k, v] of Object.entries(patch)) {
    const merged = deepMerge(out[k], v);
    if (merged === undefined) delete out[k];
    else out[k] = merged;
  }
  return out;
}

export function applyContributions(models, contributions) {
  const byId = new Map(models.map((m) => [m.id, m]));
  for (const c of contributions) {
    const meta = { at: c.at, by: c.by, source: c.source, note: c.note };
    if (c.action === 'add') {
      if (byId.has(c.id)) continue;
      byId.set(c.id, { ...c.set, id: c.id, quality: 'community_reviewed', sources: c.source ? [c.source] : [], contributions: [meta] });
      continue;
    }
    const cur = byId.get(c.id);
    if (!cur) continue;
    const next = deepMerge(cur, c.set ?? {});
    next.quality = 'community_reviewed';
    delete next.ai;
    next.contributions = [...(cur.contributions ?? []), meta];
    if (c.source?.url && !(next.sources ?? []).some((s) => s.url === c.source.url)) {
      next.sources = [...(next.sources ?? []), c.source];
    }
    byId.set(c.id, next);
  }
  return [...byId.values()];
}

const nameKey = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9μ]/g, '');

/**
 * Gộp các mẫu do AI tra (kho chung /api/library). Luôn xếp dưới số liệu có người kiểm tra:
 * mẫu thư viện đã có thông số thì bỏ qua, chỉ thêm mẫu chưa có hoặc điền cho mẫu mới có tên.
 */
export function applyAi(models, entries) {
  const byId = new Map(models.map((m) => [m.id, m]));
  const names = new Set(models.map((m) => nameKey(m.brand + m.model)));
  for (const e of entries) {
    const extra = { ai: true, quality: e.thin ? 'metadata_only' : 'ai', ...(e.source ? { sources: [e.source] } : {}) };
    const cur = byId.get(e.id);
    if (e.action === 'add') {
      const key = nameKey(e.set.brand + e.set.model);
      if (cur || names.has(key)) continue;
      names.add(key);
      byId.set(e.id, { ...e.set, id: e.id, ...extra });
    } else if (cur && cur.quality === 'metadata_only') byId.set(e.id, { ...deepMerge(cur, e.set), id: e.id, ...extra });
  }
  return [...byId.values()];
}
