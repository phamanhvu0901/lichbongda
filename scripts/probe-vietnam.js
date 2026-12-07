// Kiểm tra một lần: Highlightly có dữ liệu đội tuyển Việt Nam và U23 Việt Nam không. Chỉ ghi log, không sửa file nào.
// Tối đa 8 yêu cầu (hạn mức 100 lượt/ngày dùng chung với bước cập nhật tỷ số AFC)
const key = process.env.HIGHLIGHTLY_API_KEY;
if (!key) { console.error('Thiếu secret HIGHLIGHTLY_API_KEY'); process.exit(1); }
const BASE = 'https://soccer.highlightly.net';
let used = 0;

async function get(path, params) {
  if (++used > 8) { console.log('Đã đủ 8 yêu cầu, dừng'); return null; }
  const url = `${BASE}${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { headers: { 'x-rapidapi-key': key } });
  const text = await res.text();
  console.log(`\n== GET ${path} ${JSON.stringify(params)} -> ${res.status}`);
  if (!res.ok) { console.log(text.slice(0, 400)); return null; }
  try { return JSON.parse(text); } catch { console.log(text.slice(0, 400)); return null; }
}

const rows = r => (r && (r.data || r.teams || r.matches)) || [];
const describeTeam = t => `id=${t.id} name="${t.name}" country=${t.country?.name ?? t.country ?? '?'}`;
const describeMatch = m => `${m.date || m.startTime || '?'} | ${m.homeTeam?.name} - ${m.awayTeam?.name} | giải: ${m.league?.name ?? m.leagueName ?? '?'} | ${m.state?.description ?? '?'} ${m.state?.score?.current ?? ''}`;

(async () => {
  const teams = [];
  for (const name of ['Vietnam', 'Vietnam U23']) {
    const list = rows(await get('/teams', { name }));
    console.log(`Tìm "${name}": ${list.length} đội`);
    list.slice(0, 6).forEach(t => console.log('  ' + describeTeam(t)));
    const exact = list.find(t => t.name === name);
    if (exact) teams.push(exact);
  }
  if (!teams.length) console.log('\nKHÔNG tìm thấy đội nào trùng tên chính xác.');
  // Lần 1 thử teamId nhưng /matches báo "property teamId should not exist"; thử lọc theo đội nhà / đội khách
  for (const t of teams) {
    for (const param of ['homeTeamId', 'awayTeamId']) {
      const list = rows(await get('/matches', { [param]: t.id }));
      console.log(`Trận của ${t.name} (${param}): ${list.length}`);
      list.slice(0, 8).forEach(m => console.log('  ' + describeMatch(m)));
      if (list[0]) console.log('  Mẫu trường:', Object.keys(list[0]).join(', '));
    }
  }
  console.log(`\nĐã dùng ${used} yêu cầu.`);
})().catch(e => { console.error(e.message); process.exit(1); });
