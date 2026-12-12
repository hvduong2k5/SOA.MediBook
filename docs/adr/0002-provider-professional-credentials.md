# Quản lý chứng chỉ hành nghề và tài liệu xác minh

Ngày: 11/12/2026. Trạng thái: áp dụng cho PR #166, bổ sung thiết kế Provider ban đầu trong commit `6c387a1`.

## Phạm vi và tương thích

Provider triển khai 9 operation bảo vệ dưới `/api/v1/provider/credentials`: list, create, detail, update, verify/reject, verification history, request document upload, complete document upload và request document download. Tổng HTTP operation Provider tăng từ 67 lên 76. Không đưa chứng chỉ vào public Doctor DTO. Đây là chứng chỉ hành nghề, không phải credential đăng nhập IAM hay F007/F008.

Người dùng đã chọn giữ tương thích `/v1`: quy trình xác minh và event kết quả được bổ sung trước; không chặn publish lịch hoặc đặt lịch hiện có bằng trạng thái chứng chỉ. `provider.verified` trong bản phác thảo được cụ thể hóa thành event có version `provider.doctor.credential.verified.v1`; consumer/quy tắc cấp quyền đặt lịch cần phiên triển khai riêng, không được suy diễn từ việc có bảng credentials.

## Quyền và trạng thái

- Admin có `doctor.manage/GLOBAL` tạo, đọc, sửa metadata, tải tài liệu và duyệt/từ chối. Không được tự duyệt chứng chỉ của bác sĩ liên kết với chính userId của mình.
- Bác sĩ có `doctor.profile.read.self/SELF` đọc chứng chỉ, lịch sử và yêu cầu tải tài liệu của mình. `doctor.profile.update.self/SELF` cho phép tạo/sửa metadata và nộp tài liệu của mình, không cho phép quyết định xác minh. BRANCH/ASSIGNED không cấp quyền xem chứng chỉ.
- Bản ghi mới PENDING. VERIFIED/REJECTED chỉ được đặt qua operation verify có reason. Sửa metadata đưa về PENDING, xóa kết quả hiện hành và gỡ tài liệu hiện hành, giữ lịch sử cũ. Tài liệu chỉ chứng minh cho metadata lúc được nộp, nên revision mới phải upload và hoàn tất tài liệu mới trước khi duyệt VERIFIED. Mọi mutation dùng expectedVersion; create, verify, upload preparation và completion hỗ trợ Idempotency-Key theo principal + operation + path + body, TTL 48 giờ. Kiểm tra quyền trước replay.
- `doctors.license_number` là field khai báo legacy được giữ để tương thích, không phải bằng chứng đã xác minh và không tự đồng bộ với từng chứng chỉ. Nguồn sự thật của kết quả xác minh là credentials + revision + lịch sử và version tài liệu. Không suy luận VERIFIED từ việc có license_number.
- Duyệt VERIFIED cần tài liệu đã hoàn tất, ngày cấp không nằm trong tương lai và chứng chỉ chưa hết hạn theo Asia/Ho_Chi_Minh. Từ chối không cần có tài liệu. Quyết định, snapshot metadata/tài liệu, audit và outbox ghi trong cùng transaction. Sửa sau khi duyệt không sửa hoặc xóa lịch sử.

## Tài liệu riêng tư

- S3-compatible storage có bucket private và bật versioning. Provider dùng AWS SDK v3 chính thức để ký URL; không lưu file vào DB và không nhận URL/object key tùy ý từ client.
- Chấp nhận PDF, JPEG, PNG, tối đa 10 MiB. Upload URL sống 5 phút, ràng buộc checksum SHA-256 và kích thước. Completion kiểm tra đối tượng tồn tại, kích thước/type/checksum và version ID; lưu version ID cố định. Việc ghi đè object sau đó không thay tài liệu đã hoàn tất/đã duyệt.
- URL download sống 60 giây, tải đúng version đã lưu, trả dạng attachment. Mỗi lần cấp URL phải kiểm tra quyền và ghi audit; response Cache-Control no-store. URL là bearer capability tới khi hết hạn, không đưa vào audit/log/event.
- Thiếu cấu hình, bucket không bật versioning hoặc storage lỗi trả 503 cho thao tác tài liệu; API Provider hiện hữu vẫn chạy. SDK request có timeout và không giữ global write lock khi gọi storage.
- Upload retry cùng key trả cùng URL cho tới hết TTL idempotency; nếu URL 5 phút đã hết hạn, client dùng key mới để xin upload mới. Chỉ hoàn tất được upload thuộc đúng credential và revision, tối đa 10 upload chưa hết hạn cho một credential. Hạ tầng cần quota/bảo trì object orphan và retention chứng chỉ phù hợp môi trường thực tế.

## Audit và event

Audit credential chỉ lưu ID, hành động, version, trạng thái trước/sau và reason. Không lưu số chứng chỉ, issuer, file name, object key, signed URL hoặc payload tài liệu vào audit/log. Số chứng chỉ và metadata gốc nằm trong bảng nghiệp vụ riêng tư; snapshot quyết định cũng chỉ được đọc qua quyền credential.

Event `provider.doctor.credential.verified.v1` chứa doctorId, credentialId, credentialVersion và verificationId; không có số chứng chỉ/tài liệu/userId. Outbox dùng publisher confirm, retry và DLQ hiện có. Event không tự cấp quyền trong IAM hoặc Scheduling.

## Nguồn kỹ thuật

- [AWS SDK S3 presigner](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-request-presigner/): ký upload/download, ký checksum header.
- [RustFS S3 compatibility](https://docs.rustfs.com/en/administration/protocols/s3): storage S3-compatible dùng cho local/CI, hỗ trợ versioning và SigV4. Runtime có thể dùng S3 hoặc storage tương thích có các khả năng trên.
