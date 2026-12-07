# Đội tuyển Việt Nam và U23 Việt Nam Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trang hiển thị mọi trận của đội tuyển Việt Nam và U23 Việt Nam, lịch và tỷ số tự cập nhật.

**Architecture:** Highlightly là nguồn dữ liệu duy nhất cho đội tuyển. Script `scripts/update.js` ghi các trận vào `docs/results.json` với `lg` là `DTVN` hoặc `U23VN`; `applyResults` trong `docs/index.html` đã tự thêm trận chưa có trong `RAW`, nên trang chỉ cần nhãn giải, màu áo và tên đội. Task 1 kiểm tra Highlightly có dữ liệu không; các task sau chỉ làm khi có.

**Tech Stack:** Node 22 (fetch có sẵn, không thư viện), GitHub Actions, HTML/JS thuần.

**Spec:** `docs/superpowers/specs/2026-12-07-doi-tuyen-viet-nam-design.md`

## Global Constraints

- Mã giải: `DTVN` (nhãn "Đội tuyển Việt Nam") và `U23VN` (nhãn "U23 Việt Nam"). Chỉ đội nam; không U20/U19, không nữ.
- Tên đội trên trang: `Việt Nam` và `U23 Việt Nam`. Màu áo đỏ `#c8102e`, vàng `#ffd200`.
- Highlightly giới hạn 100 lượt/ngày; workflow chạy 2 lần/giờ (phút 7 và 37) và đã dùng tối đa 2 yêu cầu mỗi giải AFC, chỉ ở phút :00-:09 và :30-:39. Bước mới không được làm tỷ số AFC thiếu lượt.
- Lỗi Highlightly chỉ ghi log (`console.warn`), không được làm hỏng phần châu Âu và AFC.
- Không đổi `main` trực tiếp: làm trên nhánh `doi-tuyen-viet-nam`.
- Chuỗi và comment trong code bằng tiếng Việt, theo mẫu hiện có.

## Review Focus

- Trận giao hữu có tên giải lạ ("Friendlies", "International Friendly") phải vào `DTVN`, không bị bỏ.
- Trận Việt Nam gặp đội mà trang chưa có màu: trang không được lỗi, dùng màu mặc định.
- Hai đội cùng đá trong một ngày (đội tuyển và U23): không trộn lẫn kết quả.
- Trận hoãn/hủy hoặc chưa rõ đối thủ: không được hiện trên trang.
- Highlightly trả danh sách rỗng hoặc lỗi 429: `results.json` giữ nguyên các trận cũ.

---

### Task 1: Kiểm tra dữ liệu Highlightly cho Việt Nam

**Files:**
- Create: `scripts/probe-vietnam.js`
- Create: `.github/workflows/probe-vietnam.yml`

**Interfaces:**
- Produces: log in ra (cho người đọc, không phải code) gồm: id đội "Vietnam" và "Vietnam U23" nếu có, tên tham số lọc theo đội mà `/matches` chấp nhận, tên giải mà Highlightly dùng cho giao hữu, vòng loại và U23, và vài trận gần nhất/sắp tới của mỗi đội.

- [ ] **Step 1: Viết `scripts/probe-vietnam.js`.** Dùng `HIGHLIGHTLY_API_KEY`, header `x-rapidapi-key` như `scripts/update.js`. Gọi `GET https://soccer.highlightly.net/teams?name=Vietnam` và `?name=Vietnam U23`, in id, tên, quốc gia. Với mỗi id tìm được, thử `GET /matches?teamId=<id>` rồi, nếu lỗi tham số, `GET /matches?date=<hôm nay>` và lọc tên đội có chữ "Vietnam". In mã trạng thái, số trận trả về và tên giải của từng trận. Tổng cộng không quá 8 yêu cầu.
- [ ] **Step 2: Viết `.github/workflows/probe-vietnam.yml`** chỉ với `workflow_dispatch`, quyền `contents: read`, chạy `node scripts/probe-vietnam.js` với secret `HIGHLIGHTLY_API_KEY`.
- [ ] **Step 3: Commit và push lên nhánh `doi-tuyen-viet-nam`.**

```bash
git add scripts/probe-vietnam.js .github/workflows/probe-vietnam.yml
git commit -m "Them workflow kiem tra du lieu doi tuyen Viet Nam"
git push
```

