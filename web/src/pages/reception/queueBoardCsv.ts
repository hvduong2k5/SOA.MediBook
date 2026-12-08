export interface QueueBoardCsvRow {
  ticketCode: string;
  patientName: string;
  patientCode: string;
  doctorName: string;
  roomName: string;
  checkedInAt: string;
  priorityScore: number;
  priorityLabel: string;
  status: string;
}

const HEADERS = [
  'Mã phiếu',
  'Bệnh nhân',
  'Mã bệnh nhân',
  'Bác sĩ',
  'Phòng',
  'Giờ check-in',
  'Ưu tiên',
  'Trạng thái',
];

function escapeCsv(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** CSV UTF-8 (kèm BOM) từ snapshot board đang tải. */
export function buildQueueBoardCsv(rows: QueueBoardCsvRow[]): string {
  const lines = [
    HEADERS.join(','),
    ...rows.map((row) =>
      [
        row.ticketCode,
        row.patientName,
        row.patientCode,
        row.doctorName,
        row.roomName,
        row.checkedInAt,
        row.priorityLabel,
        row.status,
      ]
        .map((value) => escapeCsv(value))
        .join(','),
    ),
  ];

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function downloadQueueBoardCsv(filename: string, csv: string): void {
  if (typeof URL.createObjectURL !== 'function') return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
