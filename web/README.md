# MediBook Web (React + TypeScript + Vite)

SPA frontend cho 5 vai trò (`Guest`, `Patient`, `Doctor`, `Receptionist`, `Admin`), giao tiếp với backend qua **API Gateway** (`REST` + `SSE`).

## 1. Chạy local & Scripts

```bash
cd web
cp .env.example .env
npm install
npm run dev
```

| Script | Mô tả |
|---|---|
| `npm run dev` | Chạy Vite dev server (mặc định `http://localhost:3000`) |
| `npm run lint` | Kiểm tra ESLint |
| `npm run typecheck` | Kiểm tra TypeScript strict (`tsc --noEmit`) |
| `npm run test` | Chạy Vitest + React Testing Library + MSW |
| `npm run build` | Build production (`tsc -b && vite build`) |
| `npm run gen:api` | Sinh type từ `../api-contract/api-contract.yaml` |

### Biến môi trường (`.env.example`)
- `VITE_API_BASE_URL`: URL gốc của API Gateway (mặc định `http://localhost:8080`)
- `VITE_USE_MOCK`: `true` để bật MSW mock trong trình duyệt khi backend chưa sẵn sàng
- `VITE_SSE_URL`: Endpoint SSE realtime (`/api/v1/realtime/stream`)

## 2. Cấu trúc thư mục

```text
web/src/
├── app/            # App.tsx, providers.tsx, router.tsx, ErrorBoundary.tsx
├── api/            # client.ts, errors.ts, tokenStore.ts, types.ts, endpoints/
├── components/     # Design system & shared UI (KHÔNG gọi API trực tiếp)
│   ├── shell/      # PublicShell, PatientShell, StaffShell, PageHeader
│   ├── ui/         # Button, FormField, Input, Select, DataTable, Modal, Drawer...
│   ├── states/     # States (Skeleton, EmptyState, ErrorState, ForbiddenState, OfflineBanner)
│   └── index.ts    # Barrel export
├── features/       # Hooks/query/logic theo domain (auth, catalog, booking, queue...)
├── pages/          # Route-level pages ghép từ features + components
├── mocks/          # MSW handlers & fixtures (chỉ mock MUST/SHOULD, KHÔNG mock OUT)
├── styles/         # tokens.css, global.css
├── lib/            # env.ts (Zod), correlation.ts, queryClient.ts
├── types/          # Kiểu dữ liệu dùng chung (ProblemDetails, PaginatedResponse...)
└── test/           # Setup Vitest + MSW và unit/integration tests
```

### Example: Chuẩn tổ chức một Shared Component

Mỗi component trong `src/components/{shell,ui,states}/` được tách thành một thư mục gồm 3 file (`ComponentName.tsx`, `ComponentName.css`, `README.md`):

```text
src/components/ui/Button/
├── Button.tsx      # Markup JSX + logic/props TypeScript
├── Button.css      # Style riêng của component (dùng CSS variables từ tokens.css)
└── README.md       # Mô tả mục đích, props và trạng thái hỗ trợ
```

Ví dụ import và sử dụng qua barrel `src/components/index.ts`:

```tsx
import { Button, StatusBadge } from '@/components';

export function ExampleAction() {
  return (
    <div>
      <StatusBadge label="Đã check-in" tone="success" />
      <Button variant="primary" loading={false} onClick={() => {}}>
        Xác nhận
      </Button>
    </div>
  );
}
```

## 3. Quy ước bắt buộc
- **CSS tách file:** không dùng inline `style={{ ... }}` trong JSX; khai báo class trong file `.css` riêng cạnh component/page (chỉ trừ giá trị động tính toán runtime như `width`/`height` của `Skeleton`).
- **Single source of truth:** trạng thái nghiệp vụ lấy từ REST; SSE chỉ báo hiệu thay đổi để refetch snapshot.
- **Bảo mật:** không lưu access/refresh token hoặc PII vào `localStorage`/`sessionStorage`; không log token/PHI.
- **Lỗi API:** map thông báo theo `code` trong Problem Details (`application/problem+json`), không so sánh chuỗi message.

## 4. Tối ưu, E2E Smoke & Deploy Production

### Code splitting & Tối ưu bundle
- Các màn hình theo vai trò (`Patient`, `Reception`, `Doctor`) được lazy-load bằng `React.lazy` + `Suspense` trong `src/app/router.tsx`.
- `vite.config.ts` tách vendor chunks (`react-vendor`, `query-vendor`) để giữ bundle từng chunk gọn nhẹ, không nhúng font file lớn.

### Chạy E2E Smoke (Playwright)
```bash
cd web
# Khi có sẵn backend compose hoặc Vite dev/preview server tại E2E_BASE_URL (mặc định http://localhost:3000)
E2E_BASE_URL=http://localhost:3000 npx playwright test
```

### Build & Deploy Docker/Nginx (1 lệnh)
```bash
docker build -t medibook-web ./web
docker run --rm -p 3000:80 medibook-web
```
`web/nginx.conf` cấu hình:
- SPA fallback (`try_files $uri $uri/ /index.html`) — refresh deep route không bị `404`.
- Cache `immutable` 1 năm cho `/assets/`, `no-cache` cho `index.html`.
- Header bảo mật & CSP cơ bản (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`).
- **Idempotency:** các `POST` giao dịch truyền `Idempotency-Key` (UUID v4) qua `apiClient`.
