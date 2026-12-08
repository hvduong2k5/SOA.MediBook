# Reception Counter Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Receptionist đặt lịch thay bệnh nhân đã xác minh tại `/reception/book`, tạo appointment `source: RECEPTION` với giữ chỗ nguyên tử, idempotency, cảnh báo trùng giờ và trạng thái khóa khi thiếu patientId.

**Architecture:** Trang mới 3 card đánh số dùng `StaffShell` + React Query; giữ chỗ qua `createSlotReservation`, xác nhận qua `createAppointment` (contract shape mới). API types/endpoints và MSW handler được căn lại theo `api-contract.yaml` trong cùng nhánh.

**Tech Stack:** React 19 + TypeScript, React Router, TanStack Query, MSW, Vitest + Testing Library.

**Spec:** `.opencode/plans/reception-counter-booking-design.md`

## Global Constraints

- Không thêm operation ngoài: 5 op appointment của #64 (bỏ `convertSlotReservation`) + `listSpecialties`, `listDoctors`, `listBranches` (PUBLIC).
- Payload đúng contract: `createSlotReservation {slotId, patientId}`; `createAppointment {slotId, patientId, reservationId?, source?, note?}`.
- Mọi POST giao dịch gửi `Idempotency-Key`; double submit không tạo 2 request.
- Lỗi map theo `code` (RFC 9457), không so message hiển thị.
- Cơ sở khóa theo `user.branchId`; không có control đổi cơ sở.
- UI tiếng Việt, ngày DD/MM/YYYY, giờ 24h; token màu hiện có (`#1D4ED8`, `#163A70`, `#F6F8FB`, `#E2E8F0`); control 8px, card 12px; max width 1200px.
- Không hardcode dữ liệu nghiệp vụ trong component; mock/fixtures là nguồn.
- Không log token/PII.

## Review Focus

- Bệnh nhân thuộc cơ sở khác lọt vào màn: panel phải cảnh báo và chặn xác nhận, server vẫn 403.
- Bấm "Xác nhận lịch" hai lần liên tiếp: chỉ một POST appointment.
- Slot vừa bị người khác đặt (409 `SLOT_ALREADY_BOOKED`): giữ chỗ phải bị xóa, slot refetch, không hiện thành công giả.
- Giữ chỗ hết hạn khi đang chờ xác nhận: countdown về 0, nút disable, thông báo rõ.
- Thiếu patientId (mở link trực tiếp): không request giữ chỗ/tạo lịch, nút xác nhận disable kèm lý do.

---

### Task 1: Booking helpers dùng chung

**Files:**
- Create: `web/src/lib/booking.ts`
- Test: `web/src/test/bookingHelpers.test.ts`
- Modify: `web/src/pages/patient/BookAppointmentPage.tsx` (xóa helper nội bộ, import từ lib)

**Interfaces:**
- Produces: `isValidSlot(slot?: SlotAvailabilityItem): slot is SlotAvailabilityItem`; `mapBookingError(err: unknown): string`; `durationMinutes(start?: string, end?: string): number | null`; `timeRangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean`; `ictDayRange(date: string): { from: string; to: string }`.

- [ ] **Step 1: Write the failing test**

```ts
// web/src/test/bookingHelpers.test.ts
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import { ictDayRange, isValidSlot, mapBookingError, timeRangesOverlap } from '@/lib/booking';

it('coi slot chỉ hợp lệ khi AVAILABLE và còn chỗ', () => {
  expect(isValidSlot({ slotId: 's', doctorId: 'd', branchId: 'b', date: '2026-12-02', startTime: '08:00', endTime: '08:30', remaining: 1, status: 'AVAILABLE' })).toBe(true);
  expect(isValidSlot({ slotId: 's', doctorId: 'd', branchId: 'b', date: '2026-12-02', startTime: '08:00', endTime: '08:30', remaining: 0, status: 'BOOKED' })).toBe(false);
});

it('phát hiện trùng giờ và chuyển ngày ICT sang khoảng UTC', () => {
  expect(timeRangesOverlap('08:00', '08:30', '08:15', '08:45')).toBe(true);
  expect(timeRangesOverlap('08:00', '08:30', '08:30', '09:00')).toBe(false);
  expect(ictDayRange('2026-12-02')).toEqual({ from: '2026-12-02T00:00:00.000Z', to: '2026-12-02T16:59:59.999Z' });
});

it('map lỗi booking theo code', () => {
  expect(mapBookingError(new ApiError({ status: 409, code: 'SLOT_ALREADY_BOOKED', message: 'x' } as never))).toContain('vừa được đặt');
  expect(mapBookingError(new Error('boom'))).toContain('lỗi kết nối');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/test/bookingHelpers.test.ts`
Expected: FAIL — không resolve `@/lib/booking`.

- [ ] **Step 3: Implement `web/src/lib/booking.ts`** với 5 export ở Interfaces (copy logic hiện có trong `BookAppointmentPage.tsx` dòng 42–82; `ictDayRange` format ở trên).

