# Screen 05 — Chi tiết bác sĩ & lịch khám Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Làm lại `DoctorDetailPage` thành màn hồ sơ công khai 2 cột đúng mockup + Stitch spec Screen 05, chỉ nối 6 operationIds được cấp.

**Architecture:** Bỏ `getProviderAvailability` khỏi trang public (contract: `serviceAuth` — browser không được gọi). Profile dùng `getDoctor` + `listDoctorSpecialties` + `listSpecialties` + `listBranches`; "Lịch làm việc đã công bố" dùng `listDoctorSchedules` (`status=PUBLISHED`); lưới khung giờ + week-strip badge dùng `getSlotAvailability` (PUBLIC, 1 query `fromDate→toDate` cho cả tuần). Data mapping và 3 deviation có chủ đích nằm trong design doc.

**Tech Stack:** React 18 + TypeScript + Vite, TanStack Query v5, React Router v6, MSW mock, Vitest + Testing Library, CSS module-less (`PublicPages.css`).

**Spec:** `.opencode/plans/doctor-detail-design.md` (design doc đã được duyệt) + Stitch prompt Screen 05 trong hội thoại.

## Global Constraints

- Chỉ dùng 6 operationIds: `getDoctor`, `listDoctorSpecialties`, `listSpecialties`, `listDoctorSchedules`, `listBranches`, `getSlotAvailability`. Không tự tạo endpoint/field.
- Không hiển thị rating/review/số lượt khám/kinh nghiệm/map/giá theo cơ sở (schema `Doctors` không có field; spec §5 cấm).
- Bỏ "(P.203)" — không có API tên phòng; chỉ resolve tên cơ sở qua `listBranches`.
- Week-strip badge: ngày có slot thật → "Còn slot"; có lịch mà hết slot → "Hết slot"; không lịch → "Không có lịch" (spec §4: lịch PUBLISHED ≠ còn slot).
- Tokens: Primary `#1D4ED8`, Navy `#163A70`, Background `#F6F8FB`, Surface `#FFFFFF`, Border `#E2E8F0`, Text `#172B4D`, Muted `#64748B`, Success `#15803D`, Warning `#B45309`, Danger `#B91C1C`. Radius: control 8px, card 12px. Nội dung tối đa 1200px. Inter/system sans. Ngôn ngữ UI tiếng Việt, ngày `DD/MM/YYYY`, giờ 24h.
- Responsive: desktop 1440px 2 cột (8/4), mobile 390px 1 cột, không tràn ngang. Status luôn có text/icon kèm màu.
- Đủ state: loading skeleton / empty / error+retry / disabled slot / CTA theo lựa chọn; không hiển thị 2 state cùng lúc.
- Giữ nguyên text test-visible còn phù hợp: heading `BS. CKII Nguyễn Minh An`, `ErrorState` "Không tìm thấy thông tin bác sĩ", `EmptyState` "Chưa có lịch khám trong khoảng thời gian này", deep-link `/patient/book?doctorId=…&date=…`.
- Envelope `{items, page, pageSize, total}` theo codebase hiện có (lệch `{data, meta}` của contract đã được track ở #137/#129 — không sửa ở đây).
- Thời gian: hiển thị `HH:mm` và nhóm ngày theo múi giờ phòng khám `Asia/Ho_Chi_Minh` (Intl, có timeZone tường minh — không phụ thuộc TZ máy).

## Review Focus

1. **Week-strip gán nhãn sai** — ngày có schedule PUBLISHED nhưng slot kín phải hiện "Hết slot", không phải "Còn slot". → test ở Task 2 (mockup không cover nhánh này).
2. **Đổi param `date` → `fromDate/toDate`** ở `getSlotAvailability` làm vỡ booking wizard. → Task 1 Step 4 chạy `bookingWizard.test.tsx` phải PASS.
3. **Range > 7 ngày hoặc branch filter không có lịch** — week strip hiển thị "Không có lịch" cho các ngày trống, không crash. → test Task 2 (range 14 ngày + branch không có lịch).
4. **`selectedDate` nằm ngoài `rangeStart..rangeEnd` sau khi đổi bộ lọc** — tự reset về `rangeStart`, không chết render. → test Task 2.
5. **Mobile 390px tràn ngang** (week strip 7 ô + lưới slot 2 cột) — checklist Task 3 bằng screenshot.

---

### Task 1: API layer — types, client methods, call site, mocks

**Files:**
- Modify: `web/src/api/types.ts` (sau `ProviderAvailabilitySlot`, ~dòng 108)
- Modify: `web/src/api/endpoints/catalog.ts` (thêm 2 method trong `catalogApi`)
- Modify: `web/src/api/endpoints/appointments.ts:72-86` (`getSlotAvailability`)
- Modify: `web/src/pages/patient/BookAppointmentPage.tsx:165` (call site)
- Modify: `web/src/mocks/fixtures/catalog.ts` (thêm fixture)
- Modify: `web/src/mocks/handlers.ts` (2 handler mới, sửa handler `slots/availability` dòng 1303-1314)

**Interfaces:**

Consumes: không (task đầu tiên).

Produces (các task sau dùng đúng tên này):
```ts
// types.ts
export interface DoctorSpecialty {
  doctorId: string;
  specialtyId: string;
  isPrimary: boolean;
}
export interface DoctorSchedule {
  scheduleId: string;
  doctorId: string;
  specialtyId?: string;
  branchId: string;
  roomId?: string;
  startsAt: string; // ISO date-time UTC
  endsAt: string;   // ISO date-time UTC
  status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
  publishedAt?: string;
}

// catalog.ts — page/size/sort/from/to dùng tên param contract
catalogApi.listDoctorSpecialties(doctorId: string): Promise<PaginatedResponse<DoctorSpecialty>>
catalogApi.listDoctorSchedules(params: {
  doctorId: string; branchId?: string;
  from?: string; to?: string;            // ISO date-time UTC
  status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
}): Promise<PaginatedResponse<DoctorSchedule>>

// appointments.ts — param `date` bị contract khai trừ; đổi sang fromDate/toDate
appointmentsApi.getSlotAvailability(params: {
  doctorId: string; fromDate: string; toDate: string; branchId?: string;
}): Promise<PaginatedResponse<SlotAvailabilityItem>>
```

- [ ] **Step 1: Thêm 2 interface vào `web/src/api/types.ts`** (sau `ProviderAvailabilitySlot`), đúng signature trên.

- [ ] **Step 2: Thêm 2 method vào `catalogApi` (`web/src/api/endpoints/catalog.ts`)**

URL: `/api/v1/provider/doctors/${doctorId}/specialties?page=1&size=100` và
`/api/v1/provider/doctor-schedules?doctorId=…&branchId=…&from=…&to=…&status=…&page=1&size=100`
(cùng `{ skipAuth: true }` như các method catalog khác; `toQuery` có sẵn).

- [ ] **Step 3: Đổi `getSlotAvailability` (`appointments.ts`) gửi `fromDate`/`toDate`**

Contract không khai báo phân trang cho operation này, nên chỉ gửi đúng 4 param `doctorId/fromDate/toDate/branchId`.

```ts
getSlotAvailability(params: {
  doctorId: string;
  fromDate: string;
  toDate: string;
  branchId?: string;
}): Promise<PaginatedResponse<SlotAvailabilityItem>> {
  const search = new URLSearchParams({
    doctorId: params.doctorId,
    fromDate: params.fromDate,
    toDate: params.toDate,
  });
  if (params.branchId) search.set('branchId', params.branchId);
  return apiClient.get<PaginatedResponse<SlotAvailabilityItem>>(
    `/api/v1/slots/availability?${search.toString()}`,
    { skipAuth: true },
  );
}
```

Cập nhật call site `BookAppointmentPage.tsx:165`:
```ts
queryFn: () =>
  appointmentsApi.getSlotAvailability({
    doctorId,
    fromDate: selectedDate,
    toDate: selectedDate,
  }),
```

- [ ] **Step 4: Chạy test booking để xác nhận không vỡ**

Run: `npx vitest run src/test/bookingWizard.test.tsx`
→ PASS: 4 test (Step 5 sẽ fail vì mock chưa đọc param mới — nếu fail ở đây là đúng, làm Step 5 rồi chạy lại).

- [ ] **Step 5: Sửa mock + thêm fixture**

a) `handlers.ts` dòng 1303-1314 — handler `slots/availability` đọc `fromDate`/`toDate` (fallback `date` cho an toàn); nếu có range thì gộp `buildMockSlots(doctorId, date)` cho **mỗi ngày** trong `[fromDate..toDate]` (tối đa 7 ngày), tôn trọng `branchId`:
```ts
http.get(`${base}/api/v1/slots/availability`, ({ request }) => {
  const url = new URL(request.url);
  const doctorId = url.searchParams.get('doctorId') ?? '40000000-0000-4000-8000-000000000001';
  const single = url.searchParams.get('date');
  const fromDate = url.searchParams.get('fromDate') ?? single ?? todayIso();
  const toDate = url.searchParams.get('toDate') ?? single ?? todayIso();
  const items = listDates(fromDate, toDate, 7).flatMap((d) =>
    buildMockSlots(doctorId, d).filter(
      (s) => !branchId || s.branchId === branchId,
    ),
  );
  return HttpResponse.json({ items, page: 1, pageSize: 100, total: items.length });
});
```
(ghi `listDates` helper nhỏ — mốc ngày ISO, cắt 7 ngày; `todayIso()` cũng là helper có sẵn/inline.)

