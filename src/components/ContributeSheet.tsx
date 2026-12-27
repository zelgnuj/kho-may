import { useEffect, useState } from 'react';
import { useSettings } from '../db';
import type { CatalogModel, Contribution } from '../lib/catalogTypes';
import { mainLens } from '../lib/catalog';
import { newModelId, submitContribution } from '../lib/contrib';
import { speed, specRows } from '../lib/specs';
import { todayISO } from '../lib/format';
import { toast } from '../lib/toast';
import { Segmented, Sheet } from './ui';
import { tx } from '../lib/i18n';
import { commonsFileFrom } from '../lib/commons';
import { listSampleImages, lookupSpecs, type ImageCandidate, type SpecLookup } from '../lib/specLookup';

/** Loại máy trong form = loại film/số + camera_type (+ half-frame) của thư viện */
const KINDS: { value: string; media: 'film' | 'digital'; type: string; half?: boolean; label: () => string }[] = [
  { value: 'compact', media: 'film', type: 'compact', label: () => 'Compact / PNS' },
  { value: 'rangefinder', media: 'film', type: 'rangefinder', label: () => 'Rangefinder' },
  { value: 'slr', media: 'film', type: 'slr', label: () => 'SLR' },
  { value: 'half', media: 'film', type: 'compact', half: true, label: () => 'Half-frame' },
  { value: 'tlr', media: 'film', type: 'tlr', label: () => 'TLR' },
  { value: 'instant', media: 'film', type: 'instant', label: () => 'Instant' },
  { value: 'dig-compact', media: 'digital', type: 'compact', label: () => tx("Compact số") },
  { value: 'dig-mirrorless', media: 'digital', type: 'mirrorless', label: () => 'Mirrorless' },
  { value: 'dig-slr', media: 'digital', type: 'slr', label: () => 'DSLR' },
  { value: 'dig-rangefinder', media: 'digital', type: 'rangefinder', label: () => tx("Rangefinder số") }
];
const HALF_TYPES = ['compact', 'rangefinder', 'slr'];
const isHalf = (m: CatalogModel | null) => !!m?.film?.frame_sizes_mm?.some((x) => x.mode === 'half_frame' || (x.width_mm === 18 && x.height_mm === 24) || (x.width_mm === 24 && x.height_mm === 18));
function kindOf(m: CatalogModel | null): string {
  if (!m) return 'compact';
  if (m.media === 'digital') return KINDS.find((k) => k.media === 'digital' && k.type === m.camera_type)?.value ?? 'dig-compact';
  if (m.camera_type === 'mirrorless') return 'dig-mirrorless';
  if (isHalf(m)) return 'half';
  return KINDS.find((k) => k.media === 'film' && !k.half && k.type === m.camera_type)?.value ?? 'compact';
}

const num = (s: string): number | undefined => {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : undefined;
};
/** "1/500" → 0.002 · "2" hoặc "2s" → 2 */
const parseSpeed = (s: string): number | undefined => {
  const t = s.trim().replace(/\s*(s|giây|sec)$/i, '');
  const m = t.match(/^1\s*\/\s*(\d+(?:[.,]\d+)?)$/);
  if (m) return 1 / parseFloat(m[1].replace(',', '.'));
  return num(t);
};
const str = (v: number | undefined | null) => (v == null ? '' : String(v));

/**
 * Bảng đóng góp: sửa thông số một mẫu có sẵn, hoặc thêm mẫu mới vào thư viện.
 * Chỉ những ô bạn thay đổi mới được ghi vào đóng góp.
 */
