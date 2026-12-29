// Lấy tỷ số từ football-data.org (châu Âu) và Highlightly (các giải AFC) rồi gộp vào results.json
const fs = require('fs');
const LG = { PL: 'EPL', PD: 'LL', SA: 'SA', BL1: 'BL', FL1: 'L1', CL: 'UCL' };
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// ---- Các giải AFC (Highlightly). lg = mã giải trên trang, league = tên giải bên Highlightly
// Đổi tên ở đây nếu Highlightly đặt tên giải khác
const AFC = [
  { lg: 'ACLE', league: 'AFC Champions League' }, // AFC Champions League Elite
  { lg: 'ACL2', league: 'AFC Cup' },              // AFC Champions League Two (Highlightly vẫn gọi là AFC Cup)
];
// Tên Highlightly có thể dùng khác với tên trên trang. Thêm vào đây khi log báo "Chưa khớp"
const AFC_ALIAS = {
  'Al Quwa Al Jawiya': ['Air Force', 'Al Quwa Al Jawiya SC'],
  'Neftchi': ['Neftchi Fargona', 'Neftchi Fergana'],
  'Jeonbuk Hyundai Motors': ['Jeonbuk Motors', 'Jeonbuk'],
  'Daejeon Hana Citizen': ['Daejeon Citizen', 'Daejeon'],
  'Công an Hà Nội': ['Cong An Ha Noi', 'Hanoi Police', 'Công An Nhân Dân'],
  'Shanghai Port': ['Shanghai SIPG'],
  'Kashima Antlers': ['Kashima'],
  'Thể Công Viettel': ['Viettel', 'The Cong Viettel', 'The Cong-Viettel'],
};
const simple = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').replace(/ø/gi, 'o')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
  .filter(w => w && !['fc', 'sc', 'sfc', 'cf', 'club'].includes(w)).join(' ');
const same = (ours, api) => [ours, ...(AFC_ALIAS[ours] || [])].some(n => simple(n) === simple(api));

// Khớp lỏng: tên bên này nằm trọn trong tên bên kia (Leeds / Leeds United). Chỉ dùng khi CẢ HAI đội cùng khớp
const loose = (names, api) => names.some(n => {
  const [s, l] = [simple(n).split(' '), simple(api).split(' ')].sort((p, q) => p.length - q.length);
  return s[0] !== '' && s.every(w => l.includes(w));
});
// Khớp cả hai đội; nếu không có thì nhận trận duy nhất khớp một đội (mỗi đội chỉ đá một trận trong ngày)
const pickMatch = (list, home, away) => {
  const h = x => same(home, x.homeTeam.name), a = x => same(away, x.awayTeam.name);
  const weak = list.filter(x => loose([home, ...(AFC_ALIAS[home] || [])], x.homeTeam.name) && loose([away, ...(AFC_ALIAS[away] || [])], x.awayTeam.name));
  const one = list.filter(x => h(x) || a(x));
  return list.find(x => h(x) && a(x)) || (weak.length === 1 ? weak[0] : one.length === 1 ? one[0] : undefined);
};