b) `fixtures/catalog.ts` — thêm fixture **theo mẫu ISO UTC = giờ phòng khám − 7h** (08:00 ICT = `T01:00:00.000Z`, 11:30 ICT = `T04:30:00.000Z`, 13:30 ICT = `T06:30:00.000Z`, 17:00 ICT = `T10:00:00.000Z`):
```ts
export const mockDoctorSpecialties: DoctorSpecialty[] = [
  { doctorId: '40000000-0000-4000-8000-000000000001', specialtyId: '30000000-0000-4000-8000-000000000001', isPrimary: true },
  { doctorId: '40000000-0000-4000-8000-000000000001', specialtyId: '30000000-0000-4000-8000-000000000002', isPrimary: false },
  // bác sĩ 002..004: 1 dòng mỗi người, specialtyId khớp specialtyIds trong mockDoctors, isPrimary: true
];

export function buildMockDoctorSchedules(doctorId: string): DoctorSchedule[] {
  // 5 ngày làm việc kế tiếp (bỏ Thứ 7/CN) từ hôm nay;
  // mỗi ngày 2 range PUBLISHED: 01:00Z–04:30Z và 06:30Z–10:00Z;
  // branchId = mockDoctors.find(branchIds[0]); status 'PUBLISHED';
  // scheduleId dạng uuid tĩnh theo từng ngày (không random — test ổn định)
}
```

