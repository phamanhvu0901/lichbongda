// Kiểm tra phần lấy trận đội tuyển: chạy bằng `node scripts/test-national.js`
const assert = require('assert');
const { toRecord, nationalToFetch, addNational, refreshNational } = require('./update.js');

const DT = { lg: 'DTVN', teamId: 1313026, name: 'Việt Nam', apiName: 'Vietnam' };
const U23 = { lg: 'U23VN', teamId: 9331148, name: 'U23 Việt Nam', apiName: 'Vietnam U23' };
const NOW = Date.parse('2026-12-07T05:30:00Z');
const side = (id, name) => ({ id, name });
const mk = (o) => ({
  id: 1001, date: '2026-11-11T12:00:00.000Z', league: { name: 'Friendlies' },
  homeTeam: side(1313026, 'Vietnam'), awayTeam: side(77, 'Chinese Taipei'),
  state: { description: 'Finished', score: { current: '2 - 0' } }, ...o,
});

// 1. Trận đã xong: có tỷ số, tên đội mình đổi sang tên trên trang, id âm
{
  const r = toRecord(mk(), DT, NOW);
  assert.deepStrictEqual(r, {
    id: -1001, lg: 'DTVN', utc: '2026-11-11T12:00:00.000Z',
    home: ['Việt Nam', 'Việt Nam'], away: ['Chinese Taipei', 'Chinese Taipei'], hs: 2, as: 0,
  });
}
// 2. Đội mình đá sân khách, U23 dùng tên U23
{
  const r = toRecord(mk({ homeTeam: side(5, 'Singapore U23'), awayTeam: side(9331148, 'Vietnam U23'),
    state: { description: 'Finished', score: { current: '0 - 1' } } }), U23, NOW);
  assert.deepStrictEqual([r.home[0], r.away[0], r.hs, r.as, r.lg], ['Singapore U23', 'U23 Việt Nam', 0, 1, 'U23VN']);
}
// 3. Chưa đá: không có tỷ số
{
  const r = toRecord(mk({ date: '2027-01-15T14:00:00.000Z', state: { description: 'Not started' } }), DT, NOW);
  assert.strictEqual(r.hs, null);
  assert.strictEqual(r.as, null);
}
// 4. Hoãn, hủy, thiếu tên đội: bỏ qua
for (const description of ['Postponed', 'Cancelled', 'Abandoned']) {
  assert.strictEqual(toRecord(mk({ state: { description } }), DT, NOW), undefined, description);
}
assert.strictEqual(toRecord(mk({ awayTeam: side(1, '') }), DT, NOW), undefined);
// 4b. Đối thủ chưa xác định (tên giữ chỗ): bỏ qua; tên thật gần giống vẫn nhận
for (const name of ['TBD', 'TBA', 'Winner Group A', 'Loser Match 3', 'Qualifier 2', 'Group B runner-up', 'To be confirmed', 'X']) {
  assert.strictEqual(toRecord(mk({ awayTeam: side(1, name) }), DT, NOW), undefined, name);
}
for (const name of ['Tonga', 'Tbilisi Dinamo', 'Laos']) {
  assert.ok(toRecord(mk({ awayTeam: side(1, name) }), DT, NOW), name);
}
// 5. Trận đội tuyển giữ trong 60 ngày qua; cũ hơn 60 ngày thì bỏ qua
assert.ok(toRecord(mk({ date: '2026-10-20T12:00:00.000Z' }), DT, NOW));
assert.strictEqual(toRecord(mk({ date: '2026-09-01T12:00:00.000Z' }), DT, NOW), undefined);
// 6. Sút luân lưu: vẫn là trận đã xong
{
  const r = toRecord(mk({ state: { description: 'Finished after penalties', score: { current: '2 - 2' } } }), DT, NOW);
  assert.deepStrictEqual([r.hs, r.as], [2, 2]);
}

