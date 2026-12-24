// Gộp hai bản sửa của cùng một bản ghi khi đồng bộ. Chạy: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedFields, mergeRecord, sameRecord } from '../../src/lib/merge.ts';

const base = {
  id: 'c1', createdAt: 1, updatedAt: 100, brand: 'Olympus', model: 'XA', notes: '', serial: '', tags: ['a', 'b'], lenses: [{ name: '35/2.8' }],
  purchasePrice: 1000000, purchaseCurrency: 'VND', marketValue: 5, marketUpdatedAt: 50, loan: null, loanHistory: []
};
const edit = (at, patch) => ({ ...base, ...patch, updatedAt: at });

test('gộp: mỗi bên sửa một ô → giữ cả hai, bất kể bên nào sửa sau', () => {
  for (const [la, ra] of [[200, 300], [300, 200]]) {
    const m = mergeRecord('camera', base, edit(la, { notes: 'máy A' }), edit(ra, { serial: '123' }));
    assert.equal(m.notes, 'máy A');
    assert.equal(m.serial, '123');
  }
});

test('gộp: cùng sửa một ô → bên sửa sau thắng', () => {
  assert.equal(mergeRecord('camera', base, edit(300, { notes: 'sau' }), edit(200, { notes: 'trước' })).notes, 'sau');
  assert.equal(mergeRecord('camera', base, edit(200, { notes: 'trước' }), edit(300, { notes: 'sau' })).notes, 'sau');
});

test('gộp: xoá trống một ô cũng là sửa', () => {
  const b = { ...base, notes: 'cũ', year: 1979 };
  const m = mergeRecord('camera', b, { ...b, notes: '', year: undefined, updatedAt: 200 }, { ...b, serial: '1', updatedAt: 300 });
  assert.equal(m.notes, '');
  assert.equal(m.year ?? null, null);
  assert.equal(m.serial, '1');
});

test('gộp: giá mua và loại tiền luôn đi cùng nhau', () => {
  const m = mergeRecord('camera', base, edit(200, { purchasePrice: 120, purchaseCurrency: 'USD' }), edit(300, { purchasePrice: 2000000 }));
  assert.deepEqual([m.purchasePrice, m.purchaseCurrency], [2000000, 'VND']);
});

test('gộp: danh sách giữ phần thêm của cả hai, bỏ phần đã xoá', () => {
  const m = mergeRecord('camera', base, edit(200, { tags: ['b', 'x'] }), edit(300, { tags: ['a', 'b', 'y'] }));
  assert.deepEqual([...m.tags].sort(), ['b', 'x', 'y']);
});

test('gộp: giá tự tra cũ hơn không đè giá nhập tay mới hơn', () => {
  const m = mergeRecord('camera', base, edit(200, { marketValue: 9, marketUpdatedAt: 200, marketSource: 'manual' }),
    edit(300, { marketValue: 7, marketUpdatedAt: 150, marketSource: 'auto', notes: 'sửa sau' }));
  assert.deepEqual([m.marketValue, m.marketSource, m.notes], [9, 'manual', 'sửa sau']);
});

test('gộp: một bên nhận lại máy, bên kia sửa lần mượn đó → đã nhận lại', () => {
  const loan = { id: 'l1', to: 'Minh', since: '2026-12-01' };
  const b = { ...base, loan };
  const m = mergeRecord('camera', b, { ...b, loan: { ...loan, due: '2026-12-30' }, updatedAt: 300 },
    { ...b, loan: null, loanHistory: [{ ...loan, returnedAt: '2026-12-20' }], updatedAt: 200 });
  assert.equal(m.loan, null);
  assert.equal(m.loanHistory.length, 1);
});

test('gộp: thứ tự khoá đổi sau khi qua jsonb không bị coi là sửa', () => {
  const film = { stock: 'HP5', loadedAt: '2026-12-01', iso: 400 };
  const b = { ...base, film };
  const jsonb = { iso: 400, stock: 'HP5', loadedAt: '2026-12-01' };
  const m = mergeRecord('camera', b, { ...b, film: { ...film, iso: 800 }, updatedAt: 200 }, { ...b, film: jsonb, notes: 'x', updatedAt: 300 });
  assert.equal(m.film.iso, 800);
  assert.ok(sameRecord({ ...b, updatedAt: 1 }, { ...b, film: jsonb, updatedAt: 2 }));
});

test('gộp: ô mà bản app này chưa biết vẫn được giữ', () => {
  assert.equal(mergeRecord('camera', base, edit(300, { notes: 'x' }), edit(200, { oMoi: 1 })).oMoi, 1);
});

test('changedFields: chỉ lấy ô đã đổi, kéo theo cả nhóm', () => {
  assert.deepEqual(changedFields('camera', base, { ...base, notes: 'mới', purchaseCurrency: 'USD' }),
    { notes: 'mới', purchasePrice: 1000000, purchaseCurrency: 'USD' });
  assert.deepEqual(changedFields('camera', base, { ...base }), {});
});
