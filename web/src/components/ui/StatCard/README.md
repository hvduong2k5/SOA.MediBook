# StatCard

Thẻ tổng quan hiển thị nhãn, số đếm/giá trị lớn và dòng mô tả ngắn từ dữ liệu thật do caller truyền vào (component không tự tính số liệu).

## Props
- `label: string` — Tiêu đề thẻ (ví dụ: "Sẵn sàng")
- `value: ReactNode` — Giá trị chính (thường là số đếm)
- `detail?: string` — Dòng mô tả phụ
- `href?: string` — Chỉ truyền khi có đích thật (anchor trong trang hoặc route); khi có sẽ render link "Xem chi tiết →"
- `linkLabel?: string` — Nhãn link tùy chỉnh (mặc định: "Xem chi tiết →")
- `testId?: string` — Gắn `data-testid` lên thẻ
