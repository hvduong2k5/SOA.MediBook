# PatientShell

Layout dùng cho cổng Bệnh nhân (top nav, container tối đa `1160px`, kèm bottom nav trên mobile `< 768px`).

## Props
- `brandName?: string` — Tên thương hiệu
- `navItems: NavItem[]` — Danh sách mục điều hướng
- `headerRight?: ReactNode` — Trạng thái realtime, chuông thông báo, menu tài khoản
- `banner?: ReactNode` — Banner cảnh báo (ví dụ `OfflineBanner`)
- `children: ReactNode` — Nội dung chính