- [ ] **Step 4: Sửa `BookAppointmentPage.tsx`** import 3 helper từ `@/lib/booking`, xóa bản nội bộ; chạy `npx vitest run src/test/bookingWizard.test.tsx`.

- [ ] **Step 5: Commit** — `refactor(web): extract booking helpers`

---

### Task 2: Căn API + mock theo contract

**Files:**
- Modify: `web/src/api/types.ts` (`CreateSlotReservationRequest`, `CreateAppointmentRequest`, `SlotReservation`, `Appointment`)
- Modify: `web/src/api/endpoints/appointments.ts`
- Modify: `web/src/mocks/handlers.ts` (reserve 1366, convert 1416, appointment POST 1475, list 811)
- Modify: `web/src/pages/patient/BookAppointmentPage.tsx`
- Test: `web/src/test/bookingWizard.test.tsx` (phải pass), `web/src/test/receptionBooking.test.tsx` (payload assert ở Task 5)

**Interfaces:**
- Produces: `Appointment { id; appointmentCode?: string; source?: 'ONLINE' | 'RECEPTION'; … }`; `SlotReservation { reservationId; slotId; patientId; status: 'HELD'|'CONVERTED'|'EXPIRED'|'RELEASED'; reservedAt?: string; expiresAt: string; … }`; `CreateAppointmentRequest { slotId; patientId; reservationId?; source?; note? }`; `appointmentsApi.listAppointments({ patientId?; branchId?; from?; to?; status?; page?; pageSize? })`.

- [ ] **Step 1: Sửa types** đúng Interfaces; `Appointment` thêm optional `appointmentCode`, `source`.
- [ ] **Step 2: Sửa `appointments.ts`** — `createSlotReservation(body: CreateSlotReservationRequest, key)`; `createAppointment(body, key)` gửi header `Idempotency-Key`; `listAppointments` map `patientId/branchId/from/to/status/page/pageSize` (gửi `size` = pageSize, bỏ `page` khi 1). **Không đổi** `convertSlotReservation` (giữ body `{reason}` hiện tại, ngoài phạm vi #64).
- [ ] **Step 3: Sửa mock**: reserve lưu `patientId`, validate patient thuộc branch của receptionist (403 nếu khác), giữ idempotency `res:`; appointment POST: bắt buộc `slotId`+`patientId`, nếu có `reservationId` phải HELD + chưa hết hạn + đúng patient (409 `SLOT_NOT_AVAILABLE` — mã contract, không dùng `RESERVATION_EXPIRED` ở op này), scope branch 403, set `source` (mặc định ONLINE), sinh `appointmentCode = APT-YYYYMMDD-####`, cache `apt:<key>`; convert giữ nguyên.
- [ ] **Step 4: Sửa `BookAppointmentPage`** — reserve gửi `{slotId, patientId: user.patientId}`; convert giữ nguyên.
- [ ] **Step 5: Verify** — `npx tsc -b` + `npx vitest run src/test/bookingWizard.test.tsx src/test/appointmentsList.test.tsx`.
- [ ] **Step 6: Commit** — `fix(web): align reservation and appointment payloads with contract`

---

### Task 3: Route + nút vào màn từ trang bệnh nhân

**Files:**
- Modify: `web/src/app/router.tsx`, `web/src/pages/reception/ReceptionPatientsPage.tsx`
- Test: `web/src/test/receptionPatients.test.tsx`

**Interfaces:**
- Consumes: route state `{ patient: PatientProfile }` tại `/reception/book`.
- Produces: `<ReceptionBookingPage />` export từ `@/pages/reception/ReceptionBookingPage` (Task 4 tạo).

- [ ] **Step 1: Thêm test** vào `receptionPatients.test.tsx`: nút "Đặt lịch tại quầy" disabled trước checklist; sau khi tick 2 mục bấm nút → `screen.getByText('Đặt lịch tại quầy')` của route stub (thêm route stub `/reception/book` element `<div>Đặt lịch tại quầy</div>` trong test).
- [ ] **Step 2: Run** `npx vitest run src/test/receptionPatients.test.tsx` → FAIL (không có nút).
- [ ] **Step 3: Implement** nút trong panel xác minh (`disabled={!canCheckin}`, `onClick={() => navigate('/reception/book', { state: { patient: selectedPatient } })}`) và route `/reception/book` (guard RECEPTIONIST) trỏ tới `ReceptionBookingPage` (tạm stub component trong file mới, Task 4 hoàn thiện).
- [ ] **Step 4: Run** lại test → PASS.
- [ ] **Step 5: Commit** — `feat(web): add counter booking entry point`

---

### Task 4: Khung màn + panel bệnh nhân + cơ sở khóa + trạng thái thiếu patientId

**Files:**
- Create: `web/src/pages/reception/ReceptionBookingPage.tsx`
- Test: create `web/src/test/receptionBooking.test.tsx`

**Interfaces:**
- Consumes: `useLocation().state.patient`, `useAuth().user.branchId`, `catalogApi.listBranches`.
- Produces: `export function ReceptionBookingPage(): JSX.Element`; test helpers `renderBooking({ patient? })` trong test file.

- [ ] **Step 1: Viết test** (3 case): (a) có patient → hiện tên, mã bệnh nhân, badge "Đã xác minh", nút "Thay đổi bệnh nhân"; (b) không có control đổi cơ sở (`queryByLabelText('Cơ sở')` không phải combobox/select) và hiện tên cơ sở từ `user.branchId`; (c) không có state → hiện "Chưa thể tra cứu", nút "Xác nhận lịch" disabled, không có request POST nào (spy bằng `server.events` hoặc handler đếm).
- [ ] **Step 2: Run** `npx vitest run src/test/receptionBooking.test.tsx` → FAIL.
- [ ] **Step 3: Implement** khung 3 card, topbar (chip cơ sở + Realtime + avatar + Đăng xuất), breadcrumb, `PageHeader` action "+ Tạo lịch" (disabled), card 1/2/3 theo spec, trạng thái thiếu patientId.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): add reception booking shell and patient panel`

---

### Task 5: Chọn chuyên khoa/bác sĩ/ngày/slot + giữ chỗ + xác nhận + thành công

**Files:**
- Modify: `web/src/pages/reception/ReceptionBookingPage.tsx`
- Test: `web/src/test/receptionBooking.test.tsx`

**Interfaces:**
- Consumes: Task 1 helpers, Task 2 types/endpoints.
- Produces: hành vi giữ chỗ/xác nhận/thành công; test overrides MSW để đếm request + assert body.

- [ ] **Step 1: Thêm test**: chọn chuyên khoa → danh sách bác sĩ chỉ branch hiện tại; chọn bác sĩ + ngày → slot hiện, slot `remaining=0` disabled "Đã kín"; click slot → POST `/slot-reservations` body `{slotId, patientId}` + header `idempotency-key`, countdown "04:5x" hiện; click "Xác nhận lịch" → POST `/appointments` body `{slotId, patientId, reservationId, source:'RECEPTION'}` + header; thành công hiện "Mã lịch" = `appointmentCode`; click 2 lần chỉ 1 request; bấm "In phiếu" gọi `window.print` (spy) và sheet chứa mã.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** queries (`listSpecialties`, `listDoctors`, `getSlotAvailability`), state chọn, reserve mutation (key mới mỗi lần chọn slot), countdown interval, confirm mutation (key riêng, busy ref), card tóm tắt + success (`appointmentCode ?? id`) + print sheet; CTA điều phối dùng `appointment.id`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): implement slot hold and reception appointment creation`

