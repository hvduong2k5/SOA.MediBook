import { describe, expect, it } from 'vitest';
import { joinVietnameseName, splitVietnameseName } from '@/lib/vietnameseName';

describe('vietnameseName', () => {
  it('tách họ ở token đầu, đệm ở giữa, tên ở token cuối', () => {
    expect(splitVietnameseName('Nguyễn Văn An')).toEqual({
      lastName: 'Nguyễn',
      middleName: 'Văn',
      firstName: 'An',
    });
    expect(splitVietnameseName('Trần Thị Bích Ngọc')).toEqual({
      lastName: 'Trần',
      middleName: 'Thị Bích',
      firstName: 'Ngọc',
    });
    expect(splitVietnameseName('Nguyễn An')).toEqual({ lastName: 'Nguyễn', firstName: 'An' });
    expect(splitVietnameseName('  An  ')).toEqual({ lastName: 'An', firstName: 'An' });
    expect(splitVietnameseName('   ')).toEqual({ lastName: '', firstName: '' });
  });

  it('ghép tên đúng thứ tự hiển thị họ trước', () => {
    expect(
      joinVietnameseName({ lastName: 'Nguyễn', middleName: 'Văn', firstName: 'An' }),
    ).toBe('Nguyễn Văn An');
    expect(joinVietnameseName({ lastName: 'Nguyễn', firstName: 'An' })).toBe('Nguyễn An');
    expect(joinVietnameseName({ firstName: 'An' })).toBe('An');
    expect(joinVietnameseName({})).toBe('');
  });

  it('round-trip giữ nguyên thứ tự tên đầy đủ nhiều token', () => {
    for (const name of ['Nguyễn Văn An', 'Trần Thị Bích Ngọc', 'Lê Walk-In']) {
      expect(joinVietnameseName(splitVietnameseName(name))).toBe(name);
    }
  });
});
