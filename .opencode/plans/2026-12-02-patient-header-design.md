# Thiết kế header layout bệnh nhân đã đăng nhập

## Mục tiêu

Đưa header của layout bệnh nhân (`PatientShell`) về đúng mockup: brand MediBook,
nav ngang 5 mục có gạch chân khi active, badge số thông báo chưa đọc, khối danh
tính bệnh nhân (tên + mã BN + avatar chữ cái), menu tài khoản và drawer di động.

## Phạm vi

- Chỉ `PatientShell` và các trang bệnh nhân dùng shell này.
- Không đổi sidebar/topbar của staff và reception.
- Giữ brand **MediBook**, không đổi thành "CLINIC APPOINTMENT".

## Quyết định

- Nav bệnh nhân rút còn 5 mục như mockup: Tổng quan, Lịch hẹn, Theo dõi khám,
  Hồ sơ, Thông báo.
  - `Hồ sơ` trỏ `/patient/profile` và active cả khi ở `/patient/history`.
  - `/patient/history` vẫn vào được qua nút "Lịch sử khám" ở header trang Hồ sơ.
  - `/patient/book` vẫn vào được qua CTA "Đặt lịch khám" ở Dashboard/Lịch hẹn.
- `Đổi mật khẩu` và `Đăng xuất` chuyển vào menu mở từ avatar (không còn nút
  Đăng xuất rời trên header).
- Badge thông báo chỉ hiện khi số chưa đọc > 0.
- Mobile: nút hamburger mở drawer chứa 5 nav item; bỏ thanh điều hướng dưới.

## Dữ liệu

- `PatientShell` nhận `user` + `onLogout` từ trang (không import `AuthContext`
  để tránh vòng import với barrel `@/components`).
- Shell tự query:
  - `['patients', 'me']` → `fullName`, `patientCode` (trùng key với Dashboard/
    Hồ sơ nên không phát sinh request thừa).
  - `['notifications', 'unread']` → `GET /v1/notifications?isRead=false&pageSize=1`,
    lấy `total`. Key nằm dưới prefix `notifications` nên invalidate từ SSE và
    trang Thông báo vẫn cập nhật badge.

## Hệ quả

- Các trang bệnh nhân bỏ badge `Thông báo (N)` và nút `Đăng xuất` khỏi
  `headerRight`, chỉ còn `RealtimeConnectionBadge`.
- Trang Thông báo và Lịch sử khám phát sinh thêm 1–2 request header (đã cache
  theo key chung).
- Test cập nhật: badge thông báo, đăng xuất qua menu avatar.

## Rủi ro / giới hạn

- Badge dựa vào `total` của API list; mock hiện trả `total = items.length` sau
  khi lọc `isRead=false`, khớp cách dùng.
- Nếu bệnh nhân chưa có hồ sơ (`patients/me` 404) thì header dùng `user.fullName`
  và ẩn mã BN.
