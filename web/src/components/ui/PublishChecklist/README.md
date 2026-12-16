# PublishChecklist

Panel checklist kiểm tra trước khi xác nhận dùng chung: tiêu đề, badge tiến độ
`x/y ĐẠT (%)`, thanh tiến độ và một hàng cho mỗi mục (nhãn + badge ĐẠT/CHƯA ĐẠT
+ mô tả tuỳ chọn). Component thuần trình bày — caller truyền `items` suy ra từ
dữ liệu thật (ví dụ `summary.checklist` của encounter); không tự bịa điều kiện.

```tsx
<PublishChecklist
  items={summary.checklist}
  title="Checklist hoàn tất"
  subtitle="Tiêu chuẩn kiểm duyệt bắt buộc trước khi khóa snapshot phiên bản"
/>
```
