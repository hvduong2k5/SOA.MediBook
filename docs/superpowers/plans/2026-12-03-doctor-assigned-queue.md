# Doctor Assigned Queue (#69) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thay `/doctor/queue` placeholder bằng màn bác sĩ thấy chỉ phiếu ASSIGNED của mình, gọi lượt tiếp theo, start/complete, đổi trạng thái làm việc, cập nhật realtime.

**Architecture:** Page-local component + CSS theo pattern `ReceptionQueueBoardPage`. Dùng `queueApi` mở rộng 7 method; mọi query key bắt đầu `['queue-tickets', …]` để kế thừa SSE invalidate/reconnect refetch; thứ tự do server, dùng `mergeQueueOrdered` (không tự sort). Backend là chốt quyết định call-next; UI chỉ gọi API và map lỗi theo `code`.

**Tech Stack:** React 18, TanStack Query v5, MSW, Vitest + Testing Library, CSS BEM page-local.

**Spec:** `.opencode/plans/2026-12-03-doctor-assigned-queue-design.md`

## Global Constraints

- Mọi query key phải bắt đầu `['queue-tickets', …]` (SSE `EVENT_TOPIC_MAP` invalidate theo prefix).
- Không tự tính `position` hay tự sort client; dùng `mergeQueueOrdered` cho `WAITING` + `LATE`.
- Không gửi `Idempotency-Key` (cả 10 operation `x-idempotency-required: false`).
- Map lỗi theo `ApiError.code`, không so sánh message hiển thị.
- Không log PII/token; tên bệnh nhân che bớt (`Nguyễn Minh A.`).
- Không hiển thị phiếu bác sĩ khác; lọc `doctorId = user.doctorId`.
- 429 → `Retry-After` / `X-RateLimit-*`; 401/403 theo rule chung; 409 state → cảnh báo + refetch.
- Không Tailwind; CSS page-local, BEM `.dqb__*`; responsive ≤1024px.
- Không commit file build/test-output; chỉ file nguồn + spec/plan.

## Review Focus

1. **Doctor không có `doctorId`** (fixture thiếu) → page báo lỗi scope, không hiển thị phiếu bác sĩ khác. Test: render với doctor demo thiếu doctorId → `ErrorState`.
2. **Doctor đang giữ ticket CALLED/IN_PROGRESS mà bấm call-next** → backend 409 `QUEUE_ORDER_CONFLICT`, UI báo đúng, không tự gọi ticket không phải đầu. Test: mock 409 → banner + giữ snapshot.
3. **`complete` xong mà status card không về AVAILABLE** → test assert state chip sau mutation.
4. **Reconnect giữ ticket COMPLETED** → test simulate invalidate → ticket COMPLETED không nằm nhóm chờ/khám.
5. **Thiếu permission `queue.call/start/complete`** → ẩn/disable nút, server vẫn chốt. Test: user thiếu permission → không render nút.

---

### Task 1: API client + types + fixtures/handlers (nền tảng)

**Files:**
- Modify: `web/src/api/types.ts` (thêm 5 type)
- Modify: `web/src/api/endpoints/queue.ts` (7 method)
- Modify: `web/src/mocks/fixtures/auth.ts` (3 permission cho doctor.demo)
- Modify: `web/src/mocks/fixtures/queueBoard.ts` (helper reset status + exported id)
- Modify: `web/src/mocks/handlers.ts` (7 handler)
- Test: `web/src/test/doctorQueueContract.test.tsx`

**Interfaces:**
- Consumes: `apiClient`, `DataEnvelope`, `PaginatedResponse`, fixture IDs.
- Produces: `queueApi.callNextQueueTicket(roomId?)`, `callQueueTicket(id)`, `startQueueTicket(id)`, `completeQueueTicket(id)`, `listQueueEvents(id)`, `listQueueAssignments(id)`, `setDoctorOperationalStatus(doctorId, body)`; types `QueueTicketEvent`, `QueueAssignment`, `SetDoctorOperationalStatusRequest`, `CallNextQueueTicketRequest`.

- [ ] **Step 1: Thêm types vào `api/types.ts`**

```ts
export interface CallNextQueueTicketRequest { roomId?: string }
export interface SetDoctorOperationalStatusRequest {
  state: DoctorOperationalState;
  roomId?: string;
  note?: string;
}
export interface QueueTicketEvent {
  queueEventId: string;
  queueTicketId: string;
  eventType: string;
  fromStatus?: QueueTicketStatus;
  toStatus?: QueueTicketStatus;
  actorUserId?: string;
  reason?: string;
  occurredAt: string;
}
export interface QueueAssignment {
  assignmentId: string;
  doctorId: string;
  roomId?: string;
  assignedByUserId?: string;
  assignedAt: string;
  unassignedAt?: string;
  reason?: string;
}
```
`DoctorOperationalState` đã có (line 95).

