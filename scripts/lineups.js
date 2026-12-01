// Lấy đội hình từ Highlightly cho các trận sắp đá / vừa đá, lưu vào docs/lineups.json
const fs = require('fs');
const FILE = 'docs/lineups.json';
const API = 'https://soccer.highlightly.net';

// Tên giải bên Highlightly. Nếu log báo "trả về 0 trận" thì sửa tên ở đây
const LEAGUES = {
  EPL: { leagueName: 'Premier League', countryName: 'England' },
  LL: { leagueName: 'La Liga', countryName: 'Spain' },
  SA: { leagueName: 'Serie A', countryName: 'Italy' },
  BL: { leagueName: 'Bundesliga', countryName: 'Germany' },
  L1: { leagueName: 'Ligue 1', countryName: 'France' },
  UCL: { leagueName: 'UEFA Champions League' },
  VL: { leagueName: 'V.League 1', countryName: 'Vietnam' },
  ACLE: { leagueName: 'AFC Champions League Elite' },
};
// Tên đội khác nhau giữa trang và Highlightly. Thêm vào đây khi log báo "Chưa khớp"
const ALIAS = {
  'Al Quwa Al Jawiya': ['Air Force', 'Al Quwa Al Jawiya SC'],
  'Neftchi': ['Neftchi Fargona', 'Neftchi Fergana'],
  'Công an Hà Nội': ['Cong An Ha Noi', 'Hanoi Police'],
  'Brighton Hove': ['Brighton'],
  'Olympique Lyon': ['Lyon'],
  'Stade Rennais': ['Rennes'],
};

const DAILY_MAX = 70;      // gói miễn phí 100 lượt/ngày, chừa lại cho phần tỷ số AFC Elite
const BACKFILL_MAX = 40;   // lấy bù trận cũ chỉ dùng đến mức này, phần còn lại dành cho trận trong ngày
const FRESH_MS = 6 * 36e5; // trận bắt đầu chưa quá 6 giờ được coi là trận mới
const RUN_MAX = 20;        // số lượt tối đa mỗi lần chạy
const MAX_TRIES = 5;       // số lần thử tối đa cho một trận
const RETRY_MS = 25 * 60000;
const BEFORE_MS = 40 * 60000;
const LOOKBACK_MS = 4 * 864e5; // lấy bù các trận đã đá trong 4 ngày qua
const KEEP_MS = 30 * 864e5;    // xóa đội hình cũ hơn 30 ngày cho file nhẹ

const simple = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').replace(/ø/gi, 'o')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
  .filter(w => w && !/^\d+$/.test(w) && !['fc', 'cf', 'afc', 'ac', 'as', 'sc', 'ssc', 'rc', 'ud', 'cd', 'ca', 'sfc', 'club'].includes(w))
  .join(' ');
