# Staff Shell Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nâng cấp `StaffShell` thành layout nhân viên dùng chung (sidebar trắng + header) khớp mockup quầy tiếp đón, nav theo role.

**Architecture:** Giữ nguyên một shell cho RECEPTIONIST/DOCTOR/ADMIN. `StaffShell` mở rộng props (`pageTitle`, `branchLabel`, `user`, `onLogout`) và tự lo sidebar, header, avatar menu, drawer di động. `getNavItemsForRole` trả nav 9 mục cho tiếp đón (5 mục `disabled`) và nav rút gọn cho bác sĩ/admin. Các trang chỉ truyền dữ liệu, không tự dựng header.

**Tech Stack:** React 18, TypeScript, react-router-dom, TanStack Query (không đổi), CSS thuần với design tokens, Vitest + Testing Library + MSW.

**Spec:** `.opencode/plans/2026-12-02-staff-shell-design.md`

## Global Constraints

- UI copy tiếng Việt, định danh code tiếng Anh; không thêm dependency.
- Không tạo link chết: mục nav `disabled` render `<span aria-disabled="true">`, không render `<a>`/`<Link>`.
- Điều hướng nội bộ dùng `Link` của `react-router-dom` (không reload trang).
- Chỉ dùng token trong `web/src/styles/tokens.css` (`--sidebar-width: 248px`, `--radius-*`, `--shadow-*`, `--space-*`, `--color-*`).
- Không đổi `PatientShell`, `PublicShell`, nội dung nghiệp vụ/bảng/form của các trang.
- Brand luôn là **MediBook**; pill cơ sở mặc định `Đà Nẵng`.
- Mọi task kết thúc bằng commit trên nhánh hiện tại `feat/web-reception-checkin`.

## Review Focus

- Bàn phím/screen reader: mục “Sắp có” không nhận focus và không click được; menu avatar đóng bằng `Escape`.
- Tên dài: nhãn nav và tên nhân viên dài không làm vỡ header (ellipsis, avatar tối đa 2 chữ cái).
- `user` rỗng (đang tải/đăng xuất): shell không crash, ẩn avatar và menu.
- Đổi route khi menu/drawer đang mở: cả hai tự đóng.
- ≤640px: pill cơ sở ẩn, hamburger và avatar vẫn dùng được; drawer cuộn được với 9 mục.

---

### Task 1: Nav model cho nhân viên + nhãn role

**Files:**
- Modify: `web/src/components/shell/PageHeader/PageHeader.tsx:4-9` (thêm `disabled?`)
- Modify: `web/src/features/auth/roles.ts:32-56`
- Test: `web/src/test/roles.test.ts` (tạo mới)

**Interfaces:**
- Consumes: `CurrentUser` từ `@/api/types`.
- Produces:
  - `NavItem { label: string; href: string; active?: boolean; icon?: ReactNode; disabled?: boolean }`
  - `getNavItemsForRole(user: CurrentUser, currentPath: string): NavItem[]`
  - `getStaffRoleLabel(user: CurrentUser): string` → `'Quầy tiếp đón' | 'Bác sĩ' | 'Quản trị'` (fallback `user.roles.join(', ')`)

- [ ] **Step 1: Viết test thất bại**

