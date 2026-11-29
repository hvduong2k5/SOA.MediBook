# Chọn runtime cho Provider Service

**Trạng thái** Đã chốt cho Provider Service

## Bối cảnh

MediBook gồm các service có ranh giới triển khai và cơ sở dữ liệu riêng. API Gateway, Identity và Scheduling tích hợp với Provider qua HTTP và RabbitMQ theo các hợp đồng trong repo.

## Quyết định

Provider Service dùng NestJS 12 và TypeScript trên Node.js, cùng PostgreSQL 17 cho `provider_db`. Dùng driver `pg` để truy cập SQL và transaction. Source của Provider nằm trong `service/provider-service/src`.

Mỗi service có thể chọn framework và ngôn ngữ riêng. Các đội thống nhất trên OpenAPI, AsyncAPI, quy ước xác thực, correlation ID và các yêu cầu vận hành. Service trao đổi DTO và event theo hợp đồng, giữ schema lưu trữ và kiểu dữ liệu triển khai trong phạm vi sở hữu.

## Hệ quả

Provider có lockfile, lệnh build và kiểm tra sức khỏe riêng. Một stack chung có thể giảm chi phí onboarding và vận hành khi nhiều đội dùng cùng công cụ. Khi có stack khác nhau, kiểm thử tích hợp dựa trên giao thức và hợp đồng giữa các service.

[OpenAPI](../../api-contract/api-contract.yaml) · [AsyncAPI](../../api-contract/event-api.yaml) · [README Provider Service](../../service/provider-service/readme.md)