- [ ] **Step 2: Thêm 7 method vào `queueApi` (`api/endpoints/queue.ts`)**

Signatures (body dùng `{}` khi không có payload):
```ts
callNextQueueTicket(payload?: CallNextQueueTicketRequest): Promise<DataEnvelope<QueueTicket>>   // POST /api/v1/queue-tickets/call-next
callQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>>                     // POST /api/v1/queue-tickets/{id}/call
startQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>>                    // POST .../start
completeQueueTicket(queueTicketId: string): Promise<DataEnvelope<QueueTicket>>                 // POST .../complete
listQueueEvents(queueTicketId: string): Promise<DataEnvelope<QueueTicketEvent[]>>              // GET .../events
listQueueAssignments(queueTicketId: string): Promise<DataEnvelope<QueueAssignment[]>>          // GET .../assignments
setDoctorOperationalStatus(doctorId: string, payload: SetDoctorOperationalStatusRequest): Promise<DataEnvelope<DoctorOperationalStatus>> // PUT /api/v1/doctors/{id}/operational-status
```
Dùng `encodeURIComponent` cho id. Không truyền `idempotencyKey`.

- [ ] **Step 3: Bổ sung permission + fixture state**

Trong `mocks/fixtures/auth.ts`, thêm vào `permissions` của `doctor.demo@medibook.local`: `'queue.call'`, `'queue.start'`, `'queue.complete'`.
Trong `mocks/fixtures/queueBoard.ts`: export `QUEUE_BOARD_TICKET_A012_ID`, `QUEUE_BOARD_TICKET_A010_ID`, `QUEUE_BOARD_TICKET_A008_ID`, `QUEUE_BOARD_TICKET_A006_ID` (trỏ vào 4 id đã có) và `resetDoctorStatusFixture()` đưa `mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID]` về `AVAILABLE`, `currentQueueTicketId: null`.

- [ ] **Step 4: Thêm MSW handlers trong `mocks/handlers.ts`**

Dùng chung `problemResponse`, `findQueueTicket`, `canReceptionistTouchTicket`. Quy tắc:
- `POST /call-next`: Doctor scope ASSIGNED; nếu doctor có ticket `CALLED` hoặc `IN_PROGRESS` → 409 `QUEUE_ORDER_CONFLICT`; nếu status `OFFLINE`/`ON_BREAK` → 409 `INVALID_STATE_TRANSITION`; chọn ticket `WAITING`/`LATE` đầu tiên theo `compareQueueTickets` của doctor → set `CALLED`, trả `{data}`.
- `POST /:id/call`, `/start`, `/complete`: kiểm tra scope + state transition (`WAITING|LATE → CALLED`, `CALLED → IN_PROGRESS`, `IN_PROGRESS → COMPLETED`), sai → 409 `INVALID_STATE_TRANSITION`; update fixture; `/complete` set `mockDoctorStatuses[doctor].state = AVAILABLE`, `currentQueueTicketId = null`.
- `GET /:id/events`, `/:id/assignments`: `{data: []}`.
- `PUT /doctors/:id/operational-status`: nếu payload `state !== BUSY` mà doctor đang giữ `CALLED`/`IN_PROGRESS` → 409 `INVALID_STATE_TRANSITION`; else update `mockDoctorStatuses`.
- Giữ nguyên handler `GET /queue-tickets` (đã lọc doctor + sort sẵn).

- [ ] **Step 5: Viết contract test failing rồi implement**

`doctorQueueContract.test.ts`: gọi trực tiếp `queueApi.callNextQueueTicket()` → assert `data.status === 'CALLED'`; gọi `startQueueTicket` trên ticket `CALLED` → `IN_PROGRESS`; gọi `completeQueueTicket` → `COMPLETED` + status doctor `AVAILABLE`; gọi `callNextQueueTicket` khi doctor giữ `IN_PROGRESS` → `expect(...).rejects.toMatchObject({ status: 409, code: 'QUEUE_ORDER_CONFLICT' })`. Chạy `npx vitest run src/test/doctorQueueContract.test.tsx` → PASS.

- [ ] **Step 6: Commit**

`git add ... && git commit -m "feat(queue): add doctor queue operations and mock handlers"`

---

### Task 2: Page model + page route/nav

