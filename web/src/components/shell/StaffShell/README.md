# StaffShell

Layout dùng chung cho nhân viên y tế / vận hành (Receptionist, Doctor, Admin):
sidebar trắng `248px` (brand MediBook, nhãn "Menu chính", nav theo role, card hỗ
trợ) và header `64px` (tiêu đề màn hình, pill cơ sở, realtime, avatar). Ở
`≤1024px` sidebar chuyển thành drawer mở bằng hamburger.

## Props

- `brandName?: string` — Tên phân hệ, mặc định `MediBook`
- `roleLabel: string` — Nhãn vai trò dưới brand và ở footer
- `pageTitle?: string` — Tiêu đề ngắn trên header; fallback `contextLabel` rồi `roleLabel`
- `contextLabel?: string` — Fallback tương thích cho `pageTitle`
- `branchLabel?: string` — Tên cơ sở ở pill header/footer, mặc định `Đà Nẵng`
- `navItems: NavItem[]` — Menu theo quyền; mục `disabled` render `<span aria-disabled>` kèm nhãn "Sắp có", không phải link
- `user?: CurrentUser | null` — Hiện avatar chữ cái đầu (tối đa 2 ký tự); `null` thì ẩn avatar/menu
- `onLogout?: () => void | Promise<void>` — Gọi khi chọn "Đăng xuất" trong menu avatar
- `topbarRight?: ReactNode` — Cụm trạng thái (ví dụ `RealtimeConnectionBadge`)
- `banner?: ReactNode` — Banner cảnh báo (`OfflineBanner`)
- `children: ReactNode` — Nội dung trang

## Hành vi

- Menu avatar gồm `Đổi mật khẩu` (`/account/password`) và `Đăng xuất`; đóng khi
  click ngoài, nhấn `Escape` hoặc đổi route.
- `≤1024px`: hamburger `Mở menu điều hướng` mở drawer, backdrop `Đóng menu điều
  hướng` đóng drawer; chọn mục nav cũng đóng.
- `≤640px`: ẩn pill cơ sở, giữ avatar.
- Link nội bộ dùng `react-router-dom` (`Link`) nên không reload trang.