c) `handlers.ts` — 2 handler mới:
```ts
http.get(`${base}/api/v1/provider/doctors/:doctorId/specialties`, ({ params }) => {
  // lọc mockDoctorSpecialties theo params.doctorId → { items, page:1, pageSize:100, total }
}),
http.get(`${base}/api/v1/provider/doctor-schedules`, ({ request }) => {
  // buildMockDoctorSchedules(doctorId) rồi lọc branchId/from/to/status (so sánh chuỗi ISO)
  // → { items, page:1, pageSize:100, total }
}),
```

- [ ] **Step 6: Chạy toàn bộ suite**

Run: `npm run test` (trong `web/`)
Expected: 14 file / 53 test PASS (DoctorDetail test cũ chưa đụng tới — page cũ vẫn dùng provider availability, handler đó giữ nguyên).

- [ ] **Step 7: Commit**

```bash
git add web/src/api web/src/mocks web/src/pages/patient/BookAppointmentPage.tsx
git commit -m "feat(web): add doctor specialties/schedules API and contract-correct slot params"
```

---

### Task 2: Rebuild `DoctorDetailPage` + CSS (test-first)

**Files:**
- Test: `web/src/test/publicCatalog.test.tsx:81-93` (thay case DoctorDetail)
- Modify: `web/src/pages/public/DoctorDetailPage.tsx` (rebuild toàn bộ)
- Modify: `web/src/pages/public/PublicPages.css` (section mới, cuối file)

**Interfaces:**