---

### Task 6: Conflict, trùng giờ, ngoài cơ sở, lỗi

**Files:**
- Modify: `web/src/pages/reception/ReceptionBookingPage.tsx`
- Test: `web/src/test/receptionBooking.test.tsx`

- [ ] **Step 1: Thêm test**: (a) POST appointment 409 `SLOT_ALREADY_BOOKED` → thông báo, countdown mất, availability được gọi lại; (b) bệnh nhân có lịch trùng giờ (fixture sẵn) → `Alert` cảnh báo chứa "đã có lịch", nút xác nhận vẫn bật; (c) `listDoctors` trả bác sĩ branch khác → xác nhận bị 403 → lỗi "không có quyền", không hiện mã lịch.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** duplicate query `listAppointments` (một lần gọi, lọc client-side status `PENDING|CONFIRMED|CHECKED_IN|IN_PROGRESS`) + `timeRangesOverlap`, map lỗi `SLOT_ALREADY_BOOKED`/`SLOT_NOT_AVAILABLE`/`INVALID_STATE_TRANSITION`/`FORBIDDEN`/`VALIDATION_ERROR`/5xx, reset trạng thái.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): handle booking conflicts and duplicate warnings`

---

### Task 7: CSS 3 cột, responsive, print

**Files:**
- Modify: `web/src/pages/patient/PatientPages.css`
- Test: build + screenshot

- [ ] **Step 1: Thêm CSS** `.reception-booking-grid` (`280px 1fr 340px`), card số, chip giờ, summary, print sheet, breakpoint 1200/1024/390.
- [ ] **Step 2: Verify** `npm run build` + screenshot 1440 & 390 (`shot.mjs`), kiểm tra không tràn ngang.
- [ ] **Step 3: Commit** — `style(web): add counter booking layout and print styles`

---

### Task 8: Verify toàn bộ + tài liệu issue/PR

- [ ] **Step 1:** `npm run test`, `npm run typecheck`, `npm run lint`, `npm run build` — ghi lại số liệu.
- [ ] **Step 2:** Tick checklist issue #64 (5 mục "Việc cần làm" + 3 acceptance) kèm ghi chú deviation (#157, bỏ CCCD/phòng, 3 op catalog).
- [ ] **Step 3:** Push nhánh, tạo PR base `dev`, body có "Closes #64", assign `hvduong2k5`, mô tả deviation + test evidence. Không merge.
