# Design — Screen 3.11: Đặt lịch tại quầy (F034, F032/F035–F036)

Ngày: 01/12/2026 · Branch dự kiến: `feat/web-reception-counter-booking` từ `dev` · PR base: `dev`
Tham chiếu: issue #64, mockup PNG (3 cột) + 3 ảnh Stitch "CLINIC APPOINTMENT" (tra cứu bệnh nhân,
trạng thái INTEGRATION PENDING, đặt lịch tại quầy có bước bị khóa), `ui-screens.md` §3.11,
`demo-scope.md` (F034 = SHOULD), issue #157 (listPatients/getPatient chưa có trong OpenAPI).

## Intent & why

Receptionist đặt lịch **thay** bệnh nhân đã xác minh. Hiện app chưa có đường nào: `/reception/patients`
chỉ tra cứu + xác minh + đẩy vào hàng đợi; luồng đặt lịch duy nhất là patient self-book
(`/patient/book`). Cần màn 3 cột: bệnh nhân đã xác minh → chọn cơ sở/chuyên khoa/bác sĩ/ngày/slot →
giữ chỗ đếm ngược → xác nhận tạo appointment `source: RECEPTION`, cơ sở khóa theo scope.

## Goals

- Route `/reception/book` (guard `RECEPTIONIST`), layout 3 cột đúng mockup, responsive 1200/1024/390.
- Bệnh nhân truyền từ `/reception/patients` qua router state (nút "Đặt lịch tại quầy" trong panel
  xác minh), không gọi thêm op bệnh nhân nào.
- Cơ sở khóa = `user.branchId`; không có bộ chọn cơ sở (issue yêu cầu khóa, mockup ghi "SCOPED").
- Giữ chỗ nguyên tử (`createSlotReservation`) → đếm ngược 05:00 → `createAppointment` với
  `source: RECEPTION`, `Idempotency-Key`, chặn double submit.
- Cảnh báo trùng giờ (không chặn) qua `listAppointments`; xử lý 409 slot conflict.
- Sau khi tạo: mã lịch + in phiếu + CTA sang bảng điều phối.
- Đủ state loading/empty/error/disabled; a11y cơ bản.

## Non-goals / anti-goals

- Không thêm field ngoài dữ liệu có thật: **bỏ "CCCD: ****-****-1234"** (`PatientProfile` không có
  `identityNumber`), **bỏ "Phòng P.203"** (không có API tên phòng), **bỏ "Ca 1"** (không có model ca
  trong contract). Không thêm field vào contract cho tiện hiển thị.
- Không dùng `convertSlotReservation` cho màn này: contract không có body nên không set được
  `source`/`patientId` → trượt acceptance "source RECEPTION" và đặt hộ. Giữ convert cho luồng patient.
  PR này **không sửa** `convertSlotReservation`/`BookAppointmentPage` phần convert (kể cả body
  `{reason}` đang lệch contract) — ngoài phạm vi #64, đã ghi ở #129; chỉ sửa reserve (thêm `patientId`)
  vì type bắt buộc.
