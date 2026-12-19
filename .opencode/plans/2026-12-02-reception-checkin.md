# Kế hoạch — Check-in bệnh nhân có lịch (#65)

Spec: `.opencode/plans/reception-checkin-design.md`

## Task 1: Types + endpoints
- `web/src/api/types.ts`: `QueueTicket` mở rộng optional; `QueueTicketStatus` thêm LATE/TRANSFERRED; `CheckIn`, `CheckInRequest`, `ReasonRequest`; `Appointment.queueTicketId`.
- `web/src/api/endpoints/queue.ts`: `listCheckIns`, `checkInPatient`, `markQueueTicketLate`, `markQueueTicketNoShow`, `listQueueTickets` (staff, filter branch/date/status).
- Test: `web/src/test/checkInContract.test.ts`.

## Task 2: Mock handlers + fixtures
- `web/src/mocks/handlers.ts`: GET/POST check-ins, mark-late/no-show, staff list queue tickets; scope BRANCH; idempotency; grace 15'; same-day; already checked-in 409; ticket numbering.
- Fixtures: appointment hôm nay cho demo patient + `mockCheckIns`.
- Test: contract test above.

## Task 3: Page shell + search + results + panel
- `web/src/pages/reception/ReceptionCheckInPage.tsx`: topbar, breadcrumb, search, table, panel 3 tiêu chí, locked/empty/error/loading.
- Route `/reception/checkin` + nav.
- Test: `web/src/test/receptionCheckIn.test.tsx` (search, chọn dòng, criteria, disabled khi thiếu chọn).

## Task 4: Check-in + ticket + idempotency + duplicate
- Confirm check-in, success card, print, double-submit 1 request, retry same key, đã check-in.
- Test: payload/header, ticket code, `window.print`, 409 → existing ticket.

## Task 5: Grace + late + no-show + errors
- Countdown/grace 15', chặn check-in sau grace + đề xuất walk-in, mark-late/no-show reason modal, 403/5xx.
- Test: fake timers, 422 GRACE_PERIOD_EXCEEDED, mark-late body, mark-no-show only after grace.

## Task 6: CSS + responsive + print
- `PatientPages.css` classes `.reception-checkin-*`; grid 1fr 380px; breakpoints; print sheet.

## Task 7: Verify + PR
- `npm run test`, `typecheck`, `lint`, `build`; tick #65; push; PR base `dev`, assign `hvduong2k5`, no merge.
