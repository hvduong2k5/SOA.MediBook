# PublicShell

Layout dùng cho các trang công khai (Guest): Trang chủ, tra cứu bệnh viện/chuyên khoa/bác sĩ, đăng nhập/đăng ký.

## Props
- `brandName?: string` — Tên thương hiệu ở header/footer (mặc định `MediBook`)
- `navItems?: NavItem[]` — Liên kết điều hướng trên header
- `headerActions?: ReactNode` — Nút CTA/Đăng nhập ở góc phải header
- `footer?: ReactNode` — Nội dung footer tùy chỉnh
- `children: ReactNode` — Nội dung trang