async function addAfc(all, { lg, league }) {
  const key = process.env.HIGHLIGHTLY_API_KEY;
  if (!key) { console.log(`${lg}: chưa có HIGHLIGHTLY_API_KEY, bỏ qua`); return; }
  // Lịch đọc thẳng từ trang: dòng "giải|chủ nhà|khách|giờ UTC|bàn chủ|bàn khách"
  const fixtures = fs.readFileSync('docs/index.html', 'utf8').split(/\r?\n/)
    .filter(l => l.startsWith(lg + '|'))
    .map(l => { const [, h, a, iso, hs] = l.split('|'); return { h, a, hs, t: Date.parse(iso + ':00Z') }; });
  const saved = [...all.values()].filter(m => m.lg === lg);
  const now = Date.now();
  // Chỉ hỏi những trận đã đá xong trong 7 ngày qua mà chưa có tỷ số, để tiết kiệm lượt gọi
  const pending = fixtures.filter(f => !f.hs && now >= f.t + 115 * 60000 && now - f.t < 7 * 864e5
    && !saved.some(m => m.home[0] === f.h && m.away[0] === f.a));
  if (!pending.length) { console.log(`${lg}: không có trận nào đang chờ tỷ số`); return; }

  // Chỉ hỏi vào phút :00 và :30 (workflow chạy 10 phút/lần) để không tốn hết 100 lượt/ngày của Highlightly
  if (new Date().getUTCMinutes() % 30 >= 10) { console.log(`${lg}: ${pending.length} trận chờ tỷ số, lượt này chưa hỏi Highlightly (30 phút hỏi 1 lần)`); return; }

  const dateOf = f => new Date(f.t).toISOString().slice(0, 10);
  // Tối đa 2 yêu cầu mỗi giải mỗi lần chạy, ưu tiên ngày mới nhất
  const dates = [...new Set(pending.map(dateOf))].sort().reverse().slice(0, 2);
  for (const date of dates) {
    const url = 'https://soccer.highlightly.net/matches?' + new URLSearchParams({ leagueName: league, date });
    const res = await fetch(url, { headers: { 'x-rapidapi-key': key } });
    if (!res.ok) throw new Error(`Highlightly lỗi ${res.status}`);
    const list = (await res.json()).data || [];
    console.log(`${lg} ${date}: Highlightly trả về ${list.length} trận`);
    for (const f of pending.filter(p => dateOf(p) === date)) {
      const m = pickMatch(list, f.h, f.a);
      if (!m) {
        console.log(`  Chưa khớp: ${f.h} - ${f.a}. Tên bên Highlightly: ${list.map(x => `${x.homeTeam.name} - ${x.awayTeam.name}`).join('; ') || '(trống)'}`);
        continue;
      }
      const score = /^(\d+)\s*-\s*(\d+)$/.exec(m.state?.score?.current || '');
      if (!/^Finished/.test(m.state?.description || '') || !score) continue; // chưa kết thúc
      // id âm để không trùng với id của football-data.org; tên đội ghi đúng như trên trang
      all.set(-m.id, {
        id: -m.id, lg, utc: new Date(f.t).toISOString(),
        home: [f.h, f.h], away: [f.a, f.a], hs: +score[1], as: +score[2]
      });
      console.log(`  ${f.h} ${score[1]}-${score[2]} ${f.a}`);
    }
  }
}

// ---- Đội tuyển Việt Nam (nam) và U23, lấy từ Highlightly theo id đội (id đã kiểm tra ngày 07/12/2026)
// /matches chỉ nhận homeTeamId hoặc awayTeamId (không nhận teamId), nên mỗi đội cần 2 yêu cầu
const NATIONAL = [
  { lg: 'DTVN', teamId: 1313026, name: 'Việt Nam' },
  { lg: 'U23VN', teamId: 9331148, name: 'U23 Việt Nam' },
];
const NATIONAL_STATE = 'docs/national-state.json'; // lần hỏi gần nhất của từng đội; workflow lưu cùng results.json
const KEEP_DAYS = 30; // chỉ giữ trận trong 30 ngày qua trở đi, để trang không đầy lịch sử cũ

// Tên giữ chỗ của vòng đấu chưa xác định đội (TBD, Winner Group A...), hoặc tên chỉ một ký tự
const PLACEHOLDER = /^.$|^(TBD|TBA|Winner|Loser|Runner|Qualifier|Group|To be)\b/i;
// Đổi một trận của Highlightly thành bản ghi trong results.json; trận hoãn/hủy/thiếu đội/quá cũ thì bỏ (undefined)
function toRecord(m, cfg, now = Date.now()) {
  const state = m.state?.description || '';
  if (/^(Postponed|Cancelled|Canceled|Abandoned|Suspended)/.test(state)) return undefined;
  if (![m.homeTeam, m.awayTeam].every(x => x?.name && !PLACEHOLDER.test(x.name.trim()))) return undefined; // chưa xác định đối thủ
  const t = Date.parse(m.date);
  if (!(t >= now - KEEP_DAYS * 864e5)) return undefined;
  const name = x => String(x.id) === String(cfg.teamId) ? cfg.name : x.name;
  const score = /^(\d+)\s*-\s*(\d+)$/.exec(m.state?.score?.current || '');
  const done = /^Finished/.test(state) && score;
  return {
    id: -m.id, lg: cfg.lg, utc: new Date(t).toISOString(),
    home: [name(m.homeTeam), name(m.homeTeam)], away: [name(m.awayTeam), name(m.awayTeam)],
    hs: done ? +score[1] : null, as: done ? +score[2] : null
  };
}

