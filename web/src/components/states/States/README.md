# UI States (`Skeleton`, `EmptyState`, `ErrorState`, `ForbiddenState`, `OfflineBanner`)

Nhóm component trạng thái chuẩn cho mọi màn hình:
- `Skeleton`: placeholder khi đang tải (`loading`)
- `EmptyState`: trạng thái rỗng kèm nút hành động tiếp theo (`actionLabel` / `onAction`)
- `ErrorState`: trạng thái lỗi kèm nút thử lại (`onRetry`)
- `ForbiddenState`: lỗi 403 thiếu permission hoặc ngoài data scope
- `OfflineBanner`: cảnh báo mất mạng / SSE reconnect
