# StaffShell

Layout dùng cho nhân viên y tế / vận hành (Receptionist, Doctor, Admin) gồm sidebar `248px`, topbar hiển thị ngữ cảnh chi nhánh/bác sĩ và vùng nội dung chính.

## Props
- `brandName?: string` — Tên phân hệ
- `roleLabel: string` — Tên vai trò hiển thị dưới brand
- `contextLabel?: string` — Ngữ cảnh chi nhánh/phòng/bác sĩ ở topbar
- `navItems: NavItem[]` — Danh sách menu theo quyền
- `topbarRight?: ReactNode` — Trạng thái SSE, nút đăng xuất/tài khoản
- `banner?: ReactNode` — Banner cảnh báo (`OfflineBanner`)
- `children: ReactNode` — Nội dung trang