// Giữ hạn mức 100 lượt/ngày của Highlightly cho AFC. Mỗi đội được hỏi lại sau 6 giờ (4 yêu cầu/ngày/đội x 2),
// hoặc sau 2 giờ khi có trận đã xong (>=115 phút, trong 24 giờ) mà chưa có tỷ số. state[lg] = lần hỏi gần nhất (ISO).
// Tính theo state chứ không theo phút của cron, vì cron của GitHub hay chạy trễ. Bớt 5 phút để lượt đến sớm vài giây vẫn tính.
const REFRESH_MS = (6 * 60 - 5) * 60000, PENDING_MS = (2 * 60 - 5) * 60000;
function nationalToFetch(now, all, state = {}) {
  const waiting = new Set();
  for (const r of all.values()) {
    const t = Date.parse(r.utc);
    if (r.hs == null && now >= t + 115 * 60000 && now - t < 864e5) waiting.add(r.lg);
  }
  return NATIONAL.filter(c => {
    const age = now - (state[c.lg] ? Date.parse(state[c.lg]) : 0);
    return age >= REFRESH_MS || (waiting.has(c.lg) && age >= PENDING_MS);
  }).map(c => c.lg);
}

// Hỏi các đội đến hạn rồi ghi thời điểm hỏi vào state, kể cả khi lỗi (hết lượt thì không hỏi dồn); lỗi chỉ ghi log
async function refreshNational(all, state, now = Date.now()) {
  const due = nationalToFetch(now, all, state);
  for (const cfg of NATIONAL.filter(c => due.includes(c.lg))) {
    try { await addNational(all, cfg); } catch (e) { console.warn(`${cfg.lg}:`, e.message); }
    state[cfg.lg] = new Date(now).toISOString();
  }
  return due.length > 0;
}

async function addNational(all, cfg) {
  const key = process.env.HIGHLIGHTLY_API_KEY;
  if (!key) { console.log(`${cfg.lg}: chưa có HIGHLIGHTLY_API_KEY, bỏ qua`); return; }
  const sides = [];
  for (const param of ['homeTeamId', 'awayTeamId']) {
    const url = 'https://soccer.highlightly.net/matches?' + new URLSearchParams({ [param]: cfg.teamId });
    const res = await fetch(url, { headers: { 'x-rapidapi-key': key } });
    if (!res.ok) throw new Error(`Highlightly lỗi ${res.status}`); // chưa sửa gì: giữ nguyên các trận cũ
    sides.push((await res.json()).data || []);
  }
  // Danh sách đầy đủ của một đội luôn có cả trận sân nhà lẫn sân khách: một phía rỗng nhiều khả năng là lỗi, đừng xóa lịch cũ
  if (sides.some(list => !list.length)) { console.log(`${cfg.lg}: Highlightly trả về 0 trận ở một phía (nhà/khách), giữ nguyên lịch cũ`); return; }
  const fresh = sides.flat();
  // Lịch chưa đá lấy mới hoàn toàn; kết quả đã có thì giữ
  for (const [id, r] of all) if (r.lg === cfg.lg && r.hs == null) all.delete(id);
  const skip = { state: 0, doi: 0, cu: 0, loiNgay: 0 };
  const dates = [];
  let n = 0;
  const now = Date.now();
  for (const m of fresh) {
    const t = Date.parse(m.date);
    if (Number.isNaN(t)) skip.loiNgay++; else dates.push({ t, m });
    const r = toRecord(m, cfg, now);
    if (!r) {
      const st = m.state?.description || '';
      if (/^(Postponed|Cancelled|Canceled|Abandoned|Suspended)/.test(st)) skip.state++;
      else if (![m.homeTeam, m.awayTeam].every(x => x?.name && !PLACEHOLDER.test(x.name.trim()))) skip.doi++;
      else if (!(t >= now - KEEP_DAYS * 864e5) && !Number.isNaN(t)) skip.cu++;
      continue;
    }
    if (r.hs == null && all.get(r.id)?.hs != null) continue; // API trả lại trạng thái cũ: không xóa tỷ số đã lưu
    all.set(r.id, r); n++;
  }
  console.log(`${cfg.lg}: ${fresh.length} trận từ Highlightly, giữ ${n} (bỏ: cũ=${skip.cu}, lỗiNgày=${skip.loiNgay}, đội=${skip.doi}, trạngThái=${skip.state})`);
  if (dates.length) {
    dates.sort((a, b) => a.t - b.t);
    const fmt = d => `${new Date(d.t).toISOString().slice(0, 10)} ${d.m.homeTeam?.name || '?'}-${d.m.awayTeam?.name || '?'} (${d.m.state?.description || '?'})`;
    console.log(`  khoảng ngày: ${new Date(dates[0].t).toISOString().slice(0, 10)} .. ${new Date(dates[dates.length - 1].t).toISOString().slice(0, 10)}`);
    console.log(`  mới nhất: ${dates.slice(-3).reverse().map(fmt).join(' | ')}`);
  }
}