- Không đại tu shape `SlotAvailabilityItem`/`Appointment` toàn app (đã ghi ở #129); chỉ thêm field
  **optional** cần cho màn này (`appointmentCode`, `source`).
- Không làm màn check-in (F043–F048): CTA trỏ `/reception/queue`, hiện là placeholder.
- Không đổi quyền/scope, không thêm SSE topic; realtime chỉ là badge + refetch khi `lastSyncAt` đổi.

## Constraints

- `agent.md` §4–§6: lỗi RFC 9457 map theo `code`; `Idempotency-Key` cho POST giao dịch; Receptionist
  BRANCH phải được server enforce, UI không phải chốt duy nhất; mock phải khớp contract.
- Contract (nguồn sự thật) cho các op liên quan:
  - `createSlotReservation` body `{ slotId, patientId }` (không có doctorId/date).
  - `createAppointment` body `{ slotId, patientId, reservationId?, source?, note? }`.
  - `SlotReservation` trả `{ reservationId, slotId, patientId, status, reservedAt, expiresAt, … }`
    — **không** có doctorId/date/startTime/endTime.
  - `Appointment` có `appointmentCode`, `slotId`, `source`, `scheduledAt`.
  - `listAppointments` filter `patientId`, `branchId`, `from`, `to`, `status`, `page/size`.
- Web hiện lệch contract (sẽ sửa trong PR này, không hack quanh nó):
  - `CreateSlotReservationRequest` = `{slotId, doctorId, date}` → `{slotId, patientId}`.
  - `CreateAppointmentRequest` = `{doctorId, branchId, scheduledDate, startTime, endTime, reason}`
    → `{slotId, patientId, reservationId?, source?, note?}`.
  - `SlotReservation` web = `{…, doctorId, date, startTime, endTime}` → theo contract.
  - `Appointment` web thiếu `appointmentCode`/`source` → thêm optional.
  - `listAppointments` params thiếu `patientId/branchId/from/to` → thêm.
- Op ngoài danh sách 6 của issue (nêu rõ để review): `listSpecialties`, `listDoctors`, `listBranches`
  — PUBLIC, read-only, đã có sẵn client. Không thể chọn chuyên khoa/bác sĩ/tên cơ sở nếu thiếu chúng,
  và hardcode ID bị `agent.md` cấm. `convertSlotReservation`/`getAppointment` không dùng ở màn này.

## Approaches (đã cân nhắc)

| | Cách | Kết quả |
|---|---|---|
| **A (chọn)** | Giữ chỗ khi chọn slot → `createAppointment({slotId, patientId, reservationId, source:'RECEPTION'})` | Đúng contract + acceptance, có countdown thật, một đường tạo duy nhất |
| B | Giữ chỗ → `convertSlotReservation(reservationId)` | Không body ⇒ mất `source: RECEPTION` và patient do principal quyết → trượt acceptance |
| C | Gọi thẳng `createAppointment` không reservation | Mất "giữ chỗ nguyên tử" + countdown mockup; hai tab có thể tranh slot |

→ **Chọn A.** Bệnh nhân vào màn bằng router state (phương án 1 đã chốt với human partner):
đúng 6 op, không phụ thuộc `getPatient/listPatients`; thiếu state thì quay về `/reception/patients`.

## Quyết định triển khai

1. **Route**: thêm `/reception/book` vào `web/src/app/router.tsx`, bọc `RouteGuard roles={['RECEPTIONIST']}`.
   Không thêm nav item (màn cần ngữ cảnh bệnh nhân); entry duy nhất từ `/reception/patients`.
2. **Lối vào**: `ReceptionPatientsPage` thêm nút "Đặt lịch tại quầy" cạnh "Tiếp nhận vào hàng đợi",
   enable khi đã tick đủ checklist xác minh (cùng điều kiện `canCheckin`), `navigate('/reception/book',
   { state: { patient: selectedPatient } })`.
3. **Thiếu patient state** (F5/mở link trực tiếp): **không redirect**, giữ nguyên màn và render
   trạng thái khóa giống ảnh tham khảo: card "1. Bệnh nhân" ghi "Chưa thể tra cứu — cần patientId từ
   màn tra cứu bệnh nhân", card "2." disabled, card "3." có dòng "Không thể xác nhận khi thiếu
   patientId", nút "Xác nhận lịch" disabled, kèm CTA "Quay lại danh sách bệnh nhân". Không gọi
   `createSlotReservation`/`createAppointment` khi thiếu patientId. Lý do: OpenAPI **chưa có**
   `listPatients`/`getPatient` (gap theo dõi ở #157) nên màn này không tự đi tra cứu.
   Khi có patient state (đi từ `/reception/patients`) thì mọi bước bật bình thường.
4. **Cơ sở**: `listBranches({page:1,pageSize:50})` → tên theo `user.branchId`; fallback "Cơ sở được
   phân công". Field readonly + chip "SCOPED" + khoá 🔒; không render `<select>` cơ sở (không có
   đường đổi). `user.branchId` rỗng → chặn form + Alert "Tài khoản chưa được gán cơ sở".
5. **Chuyên khoa**: `listSpecialties({page:1,pageSize:50})`, filter `ACTIVE`; chọn chuyên khoa reset bác sĩ + slot.
6. **Bác sĩ**: `listDoctors({page:1,pageSize:50,specialtyId,branchId:user.branchId})`, filter `ACTIVE`;
   đổi bác sĩ reset ngày/slot/giữ chỗ.
7. **Ngày**: `DatePicker` min = hôm nay, **mặc định trống** (placeholder DD/MM/YYYY như ảnh tham khảo);
   chưa chọn ngày thì card 3 ghi "Chưa chọn", chưa gọi availability. Đổi ngày reset slot + giữ chỗ.
8. **Slot**: `getSlotAvailability({doctorId, fromDate:date, toDate:date, branchId:user.branchId})`.
   `status !== 'AVAILABLE' || remaining <= 0` → chip disabled "Đã kín". Năng lực tiếp nhận: `remaining`
   của slot đang chọn; chưa chọn → tổng `remaining` trong ngày, câu "Còn N chỗ trong khung giờ đã chọn".
9. **Giữ chỗ**: click slot → `createSlotReservation({slotId, patientId}, key)`; key mới mỗi lần chọn
   slot; thành công → lưu `reservation` + countdown từ `expiresAt`; hết hạn → clear + thông báo +
   refetch slot. Chọn slot khác khi đang giữ: giữ chỗ mới thay thế; reservation cũ hết hạn tự nhiên.
   **Không** gọi `releaseSlotReservation` (ngoài 6 op của issue; mock không trừ capacity khi giữ chỗ
   nên demo không bị kẹt) — ghi follow-up cho backend thật.
10. **Xác nhận**: `createAppointment({slotId, patientId, reservationId, source:'RECEPTION'}, key)` với
    key riêng (xoay sau mỗi lần lỗi/kết thúc); chặn double submit bằng ref busy + `isPending`;
    chỉ enable khi reservation `HELD` và còn thời gian.
11. **Cảnh báo trùng giờ**: khi có patient + ngày, gọi **một** `listAppointments({patientId,
    branchId:user.branchId, from:'<date>T00:00:00.000Z', to:'<date>T16:59:59.999Z', pageSize:50})`
    (ICT day), lọc client-side status active = `PENDING|CONFIRMED|CHECKED_IN|IN_PROGRESS` (bỏ
    CANCELLED/COMPLETED/EXPIRED/NO_SHOW) và overlap giờ với slot đang chọn (hoặc cả ngày nếu chưa chọn
    slot). Hiện `Alert` warning, **không chặn** xác nhận. Contract filter `status` là single-value nên
    không gọi nhiều lần.
12. **Thành công**: thay card tóm tắt bằng card thành công: "Đã tạo lịch hẹn", `Mã lịch:
    appointmentCode` (fallback `id`), giờ/BS/cơ sở, nút "In phiếu" (`window.print()` + print sheet ẩn),
    CTA "Sang bảng điều phối" → `/reception/queue?appointmentId=…&patientId=…`, nút "Đặt lịch khác"
    (giữ bệnh nhân, reset chuyên khoa/bác sĩ/ngày/slot).
13. **Header "Tạo lịch"** (PageHeader `actions`) dùng chung handler với "Xác nhận lịch", disable cùng
    điều kiện — đúng mockup nhưng không tạo đường thứ hai khác hành vi.
14. **Lỗi** (map theo `code`, không so message): `SLOT_ALREADY_BOOKED` → "Khung giờ vừa được đặt…" +
    clear giữ chỗ + refetch; `SLOT_NOT_AVAILABLE` / `INVALID_STATE_TRANSITION` (giữ chỗ hết hạn/không
    còn HELD — đây là mã contract, không tự thêm `RESERVATION_EXPIRED` cho luồng mới) → chọn lại giờ;
    `IDEMPOTENCY_KEY_REUSED` → xoay key + thử lại; `FORBIDDEN` → "Bạn không có quyền đặt lịch tại cơ sở
    này."; `VALIDATION_ERROR`/422 → message server; 5xx/network → thử lại; 401 → `/login`.
15. **Branch guard UI**: `patient.branchId` khác `user.branchId` → Alert danger + disable form (server
    403 vẫn là chốt cuối).

## Bố cục theo ảnh tham khảo (CLINIC APPOINTMENT)

- Topbar phải: chip "Cơ sở: <tên cơ sở>" (icon toà nhà) + `RealtimeConnectionBadge` + avatar chữ
  viết tắt + "Đăng xuất" — đặt trong `StaffShell.topbarRight`; bỏ `contextLabel` trùng lặp.
- Breadcrumb "Tiếp nhận / Đặt lịch tại quầy"; tiêu đề trang "Đặt lịch tại quầy"; action phải trên
  `PageHeader` là nút outline "+ Tạo lịch".
- Nội dung là 3 card đánh số: **1. Bệnh nhân** (280px) · **2. Chọn dịch vụ và thời gian** (1fr) ·
  **3. Xác nhận** (340px). Mỗi card có tiêu đề "N. …" cỡ lớn, viền mảnh, không header nền màu.
- Card 2 theo thứ tự: Cơ sở (readonly + chip SCOPED) → Chuyên khoa → Bác sĩ → Ngày khám →
  "Khung giờ còn chỗ" (chip 2 cột: giờ + "Còn N chỗ", chip hết chỗ disabled "Đã kín").
- Card 3 "Tóm tắt lịch hẹn": các dòng label/value (Bệnh nhân, Cơ sở, Bác sĩ, Ngày khám, Khung giờ),
  giá trị chưa có hiển thị "Chưa chọn"; dòng ghi chú có icon ⓘ nêu lý do nút bị disable; nút primary
  full-width "Xác nhận lịch"; khi đang giữ chỗ hiện countdown mm:ss và nhãn "Tạm giữ nguyên tử".
- Card 1: avatar + tên + badge "Đã xác minh", các dòng Mã bệnh nhân / Ngày sinh / Giới tính /
  Số điện thoại / Địa chỉ / Cơ sở xử lý, nút outline "Thay đổi bệnh nhân".

## Data mapping

| Khu vực mockup | Nguồn | Ghi chú |
|---|---|---|
| Header: cơ sở + "SCOPED" | `user.branchId` + `listBranches` | không có select; fallback text nếu không resolve |
| Panel bệnh nhân: tên, mã, ngày sinh, giới tính, SĐT, địa chỉ, "Đã xác minh" | router state từ `listPatients` ở `/reception/patients` | **bỏ CCCD** (không có field) |
| Chuyên khoa | `listSpecialties` | filter ACTIVE |
| Bác sĩ | `listDoctors` + `branchId` | filter ACTIVE, theo chuyên khoa |
| Ngày khám | state + `DatePicker` | bắt buộc chọn, min = hôm nay |
| Khung giờ chips + "Còn N chỗ"/"Đã kín" | `getSlotAvailability` | `remaining` |
| "Năng lực tiếp nhận" | slot.remaining (chọn) / tổng ngày | không phải field contract, tính từ slot |
| Tóm tắt: dịch vụ, thời gian, BS | state + catalog | **bỏ phòng**, dịch vụ = tên chuyên khoa |
| "Người đặt: RECEPTION" | payload gửi đi | không phải field hiển thị từ server |
| "Tạm giữ nguyên tử" + 04:59 | `reservation.expiresAt` | countdown client, format mm:ss |
| Trùng giờ | `listAppointments` | chỉ cảnh báo |

## States & responsive

- Thiếu patientId → card 1 khóa ("Chưa thể tra cứu"), card 2 disabled, card 3 ghi "Không thể xác nhận
  khi thiếu patientId", CTA quay lại danh sách; không request giữ chỗ/tạo lịch.
- Query loading → `Skeleton` trong select/chips; empty chuyên khoa/bác sĩ → "Chưa có dữ liệu tại cơ sở".
- Slot: chưa chọn BS/ngày → `EmptyState` "Chọn bác sĩ và ngày để xem khung giờ"; lỗi → `ErrorState`
  + "Thử lại" (refetch); không slot → "Chưa có khung giờ trong ngày".
- Chưa giữ chỗ → tóm tắt trống + nút disable kèm lý do (`aria-describedby`); đang giữ → countdown,
  cảnh báo khi < 60s (`tone=warning`).
- ≥1200px: 3 cột `280px | 1fr | 340px`; 1024–1199px: 2 cột (bệnh nhân lên trên); <1024px: 1 cột;
  390px không tràn ngang, chips wrap.
- Print: `@media print` chỉ hiện `.reception-print-sheet`.

## Touchpoints (files)

- `web/src/api/types.ts` — sửa 3 type + thêm optional `appointmentCode`, `source`; `SlotReservation` theo contract.
- `web/src/api/endpoints/appointments.ts` — body mới cho reserve/appointment; params `listAppointments`;
  bỏ body khỏi `convertSlotReservation`.
- `web/src/pages/patient/BookAppointmentPage.tsx` — gọi reserve với `patientId` (bắt buộc sau khi đổi
  type), convert không body.
- `web/src/pages/reception/ReceptionBookingPage.tsx` — màn mới.
- `web/src/pages/reception/ReceptionPatientsPage.tsx` — nút "Đặt lịch tại quầy".
- `web/src/pages/patient/PatientPages.css` — section `.reception-booking-*` + print styles.
- `web/src/app/router.tsx` — route mới.
- `web/src/lib/booking.ts` — tách `isValidSlot`, `mapBookingError`, `durationMinutes`, `timeRangesOverlap`
  dùng chung cho 2 trang.
- `web/src/mocks/handlers.ts` + `fixtures/*` — reserve nhận `patientId`, kiểm tra scope; appointment POST
  theo contract (validate reservation HELD/chưa hết hạn, scope branch, `appointmentCode`, `source`,
  idempotency `apt:<key>`, set reservation CONVERTED); `listAppointments` filter `patientId/branchId/from/to`;
  mock convert lấy patient từ reservation.

## Tests (vitest + MSW)

1. `/reception/patients`: nút "Đặt lịch tại quầy" disable trước checklist, điều hướng kèm state sau khi tick.
2. Thiếu patient state → hiện trạng thái khóa (card 1 "Chưa thể tra cứu", nút xác nhận disabled, ghi chú
   thiếu patientId), **không** gửi request giữ chỗ/tạo lịch; CTA "Quay lại danh sách bệnh nhân" điều hướng.
3. Render panel bệnh nhân, cơ sở khóa (không có control đổi cơ sở), bác sĩ chỉ thuộc branch.
4. Chọn slot → POST body đúng `{slotId, patientId}` + có `Idempotency-Key`; countdown hiển thị.
5. Xác nhận → POST body đúng `{slotId, patientId, reservationId, source:'RECEPTION'}`; hiện `appointmentCode`.
6. Double-click "Xác nhận lịch" → chỉ 1 request POST appointment.
7. 409 `SLOT_ALREADY_BOOKED` khi confirm → thông báo, clear giữ chỗ, refetch slot.
8. Bệnh nhân đã có lịch trùng giờ → Alert cảnh báo; vẫn cho xác nhận.
9. Bác sĩ ngoài branch (override `listDoctors`) → submit bị 403 → lỗi, không hiện thành công.
10. "In phiếu" gọi `window.print` và sheet chứa mã lịch.

## Verification

`npm run test` · `npm run typecheck` · `npm run lint` · `npm run build` · screenshot 1440 và 390
(loading, empty, chọn slot, countdown, success). Mock server chạy bằng `npm run dev -- --port 5199`.

## Gaps / follow-up (không sửa trong PR này)

- Shape `SlotAvailabilityItem` (web flat) vs `SlotAvailability{ slots: [] }` trong contract, và contract chỉ
  trả slot còn chỗ ⇒ trạng thái "Đã kín" không có nguồn thật trên backend — đã ghi ở **#129**.
- OpenAPI **chưa có** `listPatients`/`getPatient`/`createPatient` (chỉ có `registerPatient`) ⇒ nguồn
  bệnh nhân của màn này là router state từ `/reception/patients`, nơi đang chạy trên mock; contract
  gap theo dõi ở **#157**. Màn đặt lịch không tự gọi API bệnh nhân và không giả lập tra cứu.
- `ReceptionPatientsPage` đang hardcode "Cơ sở: Đà Nẵng" thay vì `user.branchId` — đề xuất follow-up
  riêng (màn mới dùng đúng scope; không sửa file cũ ngoài phần thêm nút). Không đổi trạng thái
  INTEGRATION PENDING của màn tra cứu (#63 đã ship trên mock) trong PR này.
- `appointmentCode`/`source` trên web `Appointment` là optional; các màn khác chưa dùng.