**Files:**
- Create: `web/src/pages/doctor/doctorQueueModel.ts`
- Create: `web/src/pages/doctor/DoctorAssignedQueuePage.tsx`
- Create: `web/src/pages/doctor/DoctorAssignedQueuePage.css`
- Modify: `web/src/app/router.tsx:23,110-120`
- Test: `web/src/test/doctorQueueModel.test.ts`

**Interfaces:**
- Consumes: `mergeQueueOrdered`, `todayYmd`, `formatCheckInTime`, `priorityLabel`, `fallbackPatientName` từ `@/pages/reception/queueBoardModel`; `queueApi`, `patientsApi`, `catalogApi` từ Task 1.
- Produces: `splitDoctorQueue(tickets: QueueTicket[]): { waiting: QueueTicket[]; active: QueueTicket[]; completed: QueueTicket[]; next: QueueTicket | null }`; `maskPatientName(fullName: string): string`.

- [ ] **Step 1: Viết `doctorQueueModel.ts`**

`splitDoctorQueue` tách từ danh sách đã sort sẵn của server: `waiting` = `WAITING|LATE` (giữ nguyên thứ tự, **không sort**), `active` = `CALLED|IN_PROGRESS`, `completed` = `COMPLETED`; `next = waiting[0] ?? null`. `maskPatientName` → `"Nguyễn Minh A."` (giữ họ + tên đầu, che phần còn lại bằng `.`). Unit test model trong `doctorQueueModel.test.ts`: mixed WAITING/LATE theo thứ tự server → next đúng, không đảo.

- [ ] **Step 2: Wire route `/doctor/queue`**

Import `DoctorAssignedQueuePage` trong `router.tsx`; thay `RoleLandingPage` ở khối `path: '/doctor/queue'` bằng `<DoctorAssignedQueuePage />`, giữ `RouteGuard roles={['DOCTOR']}`. Nav "Hàng đợi khám" đã trỏ đúng (`roles.ts`), không sửa.

- [ ] **Step 3: Viết page skeleton + CSS**

Theo mockup §3.16: `StaffShell` (topbar `RealtimeConnectionBadge`), `PageHeader` breadcrumb. 4 khối: (1) status strip [tên BS, badge trạng thái, phòng, nút Tạm dừng nhận/Tiếp nhận], (2) card "Lượt tiếp theo" (mã phiếu to + badge + tên che + giờ check-in + badge ưu tiên + nút Gọi bệnh nhân / Bắt đầu khám tuỳ state), (3) bảng "Danh sách được phân công" 5 cột + badge "N phiếu" + ghi chú thuật toán, (4) banner lỗi. CSS `.dqb__*` responsive, token design có sẵn. Loading → `Skeleton`, empty → `EmptyState`, error → `ErrorState`.

- [ ] **Step 4: Chạy typecheck**

`npx tsc --noEmit` → PASS (không lỗi type).

- [ ] **Step 5: Commit**

`git commit -m "feat(doctor-queue): add assigned queue page and route"`

---

### Task 3: Data queries + work status toggle

**Files:**
- Modify: `web/src/pages/doctor/DoctorAssignedQueuePage.tsx`
- Test: `web/src/test/doctorAssignedQueue.test.tsx` (tiếp)

**Interfaces:**
- Consumes: `queueApi` (Task 1), page (Task 2), `useAuth`, `useQueryClient`.
- Produces: query keys `['queue-tickets','assigned',doctorId,date]`, `['queue-tickets','patients',branchId]`, `['queue-tickets','rooms',branchId]`, `['queue-tickets','doctor-status',doctorId]`.

- [ ] **Step 1: Thêm queries**

`useQuery` cho `listQueueTickets({ doctorId, date: todayYmd(), pageSize: 100 })` (enabled khi có doctorId); `patientsApi.listPatients({ branchId, pageSize: 100 })`; `catalogApi.listRooms({ branchId })`; `getDoctorOperationalStatus(doctorId)` (enabled khi có doctorId). `staleTime: 30_000`. Join tên bằng `patientId` → fallback `fallbackPatientName`, phòng từ `roomId`.

- [ ] **Step 2: Work status toggle**

`useMutation` gọi `setDoctorOperationalStatus(doctorId, { state: current === 'AVAILABLE' ? 'ON_BREAK' : 'AVAILABLE' })`; confirm trước khi gọi; `onSuccess` invalidate `['queue-tickets','doctor-status',doctorId]`. 409 `INVALID_STATE_TRANSITION` → `Alert` "Đang có lượt khám, chỉ chuyển sang BUSY" + refetch; disabled khi loading/không có permission `doctor.status.manage.self`.

- [ ] **Step 3: Test render + scope + status toggle**