Consumes (Task 1): `DoctorSpecialty`, `DoctorSchedule`, `catalogApi.listDoctorSpecialties/listDoctorSchedules`, `appointmentsApi.getSlotAvailability({doctorId, fromDate, toDate, branchId})`.
Consumes (đã có): `catalogApi.getDoctor/listSpecialties/listBranches`, `Doctor`, `Branch`, `Specialty`, `SlotAvailabilityItem`, components `Button/StatusBadge/Skeleton/EmptyState/ErrorState/Input/FormField`, CSS `public-breadcrumb`, `public-page-hero` (đã dùng ở `SpecialtiesPage`).

Produces: component `DoctorDetailPage` (route `/doctors/:doctorId`) với các helper module-level (test không gọi trực tiếp):
```ts
function formatClock(iso: string): string;      // Intl 'vi-VN' HH:mm, timeZone 'Asia/Ho_Chi_Minh'
function ictDateOf(iso: string): string;        // Intl 'en-CA' YYYY-MM-DD, cùng timeZone
function addDays(isoDate: string, days: number): string; // YYYY-MM-DD (đã có sẵn — giữ)
function initialsOf(fullName: string): string;  // y hệt DoctorsPage: bỏ title token, 2 ký tự đầu
```

State của page (module hook `DoctorDetailPage`):
```ts
const [rangeStart, setRangeStart] = useState(todayIso);   // YYYY-MM-DD
const [rangeEnd, setRangeEnd] = useState(() => addDays(todayIso(), 6));
const [branchFilter, setBranchFilter] = useState('');      // '' = mọi cơ sở của bác sĩ
const [selectedDate, setSelectedDate] = useState(todayIso);
const [selectedSlotId, setSelectedSlotId] = useState('');
```

- [ ] **Step 1: Viết test mới (thay case `publicCatalog.test.tsx:81-93`) — chạy thấy FAIL**

```tsx
it('renders DoctorDetailPage profile, published schedule and slot grid', async () => {
  const user = userEvent.setup();
  renderCatalogRoute('/doctors/40000000-0000-4000-8000-000000000001');

  // Profile
  expect(await screen.findByRole('heading', { name: 'BS. CKII Nguyễn Minh An' })).toBeInTheDocument();
  expect(screen.getByText('Nội tổng quát (Chính)')).toBeInTheDocument();
  expect(screen.getByText('Cơ sở làm việc chính:')).toBeInTheDocument();

  // Lịch đã công bố (fixture PUBLISHED 01:00Z–04:30Z = 08:00–11:30 ICT)
  expect(await screen.findByText(/08:00 – 11:30/)).toBeInTheDocument();
  expect(screen.getByText(/13:30 – 17:00/)).toBeInTheDocument();
  expect(screen.getByText(/ngày làm việc/)).toBeInTheDocument();

  // Week-strip badge phải phân biệt lịch vs slot (spec §4)
  expect(await screen.findAllByText('Còn slot')).not.toHaveLength(0);

  // Chọn slot → box xác nhận bật CTA
  const slot = await screen.findByRole('radio', { name: /08:00/ });
  await user.click(slot);
  const cta = await screen.findByRole('link', { name: /Tiếp tục đặt lịch/ });
  expect(cta).toHaveAttribute('href', expect.stringContaining('doctorId=40000000-0000-4000-8000-000000000001'));
  expect(cta.getAttribute('href')).toContain('date=');

  // Bỏ "Kinh nghiệm: N năm" (spec §5) và không còn gọi provider availability
  expect(screen.queryByText(/Kinh nghiệm/)).not.toBeInTheDocument();
});

it('marks a scheduled day with no open slots as "Hết slot" and resets selection when filters change', async () => {
  const user = userEvent.setup();
  // Ngày đầu tuần: schedule PUBLISHED nhưng API trả slot đã kín (remaining 0)
  server.use(
    http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, () =>
      HttpResponse.json({
        items: [
          {
            slotId: 'slot-full-1',
            doctorId: '40000000-0000-4000-8000-000000000001',
            branchId: '20000000-0000-4000-8000-000000000001',
            date: new Date().toISOString().slice(0, 10),
            startTime: '08:00',
            endTime: '08:30',
            remaining: 0,
            status: 'AVAILABLE',
            priceVnd: 250000,
          },
        ],
        page: 1,
        pageSize: 100,
        total: 1,
      }),
    ),
  );
  renderCatalogRoute('/doctors/40000000-0000-4000-8000-000000000001');

  expect(await screen.findByText('Hết slot')).toBeInTheDocument();
  expect(screen.queryByText('Còn slot')).not.toBeInTheDocument();
  expect(await screen.findByText('Đã kín')).toBeInTheDocument();

  // Đổi "Đến ngày" xa hơn 7 ngày → strip vẫn tối đa 7 ô; chọn cơ sở không có lịch → "Không có lịch"
  const endInput = screen.getByLabelText('Đến ngày');
  await user.clear(endInput);
  await user.type(endInput, addDaysForTest(new Date().toISOString().slice(0, 10), 13));
  expect(await screen.findByText('Cơ sở 2 — Cầu Giấy, Hà Nội')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Cơ sở'), '20000000-0000-4000-8000-000000000002');
  expect((await screen.findAllByText('Không có lịch')).length).toBe(7);
  // selectedDate ngoài range mới → reset về rangeStart, không crash
  expect(screen.getByLabelText('Ngày đang chọn:')).toBeInTheDocument();
});
```
(`addDaysForTest` = helper local trong test file, 3 dòng, cùng công thức `addDays` của page.)