```ts
// web/src/test/roles.test.ts
import { describe, expect, it } from 'vitest';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import type { CurrentUser } from '@/api/types';

const base: CurrentUser = {
  id: 'u1',
  email: 'staff@medibook.local',
  fullName: 'Nguyễn Thu An',
  roles: ['RECEPTIONIST'],
  permissions: [],
  branchId: 'b1',
};

describe('getNavItemsForRole — nhân viên', () => {
  it('trả 9 mục cho tiếp đón, 5 mục disabled, 4 href chạy được', () => {
    const nav = getNavItemsForRole(base, '/reception/patients');
    expect(nav.map((i) => i.label)).toEqual([
      'Tổng quan',
      'Bệnh nhân',
      'Lịch hẹn',
      'Tiếp nhận',
      'Hàng đợi',
      'Lịch bác sĩ',
      'Hồ sơ khám',
      'Danh mục',
      'Cấu hình',
    ]);
    expect(nav.filter((i) => i.disabled).map((i) => i.label)).toEqual([
      'Hàng đợi',
      'Lịch bác sĩ',
      'Hồ sơ khám',
      'Danh mục',
      'Cấu hình',
    ]);
    expect(nav.filter((i) => !i.disabled).map((i) => i.href)).toEqual([
      '/reception/queue',
      '/reception/patients',
      '/reception/book',
      '/reception/checkin',
    ]);
    expect(nav.find((i) => i.href === '/reception/patients')?.active).toBe(true);
  });

  it('bác sĩ và admin chỉ còn mục làm việc, không còn Đổi mật khẩu trong nav', () => {
    const doctor = getNavItemsForRole({ ...base, roles: ['DOCTOR'] }, '/doctor/queue');
    const admin = getNavItemsForRole({ ...base, roles: ['ADMIN'] }, '/admin/catalog');
    expect(doctor.map((i) => i.href)).toEqual(['/doctor/queue']);
    expect(admin.map((i) => i.href)).toEqual(['/admin/catalog']);
  });
});

describe('getStaffRoleLabel', () => {
  it('trả nhãn tiếng Việt theo role', () => {
    expect(getStaffRoleLabel(base)).toBe('Quầy tiếp đón');
    expect(getStaffRoleLabel({ ...base, roles: ['DOCTOR'] })).toBe('Bác sĩ');
    expect(getStaffRoleLabel({ ...base, roles: ['ADMIN'] })).toBe('Quản trị');
  });
});
```

- [ ] **Step 2: Chạy test để thấy fail**

Run: `npx vitest run src/test/roles.test.ts`
Expected: FAIL — `getStaffRoleLabel is not a function` và nav hiện 4 mục.

- [ ] **Step 3: Cài đặt**

`NavItem` thêm `disabled?: boolean`. `roles.ts`:

```ts
export function getStaffRoleLabel(user: CurrentUser): string {
  if (user.roles.includes('ADMIN')) return 'Quản trị';
  if (user.roles.includes('DOCTOR')) return 'Bác sĩ';
  if (user.roles.includes('RECEPTIONIST')) return 'Quầy tiếp đón';
  return user.roles.join(', ');
}
```

Thay nhánh RECEPTIONIST bằng 9 mục; bỏ `Đổi mật khẩu` khỏi nhánh DOCTOR và ADMIN. Href cho mục disabled (chưa có route, chỉ để định danh):
`/reception/queue-board`, `/reception/doctor-schedules`, `/reception/records`, `/reception/catalog`, `/reception/settings`.

- [ ] **Step 4: Chạy test pass**

Run: `npx vitest run src/test/roles.test.ts`
Expected: PASS (3 test).

- [ ] **Step 5: Commit**

```bash
git add web/src/components/shell/PageHeader/PageHeader.tsx web/src/features/auth/roles.ts web/src/test/roles.test.ts
git commit -m "feat(web): add staff nav model and role labels"
```

---

### Task 2: StaffShell desktop — sidebar trắng, header, avatar menu

**Files:**
- Modify: `web/src/components/shell/StaffShell/StaffShell.tsx` (thay toàn bộ)
- Modify: `web/src/components/shell/StaffShell/StaffShell.css` (thay toàn bộ)
- Test: `web/src/test/staffShell.test.tsx` (tạo mới)

**Interfaces:**
- Consumes: `NavItem`, `getNavItemsForRole`, `getStaffRoleLabel`, `CurrentUser`.
- Produces: `StaffShellProps` (dùng bởi Task 4):
  ```ts
  interface StaffShellProps {
    brandName?: string;          // default 'MediBook'
    roleLabel: string;
    contextLabel?: string;       // fallback cũ cho pageTitle
    pageTitle?: string;          // tiêu đề ngắn trên header
    branchLabel?: string;        // default 'Đà Nẵng'
    navItems: NavItem[];
    user?: CurrentUser | null;
    onLogout?: () => void | Promise<void>;
    topbarRight?: ReactNode;     // badge realtime
    banner?: ReactNode;
    children: ReactNode;
  }
  ```

