# DetailInfoGrid

Lưới ô label/value chỉ-đọc cho popup chi tiết (danh tính/BHYT, địa chỉ,
liên hệ khẩn cấp...). Caller tự truyền `items` suy ra từ dữ liệu API thật;
ô thiếu giá trị hiển thị `—`, không bịa dữ liệu mẫu. `value` nhận `ReactNode`
nên nhúng được `StatusBadge`; `hint` hiển thị chú thích mờ dưới giá trị.
