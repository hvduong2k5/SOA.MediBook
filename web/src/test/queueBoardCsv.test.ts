import { describe, expect, it } from 'vitest';
import { buildQueueBoardCsv } from '@/pages/reception/queueBoardCsv';

describe('buildQueueBoardCsv', () => {
  it('có BOM, header và escape dấu phẩy/nháy', () => {
    const csv = buildQueueBoardCsv([
      {
        ticketCode: 'A012',
        patientName: 'Nguyễn Văn "Demo"',
        patientCode: 'BN-1',
        doctorName: 'BS. An',
        roomName: 'Phòng 203, tầng 2',
        checkedInAt: '09:10',
        priorityScore: 300,
        priorityLabel: '300 • Đúng giờ',
        status: 'WAITING',
      },
    ]);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Mã phiếu,Bệnh nhân');
    expect(csv).toContain('"Nguyễn Văn ""Demo"""');
    expect(csv).toContain('"Phòng 203, tầng 2"');
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(2);
  });
});