Run: `npx vitest run src/test/publicCatalog.test.tsx` → FAIL (heading vẫn pass do fixture, phần schedule/slot mới fail).

- [ ] **Step 2: Rebuild `DoctorDetailPage.tsx`**

Cấu trúc JSX (theo design doc, class đặt theo BEM `doctor-detail-*`):

1. **Breadcrumb** `public-breadcrumb`: `Trang chủ / Bác sĩ / Hồ sơ bác sĩ` (Link `/`, `/doctors`, text cuối).
2. **Hero** `public-page-hero`: badge `Hồ sơ công khai`, h1 `Hồ sơ bác sĩ`, subtitle `Thông tin công khai và lịch khám đã được công bố.`
3. **Grid** `doctor-detail-layout` (2 cột ≥1024px: `minmax(0,8fr) 4fr`, 1 cột mobile):
   - **Col trái:**
     - `doctor-profile-card`: avatar tròn initials (`initialsOf`) + `StatusBadge` ACTIVE (label `ACTIVE`, tone success) + chip trạng thái công tác theo `operationalStatus` (`AVAILABLE`→"Sẵn sàng", `BUSY`→"Đang khám", `ON_BREAK`→"Nghỉ giữa ca", `OFF_DUTY`→"Không trực"); h2 `fullName`; dòng `title · primarySpecialtyName` (`title` + tên specialty `isPrimary`, join bằng `•`, thiếu thì bỏ bớt); chips: primary → `doctor-chip doctor-chip--primary` `{name} (Chính)`, còn lại `doctor-chip`; bio paragraph; dòng `Cơ sở làm việc chính:` + tên branch (`doctor.branchIds[0]` qua `listBranches`) — **không có "(P.203)"**.
     - `doctor-schedule-card`:
       - h2 `Lịch làm việc đã công bố`.
       - `doctor-schedule-filters` (3 control): `Từ ngày` (`Input type=date`, value `rangeStart`), `Đến ngày` (`rangeEnd`), `Cơ sở` (`Select`: option đầu `Tất cả cơ sở` value `''`, còn lại các branch của bác sĩ, value = id).
       - `doctor-week-strip`: header `TUẦN LÀM VIỆC HIỆN TẠI` + `{n} ngày làm việc` (n = ngày có schedule trong dải hiển thị). Render tối đa 7 ngày từ `rangeStart` (`min(rangeEnd, rangeStart+6)`). Mỗi ô (`button`, `aria-pressed` theo `selectedDate === day`): `Thứ N`, `DD/MM`, range `formatClock(min startsAt) – formatClock(max endsAt)` (ngày không có schedule → gạch `—`), badge:
         - không schedule → `Không có lịch` (neutral)
         - có schedule & có slot còn chỗ → `Còn slot` (success)
         - có schedule & hết slot → `Hết slot` (warning)
       - Banner `doctor-schedule-note`: `Lịch làm việc trạng thái PUBLISHED là khung giờ bác sĩ trực tiếp tại phòng khám. Số lượng lượt khám mỗi ngày có giới hạn. Vui lòng chọn khung giờ còn chỗ ở cột phải để đặt hẹn.`
   - **Col phải (sidebar):**
     - `doctor-quick-book`: h2 `Đặt lịch khám nhanh` + mô tả `Chọn cơ sở và kiểm tra lịch khám khả dụng của bác sĩ.`; `Select` `CƠ SỞ KHÁM` (dùng chung state `branchFilter`); hộp hướng dẫn `Chọn ngày và khung giờ ở cột giữa để xem giờ còn trống.`; `Button` full-width `Chọn lịch khám` → `document.getElementById('doctor-slot-grid')?.scrollIntoView({behavior:'smooth'})` (focus vào grid); dòng phụ `Xác nhận lịch tức thì qua SMS / Email y tế` (copy tĩnh, class `doctor-quick-book__note`).
     - `doctor-slot-card` id `doctor-slot-grid`: header h2 `Khung giờ còn chỗ` + `StatusBadge` `Sẵn sàng` (theo `operationalStatus`); dòng `Ngày đang chọn: {formatDate DD/MM/YYYY}` (`selectedDate`).
       - query duy nhất `getSlotAvailability({ doctorId, fromDate: rangeStart, toDate: rangeEnd, branchId: branchFilter || undefined })`; `queryKey: ['slots','availability','week', doctorId, rangeStart, rangeEnd, branchFilter]`.
       - loading → `Skeleton height="160px"`; error → `ErrorState title="Không thể tải khung giờ" + refetch`; success & rỗng → `EmptyState title="Chưa có khung giờ trống trong khoảng thời gian này"`.
       - `role="radiogroup"` aria-label `Khung giờ còn chỗ`, mỗi slot là `button role="radio" aria-checked`, label `HH:mm` (giữ nguyên chuỗi từ API), phụ `Còn {remaining} chỗ`; `disabled` khi `remaining <= 0` hoặc `status !== 'AVAILABLE'` → phụ `Đã kín`; click → `setSelectedSlotId`.
       - Lọc grid = slot có `date === selectedDate` (và đã qua branch filter của query).
       - Box xác nhận `doctor-slot-confirm`: **disabled state** (chưa chọn) → nội dung `Chọn một khung giờ ở trên để tiếp tục`, CTA `Button` disabled `Tiếp tục đặt lịch`; **đã chọn** → `Xác nhận khung giờ chọn:` + `HH:mm – HH:mm` + `· {tên cơ sở (branchId của slot)}` + badge `Miễn phí đặt chỗ`, CTA `Link` `/patient/book?doctorId={doctorId}&date={selectedDate}` text `Tiếp tục đặt lịch →` (label test: regex `/Tiếp tục đặt lịch/`).
