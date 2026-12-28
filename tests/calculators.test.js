import { expect, test } from "vitest";
import { convertGauge, estimateYardage, spaceChanges } from "../public/js/calculators.js";

test("gauge conversion", () => {
  expect(convertGauge(20, 10, 50)).toBe(100);
  expect(convertGauge(22, 10, 45)).toBe(99);
  expect(() => convertGauge(20, 0, 50)).toThrow();
});
test("yardage", () => {
  expect(estimateYardage(200, 100, 150)).toBe(300);
  expect(estimateYardage(100, 3, 1)).toBe(34);
  expect(() => estimateYardage(100, 0, 1)).toThrow();
});
test("increase and decrease spacing", () => {
  expect(spaceChanges(40, 4)).toEqual([8, 7, 7, 7, 7]);
  expect(spaceChanges(37, 5).reduce((a, b) => a + b, 0)).toBe(32);
  expect(spaceChanges(3, 3)).toEqual([0, 0, 0, 0]);
  expect(() => spaceChanges(10, 0)).toThrow();
  expect(() => spaceChanges(5, 6)).toThrow();
  expect(() => spaceChanges(10.5, 2)).toThrow();
});
