import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearSealBackground } from '../src/utils/sealImage.ts';

function fill(width: number, height: number, color: [number, number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = color[0];
    data[index + 1] = color[1];
    data[index + 2] = color[2];
    data[index + 3] = color[3];
  }
  return data;
}

function put(data: Uint8ClampedArray, width: number, x: number, y: number, color: [number, number, number, number]) {
  const index = (y * width + x) * 4;
  data[index] = color[0];
  data[index + 1] = color[1];
  data[index + 2] = color[2];
  data[index + 3] = color[3];
}

function at(data: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const index = (y * width + x) * 4;
  return [data[index], data[index + 1], data[index + 2], data[index + 3]];
}

test('white paper behind a red seal becomes transparent', () => {
  const data = fill(8, 8, [255, 255, 255, 255]);
  put(data, 8, 3, 3, [200, 20, 30, 255]);
  const cleared = clearSealBackground(data, 8, 8);
  assert.equal(cleared.changed, true);
  assert.deepEqual(at(cleared.pixels, 8, 0, 0), [0, 0, 0, 0]);
  const ink = at(cleared.pixels, 8, 3, 3);
  assert.ok(ink[3] > 200);
  assert.ok(ink[0] > 160);
  assert.ok(ink[1] < 20);
  assert.ok(ink[2] < 40);
});

test('off-white paper is removed', () => {
  const data = fill(6, 6, [248, 244, 238, 255]);
  put(data, 6, 2, 2, [180, 16, 24, 255]);
  const cleared = clearSealBackground(data, 6, 6);
  assert.equal(at(cleared.pixels, 6, 0, 0)[3], 0);
  assert.ok(at(cleared.pixels, 6, 2, 2)[3] > 200);
});

test('a seal that is already transparent stays unchanged', () => {
  const data = fill(8, 8, [0, 0, 0, 0]);
  put(data, 8, 3, 3, [180, 20, 30, 255]);
  put(data, 8, 4, 3, [255, 80, 80, 180]);
  const cleared = clearSealBackground(data, 8, 8);
  assert.equal(cleared.changed, false);
  assert.equal(cleared.pixels, data);
  assert.deepEqual(at(data, 8, 4, 3), [255, 80, 80, 180]);
});

test('an opaque seal without paper is left alone', () => {
  const data = fill(6, 6, [170, 12, 18, 255]);
  const cleared = clearSealBackground(data, 6, 6);
  assert.equal(cleared.changed, false);
  assert.deepEqual(at(cleared.pixels, 6, 1, 1), [170, 12, 18, 255]);
});

test('paper mixed into the seal edge becomes translucent ink', () => {
  const data = fill(8, 8, [255, 255, 255, 255]);
  put(data, 8, 2, 2, [255, 128, 128, 255]);
  const cleared = clearSealBackground(data, 8, 8);
  const edge = at(cleared.pixels, 8, 2, 2);
  assert.ok(edge[3] > 110 && edge[3] < 145);
  assert.ok(edge[0] > 240);
  assert.ok(edge[1] < 8);
  assert.ok(edge[2] < 8);
});

test('white holes inside an otherwise transparent seal are cleared', () => {
  const data = fill(10, 10, [0, 0, 0, 0]);
  for (let y = 3; y <= 6; y += 1) {
    for (let x = 3; x <= 6; x += 1) put(data, 10, x, y, [255, 255, 255, 255]);
  }
  put(data, 10, 4, 4, [190, 10, 20, 255]);
  const cleared = clearSealBackground(data, 10, 10);
  assert.equal(at(cleared.pixels, 10, 3, 3)[3], 0);
  assert.ok(at(cleared.pixels, 10, 4, 4)[3] > 200);
});
