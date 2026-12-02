import { cleanMobile, fmtPlate } from './plate';

test('number plates are spaced like the real plate', () => {
  expect(fmtPlate('MY56FU4545')).toBe('MY 56 FU 4545');
  expect(fmtPlate('dl 3c ab 1234')).toBe('DL 3 CAB 1234');
  expect(fmtPlate('UP16Z7')).toBe('UP 16 Z 7');
  expect(fmtPlate('MH121234')).toBe('MH 12 1234');
  expect(fmtPlate('22BH1234AA')).toBe('22BH1234AA');   // other formats stay as they are
  expect(fmtPlate('')).toBe('');
});

test('a mobile number must be a real 10-digit Indian number', () => {
  expect(cleanMobile('9876543210')).toBe('9876543210');
  expect(cleanMobile('+91 98765 43210')).toBe('9876543210');
  expect(cleanMobile('098765-43210')).toBe('9876543210');
  expect(cleanMobile('12345')).toBe('');
  expect(cleanMobile('5876543210')).toBe('');
  expect(cleanMobile('')).toBe('');
});