// Khớp khi trùng tên, hoặc tên ngắn (từ 2 từ) nằm trọn trong tên dài
const alike = (a, b) => {
  const x = simple(a), y = simple(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = [x.split(' '), y.split(' ')].sort((p, q) => p.length - q.length);
  return s.length > 1 && s.every(w => l.includes(w));
};
const same = (names, api) => names.some(n => [n, ...(ALIAS[n] || [])].some(v => alike(v, api)));

const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// Trận châu Âu lấy từ results.json; V.League và AFC Elite đọc từ lịch nhập tay trong trang
function fixtures() {
  const list = read('docs/results.json', []).map(m => ({ lg: m.lg, utc: m.utc, home: m.home, away: m.away }));
  for (const line of fs.readFileSync('docs/index.html', 'utf8').split(/\r?\n/)) {
    if (!/^(VL|ACLE)\|/.test(line)) continue;
    const [lg, h, a, iso] = line.split('|');
    list.push({ lg, utc: iso + ':00Z', home: [h], away: [a] });
  }
  const unique = new Map();
  for (const m of list) {
    const key = [m.lg, m.utc.slice(0, 10), simple(m.home[0]), simple(m.away[0])].join('|');
    unique.set(key, { ...m, key, t: Date.parse(m.utc) });
  }
  return [...unique.values()];
}

// Đổi dữ liệu Highlightly sang đúng dạng LINEUPS của trang. Thiếu 11 người đá chính thì trả về null
function toTeam(team) {
  const starters = (team?.initialLineup || []).flat().filter(p => p?.name);
  if (starters.length !== 11) return null;
  const all = [...starters, ...(team.substitutes || []).filter(p => p?.name)];
  const clean = s => String(s).replace(/[(),<>]/g, ' ').replace(/\s+/g, ' ').trim();
  const players = all.map(p => {
    const pos = String(p.position || '').toLowerCase();
    return ['goalkeeper', 'defender', 'midfielder', 'forward'].includes(pos) ? `${clean(p.name)} (${pos})` : clean(p.name);
  });
  const numbers = Object.fromEntries(all.filter(p => Number.isInteger(p.number)).map(p => [clean(p.name), { n: p.number }]));
  const formation = /^\d(-\d){1,4}$/.test(team.formation || '') ? team.formation : undefined;
  return { players, numbers, formation };
}

(async () => {
  const key = process.env.HIGHLIGHTLY_API_KEY;
  if (!key) { console.log('Đội hình: chưa có HIGHLIGHTLY_API_KEY, bỏ qua'); return; }
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const store = read(FILE, {});
  store.matches ||= {};
  store.tries ||= {};
  if (store.quota?.date !== today) store.quota = { date: today, used: 0 };

  let used = 0, changed = false;
  const canCall = (m, n = 1) => used + n <= RUN_MAX
    && store.quota.used + n <= (now - m.t <= FRESH_MS ? DAILY_MAX : BACKFILL_MAX);
  const get = async path => {
    used++; store.quota.used++; changed = true;
    const res = await fetch(API + path, { headers: { 'x-rapidapi-key': key } });
    if (!res.ok) throw new Error(`Highlightly lỗi ${res.status} ở ${path}`);
    return res.json();
  };

  const pending = fixtures()
    .filter(m => LEAGUES[m.lg] && !store.matches[m.key] && now >= m.t - BEFORE_MS && now - m.t <= LOOKBACK_MS)
    .filter(m => { const s = store.tries[m.key]; return !s || (s.n < MAX_TRIES && now - s.last >= RETRY_MS); })
    .sort((a, b) => b.t - a.t); // trận mới nhất trước
  console.log(`Đội hình: ${pending.length} trận đang chờ`);

  const lists = new Map();
  try {
    for (const m of pending) {
      const state = store.tries[m.key] || { n: 0, last: 0, t: m.t };
      if (!state.id) {
        const date = m.utc.slice(0, 10), group = `${m.lg}|${date}`;
        if (!lists.has(group)) {
          if (!canCall(m, 2)) break;
          const data = (await get('/matches?' + new URLSearchParams({ ...LEAGUES[m.lg], date }))).data || [];
          console.log(`  ${m.lg} ${date}: Highlightly trả về ${data.length} trận`);
          lists.set(group, data);
        }
        const found = lists.get(group).find(x => same(m.home, x.homeTeam.name) && same(m.away, x.awayTeam.name));
        if (!found) {
          console.log(`  Chưa khớp: ${m.home[0]} - ${m.away[0]}. Tên bên Highlightly: ${lists.get(group).map(x => `${x.homeTeam.name} - ${x.awayTeam.name}`).join('; ') || '(trống)'}`);
          store.tries[m.key] = { ...state, n: state.n + 1, last: now };
          changed = true;
          continue;
        }
        state.id = found.id;
      }
      if (!canCall(m)) break;
      const body = await get(`/lineups/${state.id}`);
      const h = toTeam(body.homeTeam), a = toTeam(body.awayTeam);
      if (!h || !a) {
        console.log(`  Chưa có đội hình: ${m.home[0]} - ${m.away[0]}`);
        store.tries[m.key] = { ...state, n: state.n + 1, last: now };
        continue;
      }
      store.matches[m.key] = {
        lg: m.lg, utc: m.utc, home: m.home, away: m.away,
        data: {
          h: h.players, a: a.players, fh: h.formation, fa: a.formation, ih: h.numbers, ia: a.numbers,
          src: 'Highlightly', url: 'https://highlightly.net',
        },
      };
      delete store.tries[m.key];
      console.log(`  Đã lấy: ${m.home[0]} - ${m.away[0]}`);
    }
  } finally {
    // Lưu cả khi lỗi giữa chừng để không mất số lượt đã dùng
    for (const [k, v] of Object.entries(store.matches)) if (now - Date.parse(v.utc) > KEEP_MS) { delete store.matches[k]; changed = true; }
    for (const [k, v] of Object.entries(store.tries)) if (now - v.t > LOOKBACK_MS) { delete store.tries[k]; changed = true; }
    if (changed) fs.writeFileSync(FILE, JSON.stringify(store) + '\n');
    console.log(`Đội hình: dùng ${used} lượt (hôm nay ${store.quota.used}/${DAILY_MAX})`);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