export function ContributeSheet({ model: current, brand, modelName, onClose, autoLookup }: { model: CatalogModel | null; brand: string; modelName: string; onClose: () => void; autoLookup?: boolean }) {
  const settings = useSettings();
  // Tra AI xong thì thư viện có thêm mẫu này ngay: giữ bản lúc mở bảng để các ô đang sửa không bị tính lại
  const [model] = useState(current);
  const isAdd = !model;
  const l = model ? mainLens(model) : null;
  const rowMap = Object.fromEntries(model ? specRows(model) : []);
  // Sửa mẫu đã có: dùng lại nguồn của lần đóng góp gần nhất, khỏi phải nhập lại
  const prevSource = model
    ? ([...(model.contributions ?? [])].reverse().find((x) => x.source?.name || x.source?.url)?.source ?? model.sources?.[model.sources.length - 1] ?? null)
    : null;

  const init = {
    brand: model?.brand ?? brand,
    model: model?.model ?? modelName,
    year: str(model?.release?.year),
    month: str(model?.release?.month),
    kind: kindOf(model),
    format: model?.film?.format ?? '135',
    lensKind: model?.lens?.kind === 'interchangeable' ? 'interchangeable' : 'built_in',
    mount: model?.lens?.mount ?? '',
    fMin: str(l?.focal_length_min_mm), fMax: str(l?.focal_length_max_mm !== l?.focal_length_min_mm ? l?.focal_length_max_mm : undefined),
    aWide: str(l?.max_aperture_wide_f), aTele: str(l?.max_aperture_tele_f !== l?.max_aperture_wide_f ? l?.max_aperture_tele_f : undefined),
    elements: str(l?.elements), groups: str(l?.groups),
    slow: model?.shutter?.slowest_s ? speed(model.shutter.slowest_s).replace(tx(" giây"), '') : '',
    fast: model?.shutter?.fastest_s ? speed(model.shutter.fastest_s).replace(tx(" giây"), '') : '',
    isoMin: str(model?.film?.iso_min ?? model?.digital?.iso_min), isoMax: str(model?.film?.iso_max ?? model?.digital?.iso_max),
    focus: model?.text_vi?.focus ?? rowMap['Lấy nét'] ?? '',
    exposure: model?.text_vi?.exposure ?? rowMap['Phơi sáng'] ?? '',
    battery: model?.text_vi?.battery ?? rowMap['Pin'] ?? '',
    w: str(model?.body?.measurements?.[0]?.width_mm), h: str(model?.body?.measurements?.[0]?.height_mm), d: str(model?.body?.measurements?.[0]?.depth_mm),
    weight: str(model?.body?.weights?.[0]?.g),
    note: model?.text_vi?.note ?? '',
    image: model?.commons_file ?? '',
    srcName: prevSource?.name ?? '', srcUrl: prevSource?.url ?? '', why: ''
  };
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  // Tra web (Gemini): những ô AI điền được tô viền để người dùng biết cần xem lại
  const [ai, setAi] = useState<{ state: 'idle' | 'busy' | 'done' | 'none' | 'error'; msg?: string; r?: SpecLookup; filled: Set<string> }>({ state: 'idle', filled: new Set() });
  const [aliases, setAliases] = useState<string[]>([]);
  const [pics, setPics] = useState<{ state: 'idle' | 'busy' | 'done' | 'error'; items: ImageCandidate[] }>({ state: 'idle', items: [] });
  // Ảnh chọn từ Openverse (không phải file Commons) → lưu thành sample_image kèm ghi công
  const [extPic, setExtPic] = useState<ImageCandidate | null>(null);
  const kind = KINDS.find((k) => k.value === f.kind) ?? KINDS[0];

  const runLookup = async (force = false) => {
    const b = f.brand.trim(), m = f.model.trim();
    if (!b || !m) { toast(tx("Cần có hãng và tên mẫu")); return; }
    setAi({ state: 'busy', filled: new Set() });
    try {
      const r = await lookupSpecs(b, m, force);
      if (!r.found || (r.match === 'typo' && !r.kept)) { setAi({ state: 'none', r, filled: new Set() }); return; }
      const v = (x: number | null | undefined) => (x == null ? '' : String(x));
      const got: Partial<Record<keyof typeof init, string>> = {
        year: v(r.year), month: v(r.month), kind: r.kind ?? '', format: r.film_format ?? '',
        lensKind: r.lens_kind ?? '', mount: r.mount ?? '',
        fMin: v(r.focal_min_mm), fMax: r.focal_max_mm && r.focal_max_mm !== r.focal_min_mm ? v(r.focal_max_mm) : '',
        aWide: v(r.aperture_wide), aTele: r.aperture_tele && r.aperture_tele !== r.aperture_wide ? v(r.aperture_tele) : '',
        elements: v(r.elements), groups: v(r.groups),
        slow: r.shutter_slowest ?? '', fast: r.shutter_fastest ?? '', isoMin: v(r.iso_min), isoMax: v(r.iso_max),
        focus: r.focus_vi ?? '', exposure: r.exposure_vi ?? '', battery: r.battery_vi ?? '',
        w: v(r.width_mm), h: v(r.height_mm), d: v(r.depth_mm), weight: v(r.weight_g), note: r.note_vi ?? ''
      };
      const filled = new Set<string>();
      setF((p) => {
        const next = { ...p };
        (Object.keys(got) as (keyof typeof init)[]).forEach((k) => {
          const val = got[k];
          // Mẫu mới: điền mọi ô tra được. Mẫu đã có: chỉ điền ô còn trống, không đè số liệu có nguồn
          if (val && (isAdd || !String(p[k]).trim())) { next[k] = val; filled.add(k); }
        });
        const src = (r.sources ?? []).find((x) => !/vertexaisearch|google\.com\/url/.test(x.url)) ?? r.sources?.[0];
        if (!p.srcUrl.trim() && !p.srcName.trim()) {
          // Có trang nguồn thật thì ghi trang đó; không có thì là kiến thức chung (thông số máy công khai, không của riêng ai)
          if (r.grounded !== false && src) { next.srcName = src.name; next.srcUrl = src.url; filled.add('srcUrl'); }
          else next.srcName = tx("Kiến thức chung");
          filled.add('srcName');
        }
        return next;
      });
      setAliases(r.aliases ?? []);
      setAi({ state: 'done', r, filled });
    } catch (e) {
      setAi({ state: 'error', msg: e instanceof Error ? e.message : String(e), filled: new Set() });
    }
  };
  const loadPics = async () => {
    setPics({ state: 'busy', items: [] });
    try { setPics({ state: 'done', items: await listSampleImages(f.brand.trim(), f.model.trim(), model?.wikidata, [...(model?.aliases ?? []), ...aliases]) }); }
    catch { setPics({ state: 'error', items: [] }); }
  };
  useEffect(() => { if (autoLookup) runLookup(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof init) => (e: { target: { value: string } }) => { if (k === 'image') setExtPic(null); setF((p) => ({ ...p, [k]: e.target.value })); };
  const changed = (...keys: (keyof typeof init)[]) => keys.some((k) => f[k] !== init[k]);

  const buildSet = (): Partial<CatalogModel> => {
    const s: Partial<CatalogModel> = {};
    if (isAdd) { s.brand = f.brand.trim(); s.model = f.model.trim(); }
    if (isAdd || changed('year', 'month')) s.release = { year: num(f.year), month: num(f.month) };
    if (isAdd || changed('kind')) {
      // Half-frame: giữ kiểu thân máy cũ nếu hợp (Pen F là SLR), không thì coi là compact
      s.camera_type = kind.half && model?.camera_type && HALF_TYPES.includes(model.camera_type) && model.media !== 'digital' ? model.camera_type : kind.type;
      s.media = kind.media;
    }
    if (isAdd || changed('kind', 'format', 'isoMin', 'isoMax')) {
      if (kind.media === 'film') {
        const frames = (model?.film?.frame_sizes_mm ?? []).filter((x) => x.mode !== 'half_frame');
        s.film = {
          ...(model?.film ?? {}), format: f.format || undefined, iso_min: num(f.isoMin), iso_max: num(f.isoMax),
          frame_sizes_mm: kind.half ? [{ mode: 'half_frame', width_mm: 18, height_mm: 24 }] : isHalf(model) ? undefined : frames.length ? frames : undefined
        };
      } else s.digital = { ...(model?.digital ?? {}), iso_min: num(f.isoMin), iso_max: num(f.isoMax) };
    }
    if (isAdd || changed('lensKind', 'mount', 'fMin', 'fMax', 'aWide', 'aTele', 'elements', 'groups')) {
      const fMin = num(f.fMin), aWide = num(f.aWide);
      s.lens = {
        kind: f.lensKind,
        mount: f.lensKind === 'interchangeable' ? f.mount || undefined : undefined,
        configurations: f.lensKind === 'built_in' && fMin ? [{
          role: 'taking_lens', focal_length_min_mm: fMin, focal_length_max_mm: num(f.fMax) ?? fMin,
          max_aperture_wide_f: aWide, max_aperture_tele_f: num(f.aTele) ?? aWide, elements: num(f.elements), groups: num(f.groups)
        }] : undefined
      };
    }
    if (isAdd || changed('slow', 'fast')) s.shutter = { ...(model?.shutter ?? {}), slowest_s: parseSpeed(f.slow), fastest_s: parseSpeed(f.fast) };
    if (isAdd || changed('w', 'h', 'd', 'weight')) {
      s.body = {
        measurements: num(f.w) ? [{ width_mm: num(f.w), height_mm: num(f.h), depth_mm: num(f.d) }] : undefined,
        weights: num(f.weight) ? [{ g: num(f.weight) }] : undefined
      };
    }
    const tv: Record<string, string> = {};
    if (changed('focus') && f.focus.trim()) tv.focus = f.focus.trim();
    if (changed('exposure') && f.exposure.trim()) tv.exposure = f.exposure.trim();
    if (changed('battery') && f.battery.trim()) tv.battery = f.battery.trim();
    if (changed('note') && f.note.trim()) tv.note = f.note.trim();
    if (Object.keys(tv).length) s.text_vi = tv;
    if (extPic) {
      s.sample_image = { url: extPic.url, page: extPic.page, artist: extPic.artist, license: extPic.license, licenseUrl: extPic.licenseUrl || undefined, provider: extPic.provider };
      if (model?.commons_file) (s as Record<string, unknown>).commons_file = null; // ảnh mới thay ảnh Commons cũ
    } else if (changed('image') && f.image.trim()) {
      const file = commonsFileFrom(f.image);
      if (file) { s.commons_file = file; if (model?.sample_image) (s as Record<string, unknown>).sample_image = null; }
    }
    const newAliases = aliases.filter((a) => a && !(model?.aliases ?? []).includes(a));
    if (newAliases.length) s.aliases = [...(model?.aliases ?? []), ...newAliases].slice(0, 10);
    return JSON.parse(JSON.stringify(s));
  };

  const save = async () => {
    if (changed('image') && f.image.trim() && !commonsFileFrom(f.image)) {
      toast(tx("Ảnh mẫu chỉ nhận ảnh trên Wikimedia Commons (để đúng bản quyền). Ảnh máy của bạn thì thêm bằng nút ảnh ở trang máy."));
      return;
    }
    const s = buildSet();
    if (!Object.keys(s).length) { toast(tx("Bạn chưa thay đổi gì")); return; }
    if (isAdd && (!f.brand.trim() || !f.model.trim())) { toast(tx("Cần có hãng và tên mẫu")); return; }
    // Không ghi nguồn cụ thể → coi là kiến thức chung (thông số máy công khai, không của riêng ai)
    const srcName = f.srcName.trim() || (f.srcUrl.trim() ? '' : tx("Kiến thức chung"));
    const c: Contribution = {
      id: model?.id ?? newModelId(f.brand, f.model),
      action: isAdd ? 'add' : 'edit',
      at: todayISO(),
      by: settings.contribName || settings.ownerName || undefined,
      set: s,
      source: { name: srcName || undefined, url: f.srcUrl.trim() || undefined },
      note: f.why.trim() || undefined
    };
    setBusy(true);
    const r = await submitContribution(c);
    setBusy(false);
    if (r.state === 'synced') { toast(tx("Đã gửi đóng góp — thư viện sẽ cập nhật sau ~1 phút")); onClose(); return; }
    if (!r.error) { toast(tx("Đã lưu trên máy này")); onClose(); return; }
    // Chưa gửi được: giữ bảng mở và hiện rõ lý do (toast biến mất quá nhanh để đọc)
    setSaveErr(r.error);
  };

  const input = (label: string, k: keyof typeof init, ph = '', mono = false, mode: 'text' | 'decimal' = 'text') => (
    <label className="field">{label}<input className={'input' + (mono ? ' mono' : '') + (ai.filled.has(k) ? ' ai-filled' : '')} inputMode={mode} value={f[k]} onChange={set(k)} placeholder={ph} /></label>
  );

  return (
    <Sheet open onClose={onClose} title={isAdd ? tx("Thêm mẫu vào thư viện") : tx("Sửa thông số · {0} {1}", init.brand, init.model)}>
      <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>{tx("Chỉ những ô bạn sửa mới được ghi lại. Nhớ ghi nguồn để người khác kiểm tra được.")}</p>
      {isAdd && <div className="form-grid">{input(tx("Hãng"), 'brand', 'Olympus')}{input(tx("Tên mẫu"), 'model', 'Trip 35')}</div>}
      <div className="ai-panel" aria-live="polite">
        {ai.state === 'busy' ? (
          <span className="ai-status"><span className="spinner" aria-hidden="true" />{tx("Đang tìm thông số… (khoảng 10–30 giây)")}</span>
        ) : (
          <button type="button" className="btn secondary" onClick={() => runLookup(ai.state === 'done')}>
            {ai.state === 'done' ? tx("Tìm lại") : tx("✦ Tìm thông số bằng AI")}
          </button>
        )}
        {ai.state === 'done' && ai.r && (
          <>
            <span className="ai-status">
              {ai.filled.size ? tx("Đã điền sẵn {0} ô (viền cam)", [...ai.filled].filter((k) => !k.startsWith('src')).length) : tx("Không có ô trống nào cần điền")}
              {' · '}{ai.r.confidence === 'high' ? tx("độ tin cậy cao") : ai.r.confidence === 'medium' ? tx("độ tin cậy vừa") : tx("độ tin cậy thấp")}
            </span>
            {ai.r.grounded === false
              ? <span className="warn" style={{ fontSize: 12, lineHeight: 1.45 }}>{tx("Không có trang nào để đối chiếu, số liệu là theo trí nhớ của AI. Xem lại các ô viền cam trước khi lưu.")}</span>
              : <span className="muted" style={{ fontSize: 12, lineHeight: 1.45 }}>{tx("AI có thể sai. Đối chiếu với nguồn trước khi lưu.")}</span>}
            {!!ai.r.sources?.length && (
              <span className="ai-sources">{ai.r.sources.map((x, i) => <a key={x.url + i} href={x.url} target="_blank" rel="noreferrer">{x.name}</a>)}</span>
            )}
          </>
        )}
        {ai.state === 'none' && ai.r?.match === 'typo' && <span className="ai-status">{tx("Tên này có vẻ gõ sai, đúng ra là {0}. Sửa lại tên rồi tìm lần nữa.", `${ai.r.brand} ${ai.r.model}`)}</span>}
        {ai.state === 'none' && ai.r?.match !== 'typo' && <span className="ai-status">{tx("Không tìm thấy thông số đáng tin cho mẫu này. Thử viết đúng tên hơn, hoặc tự nhập kèm nguồn.")}</span>}
        {ai.state === 'error' && <span className="ai-status down">{ai.msg}</span>}
      </div>
      <div className="form-grid">{input(tx("Năm ra mắt"), 'year', '1994', true, 'decimal')}{input(tx("Tháng"), 'month', '9', true, 'decimal')}</div>
      <label className="field">{tx("Loại máy")}<select className="input" value={f.kind} onChange={set('kind')}>
        <optgroup label={tx("Máy film")}>{KINDS.filter((k) => k.media === 'film').map((k) => <option key={k.value} value={k.value}>{k.label()}</option>)}</optgroup>
        <optgroup label={tx("Máy số")}>{KINDS.filter((k) => k.media === 'digital').map((k) => <option key={k.value} value={k.value}>{k.label()}</option>)}</optgroup>
      </select>
      </label>
      {kind.media === 'film' && input(tx("Khổ film"), 'format', '135, 120, 110…', true)}

      <h3 className="h-mono" style={{ marginTop: 6 }}>{tx("ỐNG KÍNH")}</h3>
      <Segmented label={tx("Kiểu ống kính")} value={f.lensKind} onChange={(v) => setF((p) => ({ ...p, lensKind: v }))} options={[{ value: 'built_in', label: tx("Ống kính liền") }, { value: 'interchangeable', label: tx("Thay ống kính") }]} />
      {f.lensKind === 'built_in' ? (
        <>
          <div className="form-grid">{input(tx("Tiêu cự (mm)"), 'fMin', '35', true, 'decimal')}{input(tx("Zoom tới (mm)"), 'fMax', tx("bỏ trống nếu không zoom"), true, 'decimal')}</div>
          <div className="form-grid">{input(tx("Khẩu độ lớn nhất f/"), 'aWide', '2.8', true, 'decimal')}{input(tx("Ở tele f/"), 'aTele', tx("nếu zoom"), true, 'decimal')}</div>
          <div className="form-grid">{input(tx("Số thấu kính"), 'elements', '4', true, 'decimal')}{input(tx("Số nhóm"), 'groups', '4', true, 'decimal')}</div>
        </>
      ) : input(tx("Ngàm"), 'mount', 'Olympus OM, Nikon F…')}

      <h3 className="h-mono" style={{ marginTop: 6 }}>{tx("THÔNG SỐ")}</h3>
      {input(tx("Lấy nét"), 'focus', tx("vd: Autofocus, gần nhất 0,35 m"))}
      {input(tx("Phơi sáng"), 'exposure', tx("vd: Program, đo sáng CdS"))}
      <div className="form-grid">{input(tx("Màn trập chậm nhất"), 'slow', tx("2 hoặc 1/8"), true)}{input(tx("Nhanh nhất"), 'fast', '1/500', true)}</div>
      <div className="form-grid">{input(tx("ISO thấp nhất"), 'isoMin', '50', true, 'decimal')}{input(tx("ISO cao nhất"), 'isoMax', '3200', true, 'decimal')}</div>
      {input(tx("Pin"), 'battery', tx("vd: 1 × CR2"))}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>{input(tx("Rộng (mm)"), 'w', '117', true, 'decimal')}{input(tx("Cao (mm)"), 'h', '61', true, 'decimal')}{input(tx("Dày"), 'd', '25', true, 'decimal')}</div>
      {input(tx("Khối lượng (g)"), 'weight', '145', true, 'decimal')}
      <label className="field">{tx("Ghi chú")}<textarea className="input" rows={2} value={f.note} onChange={set('note')} placeholder={tx("Điểm đặc biệt, tên gọi khác…")} /></label>
      <div className="field">
        <span>{tx("Ảnh mẫu")}</span>
        <div className="pic-head">
          <button type="button" className="btn secondary small" disabled={pics.state === 'busy'} onClick={loadPics}>
            {pics.state === 'busy' ? tx("Đang tìm ảnh…") : pics.state === 'done' ? tx("Tìm lại") : tx("Tìm ảnh mẫu (Commons, Flickr…)")}
          </button>
          {extPic ? <span className="mono muted pic-file">{extPic.provider} · {extPic.artist}</span> : f.image && <span className="mono muted pic-file">{commonsFileFrom(f.image) ?? f.image}</span>}
        </div>
        {pics.state === 'done' && (pics.items.length ? (
          <div className="pic-grid" role="listbox" aria-label={tx("Ảnh mẫu tìm được")}>
            {pics.items.map((p) => {
              const on = p.source === 'openverse' ? extPic?.url === p.url : !extPic && commonsFileFrom(f.image) === p.file;
              const label = p.file || `${p.provider}: ${p.artist}`;
              const pick = () => {
                if (p.source === 'openverse') { setExtPic(on ? null : p); setF((x) => ({ ...x, image: init.image })); }
                else { setExtPic(null); setF((x) => ({ ...x, image: on ? init.image : p.file })); }
              };
              return (
                <button key={p.file || p.url} type="button" role="option" aria-selected={on} aria-label={label} className={'pic' + (on ? ' on' : '')} title={label} onClick={pick}>
                  <img src={p.thumb} alt="" loading="lazy" />
                  <span>{p.artist}{p.license ? ` · ${p.license}` : ''}</span>
                  <span className="pic-src">{p.provider}</span>
                </button>
              );
            })}
          </div>
        ) : <span className="muted" style={{ fontSize: 12 }}>{tx("Chưa tìm thấy ảnh giấy phép tự do nào mang đúng tên mẫu này (đã tìm Wikimedia Commons và Openverse/Flickr). Có thể dán tên file hoặc link ảnh Commons ở dưới.")}</span>)}
        {pics.state === 'error' && <span className="down" style={{ fontSize: 12 }}>{tx("Không tải được danh sách ảnh")}</span>}
      </div>
      {input(tx("Hoặc dán tên file / link ảnh trên Wikimedia Commons"), 'image', 'File:Ricoh R1.jpg')}

      <h3 className="h-mono" style={{ marginTop: 6 }}>{tx("NGUỒN")}</h3>
      <div className="form-grid">{input(tx("Tên nguồn"), 'srcName', tx("Sách hướng dẫn, trang hãng…"))}{input('Link', 'srcUrl', 'https://…')}</div>
      {prevSource && f.srcName === init.srcName && f.srcUrl === init.srcUrl && (
        <span className="muted" style={{ fontSize: 12, lineHeight: 1.45 }}>{tx("Đang dùng lại nguồn lần trước. Lấy từ chỗ khác thì sửa ở trên.")}</span>
      )}
      {input(tx("Bạn sửa gì? (không bắt buộc)"), 'why', tx("vd: sửa pin theo sách hướng dẫn"))}
      {saveErr != null ? (
        <div className="save-err" role="alert">
          <b>{tx("Đã lưu trên máy này, nhưng chưa gửi lên thư viện chung.")}</b>
          <span>{saveErr}</span>
          <span className="muted">{tx("App sẽ tự gửi lại lần sau khi mở. Thông số vẫn hiện ngay trên máy này.")}</span>
          <button type="button" className="btn secondary small" onClick={onClose}>{tx("Đóng")}</button>
        </div>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? tx("Đang gửi…") : tx("Lưu đóng góp")}</button>
      )}
    </Sheet>
  );
}
