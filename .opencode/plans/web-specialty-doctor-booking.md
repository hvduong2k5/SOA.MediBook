# Build plan — làm lại giao diện Chuyên khoa / Bác sĩ / Đặt lịch khám

Branch: `fix/web-specialty-doctor-booking` (tạo từ `dev`) · PR base: `dev`

## Mốc

- [x] M1 — Chuẩn bị component dùng lại
  - [x] `MonthCalendar` (lưới Thứ 2 → CN, nav tháng, chặn ngày quá khứ, `aria-pressed`, legend)
  - [x] `Pagination` (trang trước/sau, số trang, `aria-current`, tóm tắt)
  - [x] `SpecialtyIcon` (icon SVG map theo code/tên chuyên khoa)
  - [x] Export qua `web/src/components/index.ts`
- [x] M2 — Trang Chuyên khoa (`SpecialtiesPage.tsx` + `PublicPages.css`)
  - [x] Breadcrumb, hero, filter card (search icon, pill ACTIVE, tìm kiếm, xóa bộ lọc, sort URL)
  - [x] Card grid + pagination + banner hỗ trợ
- [x] M3 — Trang Bác sĩ (`DoctorsPage.tsx`)
  - [x] Hero + filter keyword/specialty/branch (giữ deep-link params)
  - [x] Card bác sĩ (avatar initials, chip trạng thái, tag chuyên khoa, bio, meta)
  - [x] Pagination 6/trang + banner hỗ trợ
- [x] M4 — Đặt lịch khám (`BookAppointmentPage.tsx` + `PatientPages.css`)
  - [x] Bước 3: context bar, `MonthCalendar` + cột slot + hướng dẫn + quay lại
  - [x] Tóm tắt: bác sĩ/chip, ngày & giờ, cơ sở + địa chỉ (`listBranches`), slot chip, timer, giá, CTA, idempotency note
- [x] M5 — Chặn lỗi luồng slot
  - [x] Handler chọn slot stable + chặn double-invocation (`slotsRef`, `selectedSlotIdRef`, `reserveBusyRef`)
  - [x] Validate data slot (`isValidSlot`) trước khi chọn/gửi giữ chỗ
  - [x] `canConfirmBooking`: chỉ cho bấm xác nhận khi còn thời gian giữ chỗ
- [x] M6 — Kiểm chứng
  - [x] Cập nhật test ngày trên lịch + nút `/Quay lại/`
  - [x] typecheck / test 53 / lint 0 error / build 0
  - [x] Screenshot 1440 & 390 (specialties, doctors, book step 3, book step 4)
  - [x] Push + PR base `dev`

## Ranh giới
- Không sửa contract; không thêm field ngoài `Specialty` / `Doctor` / `Branch`.
- OUT scope (F004, F007/F008, F039, F098–F105, F112) không đụng tới.
