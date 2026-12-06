// Kiểm tra các trận đã xong trong khoảng 27 giờ qua (trừ V.League) và viết báo cáo vào report.md
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const DOCS = path.resolve('docs');
const HOURS = +(process.env.HOURS || 27);

const server = http.createServer((q, r) => {
  const f = path.join(DOCS, path.basename(q.url.split('?')[0]) || 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': f.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(r);
});

server.listen(0, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(u => u.hostname !== '127.0.0.1', r => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.evaluate(() => loadResults().then(loadLineups));
    const rows = await page.evaluate(hours => {
      const now = Date.now();
      return M.filter(m => m.lg !== 'VL' && now - m.t >= 150 * 60000 && now - m.t <= hours * 36e5)
        .sort((a, b) => a.t - b.t)
        .map(m => {
          const L = LINEUPS[m.h + '|' + m.a];
          return { lg: m.lg, name: `${m.h} - ${m.a}`, h: m.h, t: m.t,
            score: m.hs != null, lineup: !!L, stats: !!(L && L.st && L.st.length) };
        });
    }, HOURS);

    const store = JSON.parse(fs.readFileSync(path.join(DOCS, 'lineups.json'), 'utf8'));
    const reason = (m, miss) => {
      const why = [];
      if (miss.includes('tỷ số')) why.push('nguồn tỷ số chưa trả kết quả, tên đội không khớp, hoặc lượt cập nhật bị lỗi (xem tab Actions)');
      if (miss.some(x => x !== 'tỷ số')) {
        // Tìm lịch sử thử lấy đội hình theo giải và giờ đá
        const near = Object.entries(store.tries || {}).filter(([k, v]) => k.startsWith(m.lg + '|') && Math.abs(v.t - m.t) < 60000);
        const own = near.length === 1 ? near[0][1] : null;
        const q = store.quota || {};
        const full = q.date === new Date().toISOString().slice(0, 10) && q.used >= 48;
        if (full && (!own || own.n < 5)) why.push(`hết hạn mức gọi Highlightly hôm nay (${q.used} lượt), sẽ lấy tiếp khi hạn mức tính lại lúc 7:00 sáng`);
        else if (own && !own.id) why.push(`không tìm được trận bên Highlightly (thử ${own.n}/5 lần), thường do tên đội khác nhau`);
        else if (own) why.push(`tìm được trận nhưng Highlightly chưa có đội hình (thử ${own.n}/5 lần)`);
        else why.push('chưa rõ; xem nhật ký bước "Lay doi hinh" trong tab Actions (có thể Highlightly chưa có dữ liệu hoặc hết lượt gọi)');
      }
      return why.join('; ');
    };

    const bad = [];
    for (const m of rows) {
      const miss = [!m.score && 'tỷ số', !m.lineup && 'đội hình', !m.stats && 'thông số'].filter(Boolean);
      if (miss.length) bad.push(`- **${m.name}**: thiếu ${miss.join(', ')}. Lý do: ${reason(m, miss)}.`);
    }
    const date = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    let title, body;
    if (!rows.length) { title = `${date}: không có trận nào kết thúc`; body = 'Không có trận nào (trừ V.League) kết thúc trong khoảng 27 giờ qua.'; }
    else if (!bad.length) { title = `${date}: tất cả các trận đã cập nhật`; body = `✅ Tất cả ${rows.length} trận đã cập nhật đủ tỷ số, đội hình, thông số.`; }
    else { title = `${date}: ${bad.length} trận chưa cập nhật đủ`; body = `⚠️ ${bad.length}/${rows.length} trận chưa cập nhật đủ:\n\n${bad.join('\n')}`; }
    fs.writeFileSync('title.txt', title);
    fs.writeFileSync('report.md', body + '\n\n@phamanhvu0901\n');
    console.log(title + '\n' + body);
  } catch (e) {
    console.error(e); process.exitCode = 1;
  } finally {
    await browser.close(); server.close();
  }
});
