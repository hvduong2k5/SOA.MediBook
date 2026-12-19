# ConfirmModal

Popup xác nhận dùng chung: tiêu đề, mô tả tuỳ chọn (`children`), field lý do
(sửa được hoặc read-only), lỗi hiển thị trong popup và footer Hủy/Xác nhận.
Popup không tự đóng khi xử lý lỗi — caller chỉ gọi `onClose` sau khi thành công.

```tsx
<ConfirmModal
  open={Boolean(target)}
  onClose={() => setTarget(null)}
  title="Phê duyệt đơn nghỉ phép"
  confirmLabel="Xác nhận quyết định"
  confirmLoading={mutation.isPending}
  onConfirm={() => mutation.mutate()}
  error={error}
  reasonLabel="Lý do quyết định"
  reasonId="leave-decision-reason"
  reasonValue={reason}
  onReasonChange={setReason}
/>
```