- [ ] **Step 4: Người dùng chạy workflow** "Probe Vietnam" từ tab Actions (chọn nhánh `doi-tuyen-viet-nam`) và gửi log. Kết quả mong đợi: có id cho cả hai đội và có ít nhất một trận mỗi đội. **Quyết định:** nếu thiếu dữ liệu của U23 hoặc đội tuyển, dừng và quay lại cách nhập tay (xem spec, mục Thiết kế bước 3); Task 2-3 chỉ làm cho đội có dữ liệu.

### Task 2: Lấy trận đội tuyển trong `scripts/update.js`

**Files:**
- Modify: `scripts/update.js` (thêm hàm sau `addAfc`, gọi trong vòng lặp ở cuối)

**Interfaces:**
- Consumes: log của Task 1 (id đội, tên tham số lọc). Các giá trị này được ghi thành hằng số `VN_TEAMS` đầu file.
- Produces: `async function addNational(all: Map<number, object>, cfg: { lg: 'DTVN' | 'U23VN', teamId: number|string, name: string }): Promise<void>`; thêm vào `all` các trận theo cùng dạng bản ghi mà `addAfc` ghi: `{ id, lg, utc, home: [tên, tên], away: [tên, tên], hs, as }`, với `id` âm của `m.id` (như AFC) để không trùng id football-data.org, `hs/as` là `null` khi chưa đá.

- [ ] **Step 1: Viết bài kiểm tra bằng dữ liệu mẫu.** Tạo `scripts/test-national.js` chạy `node scripts/test-national.js`, dùng hàm thuần `toRecord(m, lg)` (xuất từ `update.js` bằng `module.exports` khi `require.main !== module`) với ba mẫu Highlightly lấy từ log Task 1: trận đã kết thúc `Finished` có tỷ số `2 - 1` → `hs=2, as=1`; trận chưa đá → `hs=null`; trận `Postponed` → trả `undefined`.
- [ ] **Step 2: Chạy `node scripts/test-national.js`.** Mong đợi: lỗi vì chưa có `toRecord`.
- [ ] **Step 3: Cài đặt `toRecord(m, lg)` và `addNational`.** Mỗi lần chạy hỏi tối đa 1 yêu cầu cho mỗi đội, chỉ ở phút :20-:29 (không trùng cửa sổ của AFC) để giữ mức dùng lượt ổn định. Tên đội: ghi `Việt Nam` / `U23 Việt Nam` cho đội mình, tên Highlightly cho đối thủ. Trận `Postponed`/`Cancelled` hoặc thiếu tên đội bị bỏ. Gọi `addNational` trong khối `try/catch` cạnh vòng lặp AFC, có `console.warn` khi lỗi.
- [ ] **Step 4: Chạy lại `node scripts/test-national.js`.** Mong đợi: PASS.
- [ ] **Step 5: Commit.**

```bash
git add scripts/update.js scripts/test-national.js
git commit -m "Lay lich va ty so doi tuyen Viet Nam va U23 tu Highlightly"
```

### Task 3: Nhãn giải, màu và tên đội trên trang

**Files:**
- Modify: `docs/index.html:201` (đối tượng `LG`) và khối màu quanh dòng 599

**Interfaces:**
- Consumes: bản ghi `lg: 'DTVN' | 'U23VN'` do Task 2 ghi vào `results.json`.
- Produces: nút lọc mới tự sinh từ `LG` (dòng 519, không cần sửa).

- [ ] **Step 1: Thêm vào `LG`** hai khóa `DTVN:'Đội tuyển Việt Nam'` và `U23VN:'U23 Việt Nam'`.
- [ ] **Step 2: Thêm màu** `"Việt Nam":["#c8102e","#ffd200"]` và `"U23 Việt Nam":["#c8102e","#ffd200"]` kèm comment "đội tuyển Việt Nam (màu tạm chọn, nên kiểm tra lại)" theo mẫu AFC.
- [ ] **Step 3: Kiểm tra bằng trình duyệt.** Chép vài bản ghi mẫu (Task 2) vào bản sao `docs/results.json`, chạy `python3 -m http.server -d docs` và mở trang: hai nút lọc mới xuất hiện, trận hiện đúng giờ Việt Nam, đối thủ chưa có màu không gây lỗi trong console. Mong đợi: không lỗi console; trận đúng giải.
- [ ] **Step 4: Chạy `node scripts/check.js`** nếu Playwright đã cài. Mong đợi: báo cáo vẫn tạo được.
- [ ] **Step 5: Commit, push, mở pull request** vào `main` để người dùng xem trước khi gộp.

```bash
git add docs/index.html
git commit -m "Them giai Doi tuyen Viet Nam va U23 Viet Nam len trang"
git push
```