4. **States toàn trang:** `doctorQuery.isLoading` → `Skeleton height="160px"`; `isError` → `ErrorState title="Không tìm thấy thông tin bác sĩ" + refetch` (giữ text); `doctor.status !== 'ACTIVE'` → render `EmptyState title="Bác sĩ hiện không hoạt động"` (case mới, thay cho hiện tại trang trắng).

Logic phụ (module-level, cùng file):
- Reset an toàn khi đổi filter: `useEffect` — nếu `selectedDate` nằm ngoài `[rangeStart, rangeEnd]` thì `setSelectedDate(rangeStart)`; nếu `selectedSlotId` không còn trong slot list của ngày mới thì `setSelectedSlotId('')`.
- Schedule query: `listDoctorSchedules({ doctorId, status: 'PUBLISHED', from: `${rangeStart}T00:00:00.000Z`, to: `${rangeEnd}T16:59:59.999Z`, branchId: branchFilter || undefined })`.
- `specialtiesQuery`/`branchesQuery` giữ nguyên pattern hiện tại (`page:1, pageSize:50`).

- [ ] **Step 3: CSS (`PublicPages.css`, block mới cuối file)**

- `doctor-detail-layout`: grid như trên; gap `var(--space-6)`; margin-bottom `var(--space-6)`.
- `doctor-profile-card`, `doctor-schedule-card`, `doctor-quick-book`, `doctor-slot-card`: dùng token card (`background var(--color-surface)`, `border 1px var(--color-border)`, `border-radius 12px`, `padding var(--space-6)`, shadow nhẹ).
- Avatar: 72px tròn, nền `var(--color-primary-soft)`, chữ navy bold 20px.
- `doctor-chip`: pill outline; `doctor-chip--primary`: nền `var(--color-primary-soft)`, viền `#BFDBFE`, chữ `var(--color-primary)`.
- `doctor-week-strip`: grid `repeat(auto-fit, minmax(96px, 1fr))` gap 8px; ô `aria-pressed=true` → viền `var(--color-primary)`, nền `var(--color-primary-soft)`, nhãn `Thứ` có chip xanh như mockup.
- `doctor-slot-grid`: grid 2 cột (`repeat(2, 1fr)`) gap 8px; slot disabled → text muted, viền dashed; `aria-checked=true` → viền primary + nền soft.
- `doctor-slot-confirm`: nền `var(--color-surface-muted)`, viền `var(--color-border)`, radius 8px, layout row giữa (nhãn trái, badge phải).
- Banner note: nền `#FEF3C7`, viền `#FDE68A`, chữ `var(--color-warning)`, radius 8px.
- Mobile `<1024px`: layout 1 cột; sidebar (quick-book + slot) xuống dưới schedule card; `<600px` slot grid giữ 2 cột (đã đủ nhỏ), padding card `var(--space-4)`.