Trong `doctorAssignedQueue.test.tsx`: (a) render doctor demo → thấy A012/A010/A008/A006, **không thấy A014/B099**; (b) chip trạng thái "Đang nhận bệnh"; bấm "Tạm dừng nhận" → gửi PUT state ON_BREAK, chip đổi; (c) doctor thiếu doctorId → `ErrorState`. Chạy → PASS.

- [ ] **Step 4: Commit**

---

### Task 4: Call-next / start / complete mutations + error handling

**Files:**
- Modify: `web/src/pages/doctor/DoctorAssignedQueuePage.tsx`
- Test: `web/src/test/doctorAssignedQueue.test.tsx`

**Interfaces:**
- Consumes: `queueApi` (Task 1), `splitDoctorQueue` (Task 2), `ApiError`.
- Produces: 3 mutation handlers + `mapQueueActionError(code, status): string`.

- [ ] **Step 1: Viết `mapQueueActionError`**

Map: `QUEUE_ORDER_CONFLICT` → "Không còn lượt phù hợp hoặc bác sĩ đang bận."; `INVALID_STATE_TRANSITION` → "Lượt này không ở trạng thái cho phép."; `FORBIDDEN` → "Bạn không có quyền với lượt này."; `VALIDATION_ERROR` → "Dữ liệu không hợp lệ."; mặc định → "Hệ thống tạm thời không khả dụng."; 429 → `Quá nhiều yêu cầu, thử lại sau ${seconds} giây.` (đọc `retry-after`, fallback 5).

- [ ] **Step 2: 3 mutation + confirm + disable**

- Gọi bệnh nhân (next card): `callNextQueueTicket({ roomId: status.roomId ?? undefined })`; confirm; 409 → Alert + refetch.
- Bắt đầu khám: chỉ render khi `active` có ticket `CALLED` (hoặc next vừa CALLED); gọi `startQueueTicket(id)`; confirm.
- Hoàn tất: chỉ render khi có ticket `IN_PROGRESS`; gọi `completeQueueTicket(id)`; confirm; `onSuccess` invalidate `['queue-tickets']` + `['queue-tickets','doctor-status',doctorId]`.
- Disable nút khi sai state / đang loading.

- [ ] **Step 3: Test 3 flows + 409 + complete→AVAILABLE**

- (a) bấm "Gọi bệnh nhân" → POST call-next, A012 → CALLED, card cập nhật; (b) mock 409 `QUEUE_ORDER_CONFLICT` → banner đúng, không crash; (c) bấm "Bắt đầu khám" trên A010 → POST start; (d) bấm "Hoàn tất" trên A008 → POST complete, chip status về AVAILABLE, A008 chuyển nhóm "đã xong"; (e) user thiếu `queue.call` → không render nút Gọi. Chạy → PASS.

- [ ] **Step 4: Commit**

---

### Task 5: Realtime + reconnect + final verification

**Files:**
- Modify: `web/src/test/doctorAssignedQueue.test.tsx`
- Verify: `web/src/features/realtime/sseTypes.ts` (chỉ đọc — đã map đủ; không sửa nếu đúng)

**Interfaces:**
- Consumes: `EVENT_TOPIC_MAP` (`queue.ticket.updated`, `queue.ticket.called`, `queue.board.updated`, `doctor.status.updated` → `['queue-tickets']`), reconnect invalidate `['appointments','queue-tickets','notifications']`.

- [ ] **Step 1: Kiểm tra map (không code nếu đã đúng)**

`grep` 4 event trong `sseTypes.ts` → đều map `['queue-tickets']`. Nếu thiếu `doctor.status.updated` thì thêm. Reconnect đã invalidate `queue-tickets` — không sửa `useRealtimeConnection.ts`.

- [ ] **Step 2: Test reconnect refetch**

Mock handler trả snapshot có A006 COMPLETED; simulate reconnect bằng `queryClient.invalidateQueries({ queryKey: ['queue-tickets'] })` → assert danh sách refetch (số request tăng), ticket COMPLETED vẫn chỉ ở nhóm "đã xong", không xuất hiện nhóm chờ/khám.

- [ ] **Step 3: Full verification**

`npx vitest run src/test/doctorAssignedQueue.test.tsx src/test/doctorQueueContract.test.tsx src/test/doctorQueueModel.test.ts` → PASS. `npx tsc --noEmit` → PASS. Kiểm tra diff không có token/PII/file build.

- [ ] **Step 4: Commit + tạo PR**

`git push` branch, `gh pr create` với body mô tả 10 operation, AC, test. Dừng sau khi có PR URL.
