# Thiết kế sidebar + header layout nhân viên theo mockup

## Mục tiêu

Nâng cấp `StaffShell` — layout dùng chung cho **bác sĩ, admin, nhân viên tiếp
đón** — về đúng mockup màn "Tra cứu và tạo hồ sơ bệnh nhân": sidebar trắng 248px
có logo, nhãn "Menu chính", các mục điều hướng kèm icon và trạng thái active;
header 64px có tên màn hình bên trái, cụm `Cơ sở` + `Realtime` + avatar bên phải.

## Phạm vi

- `StaffShell` và các màn dùng nó: `/reception/*`, `/doctor/queue`,
  `/admin/catalog`, `/account/password` (khi người dùng là nhân viên).
- Không đổi `PatientShell` (cổng bệnh nhân là bề mặt riêng) và `PublicShell`.
- Không đổi nội dung nghiệp vụ của các trang (bảng, form, modal giữ nguyên).

## Quyết định

- **Một layout nhân viên duy nhất**: sửa `StaffShell`, không tạo shell mới.
  Bác sĩ/admin dùng cùng bố cục, khác bộ nav theo role.
- Brand giữ **MediBook**, mark vuông chữ `M`; dòng phụ dưới brand là nhãn role
  (`Quầy tiếp đón`, `Bác sĩ`, `Quản trị`).
- Pill cơ sở dùng hằng demo `Đà Nẵng` như code hiện tại (chưa có API trả tên cơ sở).
- `Đổi mật khẩu` và `Đăng xuất` chuyển vào menu mở từ avatar cho mọi role nhân
  viên; bỏ khỏi danh sách nav.
- Card "Hỗ trợ / Hướng dẫn sử dụng" ở đáy sidebar: disabled vì chưa có trang.
- Footer: "Hệ thống MediBook • {roleLabel} • {branchLabel}" (không bịa version).

## Nav theo role

- **Receptionist** — 9 mục như mockup; 5 mục chưa có màn hình render dạng
  **disabled + nhãn "Sắp có"**, không phải link nên không tạo link chết:
  1. Tổng quan → `/reception/queue` (enabled)
  2. Bệnh nhân → `/reception/patients` (enabled)
  3. Lịch hẹn → `/reception/book` (enabled)
  4. Tiếp nhận → `/reception/checkin` (enabled)
  5. Hàng đợi → disabled (chưa có màn giám sát hàng đợi riêng)
  6. Lịch bác sĩ → disabled
  7. Hồ sơ khám → disabled
  8. Danh mục → disabled
  9. Cấu hình → disabled
- **Doctor**: Hàng đợi khám → `/doctor/queue` (enabled). `Đổi mật khẩu` vào avatar menu.
- **Admin**: Danh mục nguồn lực → `/admin/catalog` (enabled). `Đổi mật khẩu` vào avatar menu.

## Phương án đã cân nhắc

- **A. Tạo `ReceptionShell` riêng**: cô lập rủi ro cho bác sĩ/admin nhưng nhân
  đôi CSS/hành vi drawer–avatar–header và phá layout chung của khối nhân viên.
  Loại.
- **B. Nâng cấp `StaffShell` dùng chung** (chọn): một nguồn sự thật cho layout
  nhân viên, nav khác nhau theo role, đúng mô hình admin/bác sĩ/tiếp đón chung
  một layout.

## Thiết kế

`web/src/components/shell/StaffShell/StaffShell.tsx` + `.css`:

- Props mới: `pageTitle?`, `branchLabel? = 'Đà Nẵng'`, `user?`, `onLogout?`.
  Giữ `roleLabel`, `navItems`, `topbarRight`, `banner`. `contextLabel` giữ làm
  fallback cho `pageTitle` để không vỡ call site cũ.
- `NavItem` thêm `disabled?: boolean`. Mục disabled render
  `<span aria-disabled="true">` + nhãn "Sắp có", không render `<a>`.
  Mục enabled dùng `<Link>` của react-router (thay `<a>` để không reload trang).
- Icon nav map theo `href` trong shell (không đưa JSX vào `roles.ts`).
- Avatar hiển thị chữ cái đầu của `user.fullName`, mở menu
  `Đổi mật khẩu` (`/account/password`) và `Đăng xuất`; đóng khi click ngoài,
  `Escape`, hoặc đổi route.
- ≤1024px: sidebar thành drawer off-canvas, hamburger trong header, backdrop;
  đóng khi chọn mục hoặc đổi route. ≤640px: ẩn pill cơ sở, giữ avatar.
- A11y: `nav[aria-label="Menu chính"]`, `aria-current="page"`, `aria-disabled`,
  `aria-haspopup="menu"`, `aria-expanded`, focus-visible outline, Escape để đóng.

`web/src/features/auth/roles.ts`: receptionist trả 9 mục kèm `disabled`; bỏ
`Đổi mật khẩu` khỏi nav của cả 3 role nhân viên.

Trang dùng shell:

| Trang | `pageTitle` | Ghi chú |
| --- | --- | --- |
| `/reception/queue` | Tổng quan | RoleLandingPage |
| `/reception/checkin` | Tiếp nhận & check-in | |
| `/reception/patients` | Tra cứu bệnh nhân | |
| `/reception/book` | Đặt lịch tại quầy | |
| `/doctor/queue` | Hàng đợi khám | RoleLandingPage |
| `/admin/catalog` | Danh mục nguồn lực | RoleLandingPage |
| `/account/password` | Đổi mật khẩu | mọi role nhân viên |

Mỗi trang bỏ nút `Đăng xuất` khỏi `topbarRight`, chỉ còn badge realtime; truyền
`user` + `onLogout` xuống shell.

## Test

- Thêm `web/src/test/staffShell.test.tsx`: receptionist thấy đủ 9 mục, đúng 5 mục
  disabled và không phải link, active theo route, pill cơ sở, avatar initials,
  menu đổi mật khẩu/đăng xuất, hamburger mở drawer; doctor/admin thấy nav riêng.
- Cập nhật test hiện có nếu phụ thuộc nút `Đăng xuất` trên topbar.
- Chạy `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`.

## Rủi ro / giới hạn

- Bác sĩ/admin đổi giao diện sidebar (navy → trắng) theo yêu cầu dùng chung layout.
- 5 mục "Sắp có" là placeholder trực quan, cần thay bằng route thật khi có màn hình.
- Pill cơ sở hard-code `Đà Nẵng`; khi Provider Service trả tên cơ sở thì truyền
  `branchLabel` từ dữ liệu.
- `Hàng đợi` để disabled dù `/reception/queue` là bảng điều phối, vì chưa có màn
  giám sát hàng đợi riêng; nếu muốn gộp, chỉ cần đổi `disabled: false` và trỏ
  cùng `/reception/queue`.
