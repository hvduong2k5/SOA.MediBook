# RealtimeConnectionBadge

Hiển thị trạng thái kết nối SSE (`connected` | `reconnecting` | `offline`) bằng cả biểu tượng và chữ, kèm thời gian đồng bộ gần nhất (`lastSyncAt`).

## Props

| Prop | Kiểu | Mô tả |
|---|---|---|
| `status` | `'connected' \| 'reconnecting' \| 'offline'` | Trạng thái kết nối SSE hiện tại |
| `lastSyncAt` | `string \| null` (tùy chọn) | Thời điểm ISO nhận event/heartbeat gần nhất |

## Ví dụ

```tsx
const { status, lastSyncAt } = useRealtime();
<RealtimeConnectionBadge status={status} lastSyncAt={lastSyncAt} />
```