// 7. Khi nào hỏi Highlightly: theo thời điểm hỏi gần nhất của từng đội (state), không phụ thuộc phút chạy của cron
const at = iso => Date.parse(iso);
const rec = (lg, utc) => [lg + utc, { id: lg + utc, lg, utc, hs: null, as: null }];
const none = new Map();
const NOWC = at('2026-12-07T08:50:00Z'); // cron trễ tới phút :50 vẫn phải chạy đúng
const ago = (min) => new Date(NOWC - min * 60000).toISOString();
// 7a. Lần chạy đầu (chưa có state): hỏi cả hai đội ngay, giờ nào cũng được
assert.deepStrictEqual(nationalToFetch(NOWC, none, {}), ['DTVN', 'U23VN']);
// 7b. Làm mới đầy đủ mỗi 6 giờ (bớt 5 phút cho lượt cron đến sớm)
assert.deepStrictEqual(nationalToFetch(NOWC, none, { DTVN: ago(60), U23VN: ago(60) }), []);
assert.deepStrictEqual(nationalToFetch(NOWC, none, { DTVN: ago(360), U23VN: ago(60) }), ['DTVN']);
assert.deepStrictEqual(nationalToFetch(NOWC, none, { DTVN: ago(356), U23VN: ago(350) }), ['DTVN']);
// 7c. Có trận đã xong >=115 phút (trong 24 giờ) mà chưa có tỷ số: hỏi lại sau 2 giờ, chỉ đội đó
const pending = new Map([rec('DTVN', new Date(NOWC - 4 * 36e5).toISOString())]);
assert.deepStrictEqual(nationalToFetch(NOWC, pending, { DTVN: ago(130), U23VN: ago(130) }), ['DTVN']);
assert.deepStrictEqual(nationalToFetch(NOWC, pending, { DTVN: ago(60), U23VN: ago(60) }), []);
// 7d. Không tính là đang chờ: chưa đá đủ 115 phút, quá 24 giờ, hoặc giải khác
const early = new Map([rec('DTVN', new Date(NOWC - 30 * 60000).toISOString())]);
assert.deepStrictEqual(nationalToFetch(NOWC, early, { DTVN: ago(180), U23VN: ago(180) }), []);
const old = new Map([rec('DTVN', new Date(NOWC - 30 * 36e5).toISOString())]);
assert.deepStrictEqual(nationalToFetch(NOWC, old, { DTVN: ago(180), U23VN: ago(180) }), []);
const other = new Map([rec('EPL', new Date(NOWC - 4 * 36e5).toISOString())]);
assert.deepStrictEqual(nationalToFetch(NOWC, other, { DTVN: ago(180), U23VN: ago(180) }), []);

// 8. addNational với fetch giả (chạy bất đồng bộ, in OK ở cuối)
const respond = (status, data) => async () => ({ ok: status === 200, status, json: async () => ({ data }) });
const withFetch = async (impl, fn) => { const real = global.fetch; global.fetch = impl; try { return await fn(); } finally { global.fetch = real; } };
const fixture = { id: -1, lg: 'DTVN', utc: '2027-02-01T10:00:00.000Z', home: ['Việt Nam', 'Việt Nam'], away: ['Laos', 'Laos'], hs: null, as: null };
const saved = { id: -1002, lg: 'DTVN', utc: '2026-11-17T12:00:00.000Z', home: ['Kyrgyzstan', 'Kyrgyzstan'], away: ['Việt Nam', 'Việt Nam'], hs: 2, as: 1 };
const snapshot = m => JSON.stringify([...m.entries()]);
process.env.HIGHLIGHTLY_API_KEY = 'test';

