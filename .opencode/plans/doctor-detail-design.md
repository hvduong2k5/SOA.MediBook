# Design — Screen 05: Chi tiết bác sĩ và lịch khám (F016–F017)

Ngày: 01/12/2026 · Branch: `fix/web-specialty-doctor-booking` · PR base: `dev`
Tham chiếu: mockup PNG trong chat (Trang chủ / Bác sĩ / Hồ sơ bác sĩ) + Stitch prompt Screen 05.

## Intent & why

Làm lại `web/src/pages/public/DoctorDetailPage.tsx` (hiện tại: breadcrumb đơn + header + toggle
Theo ngày/tuần + list range) thành màn hồ sơ công khai 2 cột đúng mockup: hồ sơ bác sĩ + lịch đã
công bố bên trái, card đặt lịch nhanh + lưới khung giờ bên phải. Actor: Guest/Patient.

## Goals

- Trình bày đúng mockup: breadcrumb → hero → profile card → "Lịch làm việc đã công bố"
  (bộ lọc lịch + week strip) → sidebar "Đặt lịch khám nhanh" + "Khung giờ còn chỗ" → CTA đặt lịch.
- Chỉ nối 6 operationIds được cấp: `getDoctor`, `listDoctorSpecialties`, `listSpecialties`,
  `listDoctorSchedules`, `listBranches`, `getSlotAvailability`.
- Bỏ `getProviderAvailability` khỏi trang public (contract: `serviceAuth`, service-to-service —
  browser không được gọi; đúng cảnh báo gap §5 / issue #162).
- Đủ state: loading (Skeleton), empty, error + retry, disabled slot, CTA theo lựa chọn.

## Non-goals / anti-goals

- Không thêm field ngoài contract: **không rating/review/số lượt khám/kinh nghiệm/giá/map**.
  Dòng "Kinh nghiệm: N năm" bị bỏ (schema `Doctors` không có field này).
- Không resolve tên phòng (`roomId` không có API tên phòng) → bỏ "P.203", chỉ hiện tên cơ sở
  (resolve qua `listBranches`).
- Không giả lập lưu thành công, không role/permission mới, không SSE.

## Approaches (đã cân nhắc)

| | Cách | Kết quả |
|---|---|---|
| **A (chọn)** | 1 nguồn `getSlotAvailability` cho cả week strip + lưới giờ, bỏ provider availability | Đúng contract nhưng week strip thiếu "lịch đã công bố" riêng (spec yêu cầu `listDoctorSchedules`) |
| **B (đi spec)** | Week strip + schedule card từ `listDoctorSchedules`, lưới slot từ `getSlotAvailability` | Đúng đúng 6 operationIds spec + phân tách "lịch công bố ≠ còn slot" |
| C | Giữ provider availability, chỉ restyle | Vi phạm `serviceAuth`, lệch spec |

→ **Chọn B** (spec quyết định), implemented theo bố cục mockup.

## Data mapping

| Khu vực mockup | Nguồn | Ghi chú |
|---|---|---|
| Avatar initials + ACTIVE badge + tên/chương danh | `getDoctor` | badge: `status=ACTIVE`, phụ `operationalStatus` → "Sẵn sàng"/"Đang khám" |
| Chip "(Chính)" + chip chuyên khoa | `listDoctorSpecialties` (`isPrimary`) + `listSpecialties` | primary → chip primary "…(Chính)", còn lại outline |
| Bio | `getDoctor.bio` | |
| "Cơ sở làm việc chính: …" | `doctor.branchIds[0]` + `listBranches` | **bỏ "(P.203)"** — không có API tên phòng |
| "Lịch làm việc đã công bố" + week strip | `listDoctorSchedules?doctorId&status=PUBLISHED&from&to` | range `startsAt–endsAt` (HH:mm), gộp theo ngày; filter thêm `branchId` |
| "N ngày làm việc" | đếm ngày có schedule PUBLISHED trong tuần được chọn | |
| Bộ lọc Từ ngày / Đến ngày / Cơ sở | state local + `listBranches` (doctor's branches) | |
| "Khung giờ còn chỗ" (lưới 30', "Còn N chỗ") | `getSlotAvailability?doctorId&fromDate&toDate` (PUBLIC, 1 query/tuần) | filter theo ngày đã chọn + branch; slot `remaining=0` → disabled "Đã kín" |
| Box xác nhận + "Tiếp tục đặt lịch →" | state local | deep-link `/patient/book?doctorId&date` (giữ hành vi test) |
| CTA "Chọn lịch khám" | state local | scroll/focus tới lưới khung giờ |

### Quyết định hiển thị (deviation có chủ đích so với mockup)

1. **Week strip badge:** mockup ghi "Còn slot" cho mọi ngày có lịch → theo spec §4
   ("lịch PUBLISHED ≠ còn slot"): ngày có slot thật → **"Còn slot"**; có lịch mà hết slot →
   **"Hết slot"**; không lịch → **"Không có lịch"**.
2. Box xác nhận hiện `khoảng giờ · Tên cơ sở` (bỏ phòng P.203).
3. Copy tĩnh giữ theo mockup: banner "Lịch PUBLISHED…", "Xác nhận lịch tức thì qua SMS / Email
   y tế" (marketing text, không phải data).

## States

- Doctor 404/error → `ErrorState` "Không tìm thấy thông tin bác sĩ" + Thử lại (giữ text hiện tại).
- Schedule/slot loading → `Skeleton`; empty → `EmptyState` (giữ text "Chưa có lịch khám…").
- Chưa chọn slot → box xác nhận + CTA "Tiếp tục đặt lịch" disabled; đã chọn → hiện giờ + enable.
- Responsive: ≥1024px 2 cột (8/4), <1024px 1 cột (sidebar xuống dưới), 390px không tràn.

## Implementation touchpoints

- `web/src/pages/public/DoctorDetailPage.tsx` — rebuild.
- `web/src/pages/public/PublicPages.css` — section profile/schedule/sidebar/slot grid.
- `web/src/api/endpoints/catalog.ts` — thêm `listDoctorSpecialties`, `listDoctorSchedules`.
- `web/src/api/endpoints/appointments.ts` — `getSlotAvailability` gửi `fromDate/toDate`
  (contract yêu cầu `date` không tồn tại → sửa cả booking, cùng thay 1 chỗ).
- `web/src/mocks/handlers.ts` + fixtures — handler `doctor-schedules`, `doctor-specialties`,
  sửa handler `slots/availability` đọc `fromDate/toDate` (fallback `date`), lịch mẫu Mon–Fri.
- `web/src/test/publicCatalog.test.tsx` — cập nhật assertion màn DoctorDetail
  (giữ heading `BS. CKII Nguyễn Minh An`; bỏ 2 assertion range provider + toggle "Theo ngày").

## Verification

typecheck · test (toàn bộ suite) · lint · build · screenshot 1440 + 390.
