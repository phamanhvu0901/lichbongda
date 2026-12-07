// Lấy đội hình và thống kê từ Highlightly cho các trận sắp đá / vừa đá, lưu vào docs/lineups.json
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
  ACLE: { leagueName: 'AFC Champions League' }, // AFC Champions League Elite
  ACL2: { leagueName: 'AFC Cup' },              // AFC Champions League Two (Highlightly vẫn gọi là AFC Cup)
};
// Giải chưa chắc tên đúng: khi trả về 0 trận sẽ dò theo từ khóa này
const PROBE = { ACLE: 'AFC', ACL2: 'AFC' };
// Tên đội khác nhau giữa trang và Highlightly. Thêm vào đây khi log báo "Chưa khớp"
const ALIAS = {
  'FC Bayern München': ['Bayern Munich'],
  'Al Quwa Al Jawiya': ['Air Force', 'Al Quwa Al Jawiya SC'],
  'Neftchi': ['Neftchi Fargona', 'Neftchi Fergana'],
  'Công an Hà Nội': ['Cong An Ha Noi', 'Hanoi Police', 'Công An Nhân Dân'],
  'Shanghai Port': ['Shanghai SIPG'],
  'Kashima Antlers': ['Kashima'],
  'Thể Công Viettel': ['Viettel', 'The Cong Viettel', 'The Cong-Viettel'],
  'Brighton Hove': ['Brighton'],
  'Olympique Lyon': ['Lyon'],
  'Stade Rennais': ['Rennes'],
  'Leeds United': ['Leeds'],
  'Coventry City': ['Coventry'],
  'Ipswich Town': ['Ipswich'],
  'Angers SCO': ['Angers'],
  'Troyes': ['Estac Troyes'],
};

const DAILY_MAX = 70;      // gói miễn phí 100 lượt/ngày dùng chung với tỷ số AFC (update.js), nên chừa lại phần lớn
const BACKFILL_MAX = 50;   // lấy bù trận cũ chỉ dùng đến mức này, phần còn lại dành cho trận trong ngày
const FRESH_MS = 6 * 36e5; // trận bắt đầu chưa quá 6 giờ được coi là trận mới
const RUN_MAX = 20;        // số lượt tối đa mỗi lần chạy
const MAX_TRIES = 5;       // số lần thử tối đa cho một trận
const RETRY_MS = 25 * 60000;
const BEFORE_MS = 40 * 60000;
const LOOKBACK_MS = 7 * 864e5; // lấy bù các trận đã đá trong 7 ngày qua
const STATS_AFTER_MS = 150 * 60000; // lấy thống kê sau giờ bóng lăn 150 phút (trận đã xong)
const STATS_TRIES = 3;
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

// Khớp lỏng: tên bên này nằm trọn trong tên bên kia (Leeds / Leeds United). Chỉ dùng khi CẢ HAI đội cùng khớp
const loose = (names, api) => names.some(n => {
  const [s, l] = [simple(n).split(' '), simple(api).split(' ')].sort((p, q) => p.length - q.length);
  return s[0] !== '' && s.every(w => l.includes(w));
});
// Ưu tiên trận khớp cả hai đội. Nếu không có: nhận trận khớp một đội (đúng sân), miễn là chỉ có đúng một trận như vậy,
// vì trong một ngày mỗi đội chỉ đá một trận. Nhờ vậy một tên đội viết khác không làm mất đội hình
const pickMatch = (list, home, away) => {
  const h = x => same(home, x.homeTeam.name), a = x => same(away, x.awayTeam.name);
  const both = list.find(x => h(x) && a(x));
  if (both) return both;
  const weak = list.filter(x => loose(home, x.homeTeam.name) && loose(away, x.awayTeam.name));
  const one = weak.length === 1 ? weak : list.filter(x => h(x) || a(x));
  if (one.length !== 1) return undefined;
  console.log(`  Khớp gần đúng, nên thêm tên vào ALIAS: ${home[0]} - ${away[0]} = ${one[0].homeTeam.name} - ${one[0].awayTeam.name}`);
  return one[0];
};