(async () => {
  const now = Date.now();
  const soon = new Date(now + 20 * 864e5).toISOString();
  // 8a. Lỗi 429 ở yêu cầu thứ hai: ném lỗi, results không đổi
  {
    const all = new Map([[fixture.id, fixture], [saved.id, saved]]);
    const before = snapshot(all);
    let calls = 0;
    await withFetch(async () => (++calls === 1 ? respond(200, [mk({ id: 5, date: soon })])() : respond(429, [])()),
      () => assert.rejects(addNational(all, DT), /429/));
    assert.strictEqual(snapshot(all), before);
  }
  // 8b. Highlightly trả danh sách rỗng: giữ nguyên lịch cũ
  {
    const all = new Map([[fixture.id, fixture], [saved.id, saved]]);
    const before = snapshot(all);
    await withFetch(respond(200, []), () => addNational(all, DT));
    assert.strictEqual(snapshot(all), before);
  }
  // 8c. Có dữ liệu mới: lịch cũ chưa đá bị thay, kết quả đã lưu được giữ, trận mới vào
  {
    const all = new Map([[fixture.id, fixture], [saved.id, saved]]);
    const feed = [mk({ id: 7, date: soon, state: { description: 'Not started' }, awayTeam: side(99, 'Laos') })];
    await withFetch(respond(200, feed), () => addNational(all, DT));
    assert.ok(!all.has(-1), 'lịch cũ chưa đá phải bị thay');
    assert.deepStrictEqual(all.get(-1002), saved, 'kết quả đã lưu phải còn');
    assert.strictEqual(all.get(-7).hs, null);
  }
  // 8d. API trả lại trạng thái cũ (chưa đá) cho trận đã có tỷ số: không xóa tỷ số
  {
    const all = new Map([[saved.id, saved]]);
    const stale = mk({ id: 1002, date: '2026-11-17T12:00:00.000Z', homeTeam: side(8, 'Kyrgyzstan'), awayTeam: side(1313026, 'Vietnam'),
      state: { description: 'Not started' } });
    await withFetch(respond(200, [stale]), () => addNational(all, DT));
    assert.deepStrictEqual(all.get(-1002), saved);
  }
  // 8e. Hai đội cùng ngày: hỏi đội tuyển chỉ đụng tới bản ghi DTVN, U23VN nguyên vẹn
  {
    const u23 = { id: -2, lg: 'U23VN', utc: soon, home: ['U23 Việt Nam', 'U23 Việt Nam'], away: ['Laos U23', 'Laos U23'], hs: null, as: null };
    const all = new Map([[u23.id, u23]]);
    await withFetch(respond(200, [mk({ id: 9, date: soon, state: { description: 'Not started' } })]), () => addNational(all, DT));
    assert.deepStrictEqual(all.get(-2), u23);
    assert.strictEqual(all.get(-9).lg, 'DTVN');
  }
  // 8f. Một phía (nhà hoặc khách) trả rỗng dù phía kia có dữ liệu: nhiều khả năng lỗi, giữ nguyên lịch cũ
  {
    const all = new Map([[fixture.id, fixture], [saved.id, saved]]);
    const before = snapshot(all);
    let calls = 0;
    await withFetch(async () => (++calls === 1 ? respond(200, [mk({ id: 5, date: soon })])() : respond(200, [])()),
      () => addNational(all, DT));
    assert.strictEqual(snapshot(all), before);
  }
  // 8g. refreshNational ghi thời điểm hỏi vào state, kể cả khi lỗi 429 (không hỏi dồn khi hết lượt); không hỏi đội chưa đến hạn
  {
    const all = new Map([[fixture.id, fixture]]);
    const before = snapshot(all);
    const state = {};
    let calls = 0;
    await withFetch(async () => { calls++; return respond(429, [])(); }, () => refreshNational(all, state, NOWC));
    assert.strictEqual(calls, 2, 'lần đầu: đội tuyển hỏi 1 yêu cầu rồi gặp lỗi, U23 cũng 1 yêu cầu');
    assert.deepStrictEqual(Object.keys(state).sort(), ['DTVN', 'U23VN']);
    assert.strictEqual(snapshot(all), before);
    calls = 0;
    await withFetch(async () => { calls++; return respond(429, [])(); }, () => refreshNational(all, state, NOWC + 30 * 60000));
    assert.strictEqual(calls, 0, 'nửa giờ sau chưa đến hạn');
  }
  console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