- [ ] **Step 4: Chạy test**

Run: `npx vitest run src/test/publicCatalog.test.tsx`
Expected: PASS (case mới + 3 case còn lại của file).

- [ ] **Step 5: Chạy cả suite + typecheck**

Run: `npm run test` && `npm run typecheck`
Expected: 14+ file PASS; typecheck 0 lỗi.
Lưu ý `npm run build` (`tsc -b`) chặt hơn — Step 3 Task 3 sẽ bắt `noUncheckedIndexedAccess`.

- [ ] **Step 6: Commit**

```bash
git add web/src/pages/public web/src/test/publicCatalog.test.tsx
git commit -m "feat(web): redesign doctor detail screen with published schedule and slot grid"
```

---

### Task 3: Kiểm chứng — build, lint, screenshot 1440/390

**Files:**
- Modify (nếu build bắt lỗi): file liên quan trong `web/src/`
- Không tạo file mới ngoài ảnh screenshot ở `%TEMP%`

**Interfaces:** Consumes Task 1 + Task 2 (không thay đổi chữ ký).

- [ ] **Step 1: Build bắt lỗi strict**

Run: `npm run build` (trong `web/`)
Expected: exit 0. Nếu `tsc -b` báo `possibly undefined` (kiểu `noUncheckedIndexedAccess` khi đọc `words[...]`, `slots[...]`, `date.split('-')`), sửa bằng default (`?? ''`, `?? 0`) đúng chỗ — không tắt kiểm thử.

- [ ] **Step 2: Lint**

Run: `npm run lint`
Expected: 0 error (warning có sẵn về `no-console` trong `useRealtimeConnection.ts` là pre-existing, bỏ qua).

- [ ] **Step 3: Screenshot desktop 1440px**

Chạy dev server (background): `npm run dev -- --port 5199 --strictPort` (trong `web/`).
Dùng headless Chrome + CDP như lần trước (`chrome.exe --headless=new --remote-debugging-port=9223` + `shot.mjs`):
```
http://localhost:5199/doctors/40000000-0000-4000-8000-000000000001  →  doctor-1440.png  (1440×1600, readySelector '.doctor-profile-card')
```
Kiểm tra: breadcrumb/hero đúng mockup, profile card 2 chip, week strip 7 ô badge đúng, sidebar phải, không tràn ngang.

- [ ] **Step 4: Screenshot mobile 390px**

```
…same URL… → doctor-m.png (390×1800, readySelector '.doctor-profile-card')
```
Kiểm tra: 1 cột, sidebar xuống dưới, slot grid 2 cột không tràn, CTA full-width.

- [ ] **Step 5: Chạy lại full verification**

Run: `npm run typecheck` ; `npm run test` ; `npm run lint`
Expected: 0 / 14+ PASS / 0 error.

- [ ] **Step 6: Commit (nếu có sửa lỗi từ Step 1-2)**

```bash
git add -u web/src
git commit -m "fix(web): resolve strict build issues on doctor detail screen"
```
(Step 6 skip nếu không có gì sửa.)
