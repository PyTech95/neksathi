import { waNumber } from './whatsapp';

test('a WhatsApp number always gets its country code', () => {
  expect(waNumber('9711123456')).toBe('919711123456');
  expect(waNumber('09711123456')).toBe('919711123456');
  expect(waNumber('+91 97111 23456')).toBe('919711123456');
  expect(waNumber('919711123456')).toBe('919711123456');
  expect(waNumber('+1 415 555 0100')).toBe('14155550100');
  expect(waNumber('')).toBe('');
  expect(waNumber('12345')).toBe('');
  expect(waNumber(undefined)).toBe('');
});