async function main() {
  const key = process.env.FOOTBALL_DATA_KEY;
  if (!key) throw new Error('Thiếu secret FOOTBALL_DATA_KEY');
  // Mỗi lần gọi tối đa 10 ngày: một lần lấy kết quả, ba lần lấy lịch sắp tới (nhìn trước 32 ngày)
  const matches = [];
  for (const [from, to] of [[-7, 2], [2, 12], [12, 22], [22, 32]]) {
    const url = `https://api.football-data.org/v4/matches?dateFrom=${day(from)}&dateTo=${day(to)}`;
    const res = await fetch(url, { headers: { 'X-Auth-Token': key } });
    if (!res.ok) throw new Error(`API lỗi ${res.status}: ${await res.text()}`);
    matches.push(...(await res.json()).matches);
  }

  let old = [];
  try { old = JSON.parse(fs.readFileSync('docs/results.json', 'utf8')); } catch {}
  // Giữ kết quả cũ; lịch chưa đá được lấy mới hoàn toàn ở mỗi lần chạy
  // Lịch đội tuyển chỉ có trong results.json nên giữ cả trận chưa đá (trong 30 ngày qua trở đi); các giải khác chỉ giữ trận đã có tỷ số
  const isNational = m => NATIONAL.some(c => c.lg === m.lg);
  const keep = m => isNational(m) ? Date.parse(m.utc) >= Date.now() - KEEP_DAYS * 864e5 : m.hs != null;
  const all = new Map(old.filter(keep).map(m => [m.id, m]));
  for (const m of matches) {
    const lg = LG[m.competition.code];
    if (!lg || ['POSTPONED', 'CANCELLED', 'SUSPENDED'].includes(m.status)) continue;
    if (!m.homeTeam.name || !m.awayTeam.name) continue; // chưa xác định đội
    const done = m.status === 'FINISHED' && m.score.fullTime.home != null;
    // API đôi khi trả lại trạng thái cũ: không xóa tỷ số đã lưu
    if (!done && all.get(m.id)?.hs != null) continue;
    all.set(m.id, {
      id: m.id, lg, utc: m.utcDate,
      home: [m.homeTeam.name, m.homeTeam.shortName],
      away: [m.awayTeam.name, m.awayTeam.shortName],
      hs: done ? m.score.fullTime.home : null, as: done ? m.score.fullTime.away : null
    });
  }
  // Highlightly lỗi thì chỉ ghi log, không làm hỏng phần cập nhật châu Âu hay giải AFC còn lại
  for (const cfg of AFC) {
    try { await addAfc(all, cfg); } catch (e) { console.warn(`${cfg.lg}:`, e.message); }
  }
  let natState = {};
  try { natState = JSON.parse(fs.readFileSync(NATIONAL_STATE, 'utf8')); } catch {}
  if (await refreshNational(all, natState)) fs.writeFileSync(NATIONAL_STATE, JSON.stringify(natState, null, 1) + '\n');

  const out = [...all.values()].sort((a, b) => a.utc.localeCompare(b.utc) || a.id - b.id);
  fs.mkdirSync('docs', { recursive: true });
  fs.writeFileSync('docs/results.json', JSON.stringify(out, null, 1) + '\n');
  console.log(`Đã lưu ${out.length} trận (kết quả và lịch)`);
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { toRecord, nationalToFetch, addNational, refreshNational, NATIONAL };
