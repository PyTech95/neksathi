import { blankPixels } from './frame';

const px = (...vals) => new Uint8ClampedArray(vals.flatMap((v) => [v, v, v, 255]));

test('a black camera frame is not a photo', () => {
  expect(blankPixels(px(0, 0, 0, 0))).toBe(true);
  expect(blankPixels(px(3, 5, 2, 8))).toBe(true);
  expect(blankPixels(new Uint8ClampedArray([]))).toBe(true);
});

test('a dark but real picture is kept', () => {
  expect(blankPixels(px(4, 6, 90, 5))).toBe(false);     // something lit in the picture
  expect(blankPixels(px(30, 35, 28, 40))).toBe(false);  // dim room
  expect(blankPixels(px(200, 180, 150, 120))).toBe(false);
});
