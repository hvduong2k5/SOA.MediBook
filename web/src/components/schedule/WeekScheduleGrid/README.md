# WeekScheduleGrid

Lưới lịch tuần dùng chung: hàng theo đối tượng, cột theo ngày. Mỗi ô ca hiển
thị giờ bắt đầu–kết thúc, chip trạng thái `StatusBadge` và mỗi dòng riêng cho
phòng khám/chuyên khoa; chip nghỉ phép; ô trống có nút "+ Thêm ca" dạng dashed
để tạo ca cho ngày đó. Bảng cuộn ngang trên màn nhỏ. Component thuần hiển thị,
không tự gọi API.

## Props

- `columns: WeekScheduleGridColumn[]` — các cột ngày (`label` thứ, `subLabel` ngày tháng)
- `rows: WeekScheduleGridRow[]` — blocks/chips nghỉ phép nhóm theo `date`
- `onSelectBlock?` / `onAdd?` + `canAdd?` — chọn ca / thêm ca cho ô trống
- `rowTestId?` / `cellTestId?` / `blockTestId?` / `addTestId?` — tuỳ biến `data-testid` cho test của trang dùng

```tsx
<WeekScheduleGrid
  columns={[{ date: '2026-12-14', label: 'T2', subLabel: '14/12/2026' }]}
  rows={[{ id: doctorId, title: 'BS. Nguyễn Minh An', blocksByDate: { /* ... */ } }]}
  onSelectBlock={(id) => openSchedule(id)}
  onAdd={(rowId, date) => startCreate(rowId, date)}
/>
```