- [ ] **Step 1: Viết test thất bại**

```tsx
// web/src/test/staffShell.test.tsx
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { StaffShell } from '@/components';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import type { CurrentUser } from '@/api/types';

const receptionist: CurrentUser = {
  id: 'u1',
  email: 'reception.demo@medibook.local',
  fullName: 'Nguyễn Thu An',
  roles: ['RECEPTIONIST'],
  permissions: [],
  branchId: 'b1',
};

function renderShell(user: CurrentUser, path = '/reception/patients', onLogout = vi.fn()) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <StaffShell
        roleLabel={getStaffRoleLabel(user)}
        pageTitle="Tra cứu bệnh nhân"
        navItems={getNavItemsForRole(user, path)}
        user={user}
        onLogout={onLogout}
      >
        <p>Nội dung</p>
      </StaffShell>
    </MemoryRouter>,
  );
}

describe('StaffShell — mockup quầy tiếp đón', () => {
  it('hiện brand, tiêu đề trang, pill cơ sở và 9 mục nav với 5 mục Sắp có', () => {
    renderShell(receptionist);
    expect(screen.getByText('MediBook')).toBeInTheDocument();
    expect(screen.getByText('Menu chính')).toBeInTheDocument();
    expect(screen.getByText('Tra cứu bệnh nhân')).toBeInTheDocument();
    expect(screen.getByText(/Cơ sở:/)).toHaveTextContent('Đà Nẵng');

    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getAllByRole('link')).toHaveLength(4);
    expect(within(nav).getAllByText('Sắp có')).toHaveLength(5);
    expect(within(nav).queryByRole('link', { name: /Cấu hình/ })).not.toBeInTheDocument();
    expect(
      within(nav).getByRole('link', { name: 'Bệnh nhân' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('avatar mở menu đổi mật khẩu/đăng xuất, Escape đóng menu', async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    renderShell(receptionist, '/reception/patients', onLogout);

    const avatar = screen.getByRole('button', { name: 'Tài khoản nhân viên' });
    expect(avatar).toHaveTextContent('NA');
    await user.click(avatar);
    expect(screen.getByRole('menuitem', { name: 'Đổi mật khẩu' })).toHaveAttribute(
      'href',
      '/account/password',
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(avatar);
    await user.click(screen.getByRole('menuitem', { name: 'Đăng xuất' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('bác sĩ chỉ thấy mục Hàng đợi khám', () => {
    renderShell({ ...receptionist, roles: ['DOCTOR'], fullName: 'BS Trần Văn Nam' }, '/doctor/queue');
    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getAllByRole('link')).toHaveLength(1);
    expect(within(nav).getByRole('link', { name: 'Hàng đợi khám' })).toBeInTheDocument();
  });

  it('tên dài chỉ lấy 2 chữ cái đầu/cuối, user rỗng thì ẩn avatar', () => {
    const { rerender } = renderShell(
      { ...receptionist, fullName: 'Nguyễn Thị Thu Hà' },
    );
    expect(screen.getByRole('button', { name: 'Tài khoản nhân viên' })).toHaveTextContent('NH');

    rerender(
      <MemoryRouter>
        <StaffShell roleLabel="Quầy tiếp đón" pageTitle="Tra cứu bệnh nhân" navItems={[]} user={null}>
          <p>Nội dung</p>
        </StaffShell>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Tài khoản nhân viên' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Chạy test để thấy fail**

Run: `npx vitest run src/test/staffShell.test.tsx`
Expected: FAIL — không có “Menu chính”, nav có 4 link cũ, không có nút avatar.

- [ ] **Step 3: Cài đặt TSX**

Cấu trúc render (giữ class BEM `shell-staff__*`):

```tsx
<div className="shell-staff">
  <aside className="shell-staff__sidebar" aria-label="Thanh điều hướng nhân viên">
    <Link to={navItems.find((i) => !i.disabled)?.href ?? '/'} className="shell-staff__brand">
      <span className="shell-staff__brand-mark" aria-hidden="true">M</span>
      <span className="shell-staff__brand-text">
        <span className="shell-staff__brand-title">{brandName}</span>
        <span className="shell-staff__brand-role">{roleLabel}</span>
      </span>
    </Link>
    <div className="shell-staff__nav-scroll">
      <div className="shell-staff__nav-label">Menu chính</div>
      <nav aria-label="Menu chính">
        <ul className="shell-staff__nav-list">
          {navItems.map((item) => (
            <li key={item.href}>
              {item.disabled ? (
                <span className="shell-staff__nav-link shell-staff__nav-link--disabled" aria-disabled="true">
                  {iconFor(item.href)}<span>{item.label}</span>
                  <span className="shell-staff__soon">Sắp có</span>
                </span>
              ) : (
                <Link to={item.href} aria-current={item.active ? 'page' : undefined}
                  className={`shell-staff__nav-link ${item.active ? 'shell-staff__nav-link--active' : ''}`.trim()}
                  onClick={closeMobile}>
                  {iconFor(item.href)}<span>{item.label}</span>
                  {item.active && <span className="shell-staff__nav-marker" aria-hidden="true" />}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <div className="shell-staff__help">
        <div className="shell-staff__help-label">Hỗ trợ</div>
        <span className="shell-staff__help-link" aria-disabled="true">Hướng dẫn sử dụng</span>
      </div>
    </div>
  </aside>
  <div className="shell-staff__content">
    <header className="shell-staff__topbar">
      <div className="shell-staff__page-title">{pageTitle ?? contextLabel ?? roleLabel}</div>
      <div className="shell-staff__topbar-right">
        <span className="shell-staff__branch">Cơ sở: <strong>{branchLabel}</strong></span>
        {topbarRight}
        {user && (
          <div className="shell-staff__identity" ref={identityRef}>
            <button type="button" className="shell-staff__avatar"
              aria-haspopup="menu" aria-expanded={menuOpen}
              aria-label="Tài khoản nhân viên" onClick={() => setMenuOpen((v) => !v)}>
              {getInitials(user.fullName)}
            </button>
            {menuOpen && (
              <div className="shell-staff__menu" role="menu" aria-label="Tài khoản nhân viên">
                <Link to="/account/password" role="menuitem" className="shell-staff__menu-item"
                  onClick={() => setMenuOpen(false)}>Đổi mật khẩu</Link>
                <button type="button" role="menuitem"
                  className="shell-staff__menu-item shell-staff__menu-item--danger"
                  onClick={() => { setMenuOpen(false); void onLogout?.(); }}>Đăng xuất</button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
    {banner}
    <main className="shell-staff__main">{children}</main>
    <footer className="shell-staff__footer">Hệ thống MediBook • {roleLabel} • {branchLabel}</footer>
  </div>
</div>
```

- `getInitials(name)`: tách theo khoảng trắng, lấy chữ đầu của từ đầu và từ cuối, uppercase; `'Nguyễn Thu An'` → `NA`; rỗng → `NV`.
- `iconFor(href: string): ReactNode`: switch trả SVG 20×20 `fill="none" stroke="currentColor" strokeWidth={1.8}` cho các href đã biết; mặc định hình tròn. Chỉ khai báo trong file này.
- `useEffect` đóng `menuOpen` khi `location.pathname` đổi; effect click ngoài (`pointerdown`) và `Escape` giống `PatientShell`.
- `closeMobile` đóng drawer (Task 3 thêm state); ở Task 2 khai báo `const closeMobile = () => setMobileOpen(false);` cùng state.

- [ ] **Step 4: Cài đặt CSS**

`.shell-staff` flex, nền `--color-bg`. Sidebar: `width: var(--sidebar-width)`, `background: var(--color-surface)`, `border-right: 1px solid var(--color-border)`, `display: flex; flex-direction: column; position: sticky; top: 0; height: 100vh`. Brand cao 64px, `border-bottom`, mark 32px nền `--color-primary` bo `--radius-control`, title 12px uppercase đậm màu `--color-navy`, role 10px `--color-text-muted`. Nhãn “Menu chính” 11px uppercase `--color-text-muted`, padding `var(--space-3)`. Nav link: `display:flex; align-items:center; gap:12px; padding:10px 12px; border-radius:var(--radius-control); color:var(--color-text-muted); font-size:var(--text-sm)`. Active: nền `--color-primary-soft`, màu `--color-primary`, `font-weight:600`, marker `width:4px;height:16px;border-radius:var(--radius-pill);background:var(--color-primary); margin-left:auto`. Disabled: `opacity:.55; cursor:not-allowed`; `.shell-staff__soon` 10px uppercase, viền `--color-border`, bo pill, `margin-left:auto`. Help card: `margin-top:auto; border:1px solid var(--color-border); border-radius:var(--radius-card); padding:12px; box-shadow:var(--shadow-sm)`.

Header: `height:64px; background:var(--color-surface); border-bottom:1px solid var(--color-border); padding:0 var(--space-8); display:flex; align-items:center; justify-content:space-between; position:sticky; top:0; z-index:10`. Page title `font-size:var(--text-base); font-weight:600; color:var(--color-text)`; thêm `overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0`. Cụm phải `display:flex; gap:var(--space-3); align-items:center`. Branch: `background:var(--color-surface-muted); border:1px solid #CBD5E1; border-radius:var(--radius-control); padding:6px 12px; font-size:var(--text-xs)`. Avatar 36px tròn, nền `#E0E7FF`, màu `#3730A3`, viền `#C7D2FE`. Menu dropdown như `PatientShell.css` (`position:absolute; top:calc(100% + 8px); right:0; min-width:200px; ...`), identity `position:relative`. Footer `border-top; padding:12px var(--space-8); font-size:var(--text-xs); color:var(--color-text-muted); background:var(--color-surface)`.

`@media (max-width: 1024px)`: sidebar `position:fixed; left:0; top:0; bottom:0; transform:translateX(-100%); transition:transform .2s; z-index:30; box-shadow:var(--shadow-lg)`; modifier `--open { transform:translateX(0) }`. `@media (max-width: 640px)`: ẩn `.shell-staff__branch`; header padding `0 var(--space-4)`.

- [ ] **Step 5: Chạy test + typecheck**

Run: `npx vitest run src/test/staffShell.test.tsx`
Expected: PASS (3 test).
Run: `npm run typecheck`
Expected: không lỗi.

- [ ] **Step 6: Commit**

```bash
git add web/src/components/shell/StaffShell/StaffShell.tsx web/src/components/shell/StaffShell/StaffShell.css web/src/test/staffShell.test.tsx
git commit -m "feat(web): rebuild staff shell sidebar and header"
```

---

### Task 3: Drawer di động, đóng theo route, footer và README

**Files:**
- Modify: `web/src/components/shell/StaffShell/StaffShell.tsx` (thêm hamburger/backdrop/drawer + effect đóng theo route)
- Modify: `web/src/components/shell/StaffShell/StaffShell.css` (breakpoint 1024, backdrop)
- Modify: `web/src/components/shell/StaffShell/README.md`
- Test: `web/src/test/staffShell.test.tsx` (thêm test)

**Interfaces:**
- Produces: nút `aria-label="Mở menu điều hướng"` (hamburger), backdrop `aria-label="Đóng menu điều hướng"`, `aria-controls="staff-mobile-nav"`.

- [ ] **Step 1: Viết test thất bại**

```tsx
it('hamburger mở drawer, backdrop đóng drawer, điều hướng đóng drawer', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/reception/patients']}>
      <Routes>
        <Route path="/reception/patients" element={<StaffShellHarness />} />
        <Route path="/reception/queue" element={<StaffShellHarness />} />
      </Routes>
    </MemoryRouter>,
  );

  const toggle = screen.getByRole('button', { name: 'Mở menu điều hướng' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Đóng menu điều hướng' })).toBeInTheDocument();

  await user.click(screen.getByRole('link', { name: 'Tổng quan' }));
  expect(screen.getByRole('button', { name: 'Mở menu điều hướng' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});

it('đổi route khi menu avatar đang mở thì menu tự đóng', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/reception/patients']}>
      <Routes>
        <Route path="/reception/patients" element={<StaffShellHarness />} />
        <Route path="/reception/queue" element={<StaffShellHarness />} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: 'Tài khoản nhân viên' }));
  expect(screen.getByRole('menu')).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Tổng quan' }));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});
```

`StaffShellHarness` trong test dựng shell với `getNavItemsForRole(receptionist, useLocation().pathname)`.

- [ ] **Step 2: Chạy test để thấy fail**

Run: `npx vitest run src/test/staffShell.test.tsx`
Expected: FAIL — không có nút `Mở menu điều hướng`.

- [ ] **Step 3: Cài đặt**

- State `const [mobileOpen, setMobileOpen] = useState(false);`
- `useEffect(() => { setMobileOpen(false); setMenuOpen(false); }, [location.pathname]);`
- Hamburger đặt trong `header`, trước `.shell-staff__page-title`, className `shell-staff__menu-toggle`, `aria-controls="staff-mobile-nav"`, `aria-expanded={mobileOpen}`, SVG 3 gạch.
- Sidebar thêm `id="staff-mobile-nav"` và class `shell-staff__sidebar--open` khi `mobileOpen`.
- Backdrop render khi `mobileOpen`:
  `<button type="button" className="shell-staff__backdrop" aria-label="Đóng menu điều hướng" onClick={() => setMobileOpen(false)} />`
- CSS: `.shell-staff__menu-toggle { display:none }`, trong `@media (max-width:1024px)` đặt `display:inline-flex`, `.shell-staff__backdrop { position:fixed; inset:0; background:rgba(15,23,42,.45); border:0; z-index:20 }`.
- README cập nhật props mới (`pageTitle`, `branchLabel`, `user`, `onLogout`), mô tả nav disabled và avatar menu; ghi breakpoint 1024/640.

- [ ] **Step 4: Chạy test + typecheck**

Run: `npx vitest run src/test/staffShell.test.tsx`
Expected: PASS (4 test).
Run: `npm run typecheck`
Expected: không lỗi.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/shell/StaffShell web/src/test/staffShell.test.tsx
git commit -m "feat(web): add staff shell mobile drawer and docs"
```

---

### Task 4: Nối các trang nhân viên vào shell mới

**Files:**
- Modify: `web/src/pages/reception/ReceptionPatientsPage.tsx:275-292`
- Modify: `web/src/pages/reception/ReceptionCheckInPage.tsx:335-391`
- Modify: `web/src/pages/reception/ReceptionBookingPage.tsx:300-322`
- Modify: `web/src/pages/RoleLandingPage.tsx:28-70`
- Modify: `web/src/pages/auth/ChangePasswordPage.tsx:126-147`
- Modify: `web/src/pages/patient/AppointmentsPage.tsx:266-280,614-628`
- Test: `web/src/test/staffShell.test.tsx` (thêm test nối trang), giữ nguyên test cũ

**Interfaces:**
- Consumes: `StaffShell` props từ Task 2, `getStaffRoleLabel` từ Task 1.

- [ ] **Step 1: Viết test thất bại**

Thêm vào `staffShell.test.tsx`:

```tsx
import { ReceptionPatientsPage } from '@/pages/reception/ReceptionPatientsPage';

it('trang Tra cứu bệnh nhân dùng header mới và không còn nút Đăng xuất trên topbar', async () => {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });
  renderWithProviders(<ReceptionPatientsPage />, '/reception/patients');

  expect(await screen.findByText('MediBook')).toBeInTheDocument();
  expect(screen.getByText('Menu chính')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Đăng xuất' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tài khoản nhân viên' })).toBeInTheDocument();
});
```

`renderWithProviders` dựng `QueryClientProvider` + `MemoryRouter` + `AppProviders` theo mẫu `web/src/test/receptionPatients.test.tsx`.

- [ ] **Step 2: Chạy test để thấy fail**

Run: `npx vitest run src/test/staffShell.test.tsx`
Expected: FAIL — chưa có “Menu chính” trên trang, vẫn còn nút Đăng xuất.

- [ ] **Step 3: Sửa từng trang**

- `ReceptionPatientsPage`: bỏ `Đăng xuất` khỏi `topbarRight`; `StaffShell` nhận `pageTitle="Tra cứu bệnh nhân"`, `user={user}`, `onLogout={handleLogout}`, `roleLabel={getStaffRoleLabel(user)}`; bỏ `contextLabel`.
- `ReceptionCheckInPage`: tương tự, `pageTitle="Tiếp nhận & check-in"`, bỏ nút Đăng xuất.
- `ReceptionBookingPage`: `topbarRight` chỉ còn `RealtimeConnectionBadge` (bỏ `reception-branch-chip`, `reception-avatar`, nút Đăng xuất vì shell đã có); `pageTitle="Đặt lịch tại quầy"`, truyền `user`/`onLogout`.
- `RoleLandingPage`: staff branch dùng `pageTitle={title}`, `roleLabel={getStaffRoleLabel(user)}`, `user`, `onLogout={handleLogout}`, `topbarRight` chỉ còn badge realtime.
- `ChangePasswordPage`: nhánh staff dùng `pageTitle="Đổi mật khẩu"`, `roleLabel={getStaffRoleLabel(user)}`, `user`, `onLogout={handleLogout}`; xoá `logoutBtn`.
- `AppointmentsPage`: nhánh `StaffShell` dùng `pageTitle="Danh sách lịch hẹn"`, `roleLabel={getStaffRoleLabel(user)}`, `user`, `onLogout={handleLogout}`; `headerActions` chỉ còn badge realtime.
- Xoá import không dùng (`Button`, `StatusBadge` nếu không còn chỗ khác) để `npm run lint` sạch.

- [ ] **Step 4: Chạy test liên quan**

Run: `npx vitest run src/test/staffShell.test.tsx src/test/receptionPatients.test.tsx src/test/receptionCheckIn.test.tsx src/test/receptionBooking.test.tsx src/test/auth.test.tsx src/test/appointmentsList.test.tsx`
Expected: PASS toàn bộ.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages
git commit -m "feat(web): wire staff pages to shared shell header"
```

---

### Task 5: Xác minh toàn bộ + cập nhật ledger

**Files:**
- Modify: `.superpowers/sdd/2026-12-02-reception-checkin/progress.md` (ghi chú follow-up)
- Modify: `.opencode/plans/2026-12-02-staff-shell-design.md` (nếu có điều chỉnh khi làm)

- [ ] **Step 1: Chạy toàn bộ kiểm tra**

Run: `npm run typecheck`
Expected: không lỗi.
Run: `npm run lint`
Expected: 0 error (warning cũ được phép).
Run: `npm run test`
Expected: tất cả file/test PASS, không flake.
Run: `npm run build`
Expected: build thành công.

- [ ] **Step 2: Kiểm tra DOM thủ công**

Chạy `npm run dev -- --port 5199 --strictPort`, mở `/reception/patients` với tài khoản `reception.demo@medibook.local`:
- Đủ 9 mục, đúng 5 mục “Sắp có” không click được.
- Active “Bệnh nhân”; pill `Cơ sở: Đà Nẵng`; avatar `?` mở menu.
- Thu hẹp ≤1024px: hamburger mở drawer; chọn mục thì drawer đóng.
- ≤640px: pill cơ sở ẩn, avatar vẫn bấm được.
Dừng dev server sau khi kiểm tra.

- [ ] **Step 3: Ghi ledger + commit**

Thêm mục follow-up vào `.superpowers/sdd/2026-12-02-reception-checkin/progress.md`: phạm vi layout nhân viên, kết quả 4 lệnh kiểm tra, ghi chú 5 mục disabled và pill cơ sở hard-code.

```bash
git add .superpowers/sdd/2026-12-02-reception-checkin/progress.md .opencode/plans/2026-12-02-staff-shell-design.md
git commit -m "docs(web): record staff shell redesign verification"
```