const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// Trận châu Âu lấy từ results.json; AFC Elite và AFC Two đọc từ lịch nhập tay trong trang.
function fixtures() {
  const list = read('docs/results.json', []).map(m => ({ lg: m.lg, utc: m.utc, home: m.home, away: m.away }));
  for (const line of fs.readFileSync('docs/index.html', 'utf8').split(/\r?\n/)) {
    if (!/^(ACLE|ACL2)\|/.test(line)) continue;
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

// Một số tên API trả về còn mã HTML, ví dụ O&apos;Reilly
const ENT = { amp: '&', apos: "'", quot: '"', '#39': "'", '#x27': "'" };
const decode = s => String(s).replace(/&(amp|apos|quot|#39|#x27);/g, (_, k) => ENT[k]);

// Đổi dữ liệu Highlightly sang đúng dạng LINEUPS của trang. Thiếu 11 người đá chính thì trả về null
function toTeam(team) {
  const starters = (team?.initialLineup || []).flat().filter(p => p?.name);
  if (starters.length !== 11) return null;
  const all = [...starters, ...(team.substitutes || []).filter(p => p?.name)];
  const clean = s => decode(s).replace(/[(),<>]/g, ' ').replace(/\s+/g, ' ').trim();
  const players = all.map(p => {
    const pos = String(p.position || '').toLowerCase();
    return ['goalkeeper', 'defender', 'midfielder', 'forward'].includes(pos) ? `${clean(p.name)} (${pos})` : clean(p.name);
  });
  const numbers = Object.fromEntries(all.filter(p => Number.isInteger(p.number)).map(p => [clean(p.name), { n: p.number }]));
  const formation = /^\d(-\d){1,4}$/.test(team.formation || '') ? team.formation : undefined;
  return { players, numbers, formation };
}

// Thống kê hiển thị trên trang, theo thứ tự: [tên bên Highlightly, nhãn tiếng Việt]
const STATS = [
  ['Possession', 'Kiểm soát bóng'], ['Expected Goals', 'Bàn thắng kỳ vọng (xG)'], ['Total shots', 'Số cú sút'],
  ['Shots on target', 'Sút trúng đích'], ['Shots off target', 'Sút ra ngoài'], ['Blocked shots', 'Sút bị chặn'],
  ['Big Chances Created', 'Cơ hội lớn'], ['Corners', 'Phạt góc'], ['Offsides', 'Việt vị'],
  ['Total passes', 'Số đường chuyền'], ['Pass accuracy', 'Chuyền chính xác'], ['Tackles', 'Tắc bóng'],
  ['Interceptions', 'Cắt bóng'], ['Goalkeeper saves', 'Thủ môn cứu thua'], ['Fouls', 'Phạm lỗi'],
  ['Yellow cards', 'Thẻ vàng'], ['Red cards', 'Thẻ đỏ'],
];
function statMap(team) {
  const v = {};
  for (const s of team?.statistics || []) {
    const n = Number(s.value);
    if (s.value !== null && s.value !== '' && Number.isFinite(n)) v[s.displayName] = n;
  }
  if (v.Possession <= 1) v.Possession *= 100;
  // Hai chỉ số API không trả sẵn, tự tính từ các chỉ số khác
  const sum = (...k) => k.every(x => x in v) ? k.reduce((a, x) => a + v[x], 0) : undefined;
  v['Total shots'] ??= sum('Shots within penalty area', 'Shots outside penalty area')
    ?? sum('Shots on target', 'Shots off target', 'Blocked shots');
  if (v['Total passes'] > 0 && 'Successful passes' in v) v['Pass accuracy'] = v['Successful passes'] / v['Total passes'] * 100;
  return v;
}
// Trả về các dòng [nhãn, chủ nhà, đội khách, đơn vị]; chưa có dữ liệu thì trả về null
function toStats(body, m) {
  const teams = Array.isArray(body) ? body : [];
  if (teams.length !== 2) return null;
  const swapped = same(m.away, teams[0].team?.name || '') || same(m.home, teams[1].team?.name || '');
  const [h, a] = (swapped ? [teams[1], teams[0]] : teams).map(statMap);
  const rows = [];
  for (const [name, label] of STATS) {
    if (h[name] === undefined || a[name] === undefined) continue;
    const percent = name === 'Possession' || name === 'Pass accuracy';
    const round = x => percent ? Math.round(x) : Math.round(x * 100) / 100;
    rows.push([label, round(h[name]), round(a[name]), percent ? '%' : '']);
  }
  return rows.length ? rows : null;
}

(async () => {
  const key = process.env.HIGHLIGHTLY_API_KEY;
  if (!key) { console.log('Đội hình: chưa có HIGHLIGHTLY_API_KEY, bỏ qua'); return; }
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const store = read(FILE, {});
  store.matches ||= {};
  store.tries ||= {};
  // Sửa tên đã lưu từ các lần chạy trước
  const before = JSON.stringify(store.matches);
  const beforeTries = JSON.stringify(store.tries);
  for (const { data } of Object.values(store.matches)) {
    for (const side of ['h', 'a']) data[side] = data[side].map(decode);
    for (const side of ['ih', 'ia']) data[side] = Object.fromEntries(Object.entries(data[side] || {}).map(([k, v]) => [decode(k), v]));
  }
  if (store.quota?.date !== today) store.quota = { date: today, used: 0 };
  // Sau khi thêm tên đội: cho thử lại (một lần duy nhất) các trận trước đó không khớp
  if (store.aliasVersion !== 2) {
    for (const [k, v] of Object.entries(store.tries)) if (!v.id) delete store.tries[k];
    store.aliasVersion = 2;
  }

  // Đã bỏ V.League: xóa đội hình và lần thử cũ còn lưu của giải này
  for (const k of Object.keys(store.tries)) if (k.startsWith('VL|')) delete store.tries[k];
  for (const [k, v] of Object.entries(store.matches)) if (v.lg === 'VL') delete store.matches[k];
  let used = 0, changed = JSON.stringify(store.matches) !== before || JSON.stringify(store.tries) !== beforeTries;
  const canCall = (m, n = 1) => used + n <= RUN_MAX
    && store.quota.used + n <= (now - m.t <= FRESH_MS ? DAILY_MAX : BACKFILL_MAX);
  const get = async path => {
    used++; store.quota.used++; changed = true;
    const res = await fetch(API + path, { headers: { 'x-rapidapi-key': key } });
    if (!res.ok) throw new Error(`Highlightly lỗi ${res.status} ở ${path}`);
    return res.json();
  };

  const ready = (s, max) => !s || (s.n < max && now - s.last >= RETRY_MS);
  const needLineup = m => !store.matches[m.key] && ready(store.tries[m.key], MAX_TRIES);
  const needStats = m => {
    const saved = store.matches[m.key];
    return now - m.t >= STATS_AFTER_MS && !saved?.data.st && ready(saved?.sx, STATS_TRIES);
  };
  const pending = fixtures()
    .filter(m => LEAGUES[m.lg] && now >= m.t - BEFORE_MS && now - m.t <= LOOKBACK_MS)
    .filter(m => needLineup(m) || (store.matches[m.key] && needStats(m)))
    .sort((a, b) => b.t - a.t); // trận mới nhất trước
  console.log(`Đội hình: ${pending.length} trận đang chờ`);

  const lists = new Map();
  // Tìm mã trận bên Highlightly. Trả về mã, null nếu không khớp, undefined nếu hết lượt
  const findId = async m => {
    const date = m.utc.slice(0, 10), group = `${m.lg}|${date}`;
    if (!lists.has(group)) {
      if (!canCall(m, 2)) return undefined;
      const data = (await get('/matches?' + new URLSearchParams({ ...LEAGUES[m.lg], date }))).data || [];
      console.log(`  ${m.lg} ${date}: Highlightly trả về ${data.length} trận`);
      lists.set(group, data);
      // Không có trận nào: dò tên giải đúng bên Highlightly (mỗi giải 1 lần/ngày) để sửa LEAGUES
      store.probed ||= {};
      if (!data.length && PROBE[m.lg] && store.probed[m.lg] !== today && canCall(m)) {
        store.probed[m.lg] = today;
        const word = PROBE[m.lg];
        try {
          const found = (await get('/leagues?' + new URLSearchParams({ leagueName: word }))).data || [];
          console.log(`  Dò tên giải "${word}": ${found.length} kết quả`);
          for (const l of found.slice(0, 15)) console.log(`    - ${l.name || l.leagueName} | ${l.countryName || l.country?.name || ''} | id ${l.id}`);
        } catch (e) { console.log('  Không dò được tên giải:', e.message); }
      }
    }
    const found = pickMatch(lists.get(group), m.home, m.away);
    if (!found) console.log(`  Chưa khớp: ${m.home[0]} - ${m.away[0]}. Tên bên Highlightly: ${lists.get(group).map(x => `${x.homeTeam.name} - ${x.awayTeam.name}`).join('; ') || '(trống)'}`);
    return found ? found.id : null;
  };
  try {
    for (const m of pending) {
      if (needLineup(m)) {
        const state = store.tries[m.key] || { n: 0, last: 0, t: m.t };
        const failed = () => { store.tries[m.key] = { ...state, n: state.n + 1, last: now }; changed = true; };
        state.id ||= await findId(m);
        if (state.id === undefined) break;
        if (state.id === null) { failed(); continue; }
        if (!canCall(m)) break;
        const body = await get(`/lineups/${state.id}`);
        const h = toTeam(body.homeTeam), a = toTeam(body.awayTeam);
        if (!h || !a) {
          console.log(`  Chưa có đội hình: ${m.home[0]} - ${m.away[0]}`);
          failed();
          continue;
        }
        store.matches[m.key] = {
          lg: m.lg, utc: m.utc, home: m.home, away: m.away, id: state.id,
          data: {
            h: h.players, a: a.players, fh: h.formation, fa: a.formation, ih: h.numbers, ia: a.numbers,
            src: 'Highlightly', url: 'https://highlightly.net',
          },
        };
        delete store.tries[m.key];
        console.log(`  Đã lấy đội hình: ${m.home[0]} - ${m.away[0]}`);
      }
      if (!needStats(m)) continue;
      const saved = store.matches[m.key];
      const tried = () => { saved.sx = { n: (saved.sx?.n || 0) + 1, last: now }; changed = true; };
      if (!saved.id) {
        const id = await findId(m);
        if (id === undefined) break;
        if (id === null) { tried(); continue; }
        saved.id = id;
      }
      if (!canCall(m)) break;
      tried();
      const rows = toStats(await get(`/statistics/${saved.id}`), m);
      if (!rows) { console.log(`  Chưa có thống kê: ${m.home[0]} - ${m.away[0]}`); continue; }
      saved.data.st = rows;
      delete saved.sx;
      console.log(`  Đã lấy thống kê: ${m.home[0]} - ${m.away[0]} (${rows.length} chỉ số)`);
    }
  } finally {
    // Lưu cả khi lỗi giữa chừng để không mất số lượt đã dùng
    for (const [k, v] of Object.entries(store.matches)) if (now - Date.parse(v.utc) > KEEP_MS) { delete store.matches[k]; changed = true; }
    for (const [k, v] of Object.entries(store.tries)) if (now - v.t > LOOKBACK_MS) { delete store.tries[k]; changed = true; }
    if (changed) fs.writeFileSync(FILE, JSON.stringify(store) + '\n');
    console.log(`Đội hình: dùng ${used} lượt (hôm nay ${store.quota.used}/${DAILY_MAX})`);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
