import { BadRequestException } from '@nestjs/common';
import {
  OptionalDatePipe,
  OptionalNonNegativeIntPipe,
} from './query-validation.pipes';

describe('OptionalDatePipe', () => {
  const pipe = new OptionalDatePipe();
  it('deja pasar ausentes y fechas válidas sin cambiarlas', () => {
    expect(pipe.transform(undefined)).toBeUndefined();
    expect(pipe.transform('2026-12-13')).toBe('2026-12-13');
    expect(pipe.transform('2026-12-13T10:00:00Z')).toBe('2026-12-13T10:00:00Z');
  });
  it('rechaza fechas inválidas y arrays con 400', () => {
    expect(() => pipe.transform('notadate')).toThrow(BadRequestException);
    expect(() => pipe.transform(['2026-01-01', 'x'])).toThrow(
      BadRequestException,
    );
  });
});

describe('OptionalNonNegativeIntPipe', () => {
  const pipe = new OptionalNonNegativeIntPipe();
  it('deja pasar ausentes y enteros válidos', () => {
    expect(pipe.transform(undefined)).toBeUndefined();
    expect(pipe.transform('10')).toBe('10');
    expect(pipe.transform(0)).toBe(0);
  });
  it('rechaza NaN, negativos y texto con 400', () => {
    expect(() => pipe.transform('abc')).toThrow(BadRequestException);
    expect(() => pipe.transform('-1')).toThrow(BadRequestException);
    expect(() => pipe.transform(Number.NaN)).toThrow(BadRequestException);
    expect(() => pipe.transform(-3)).toThrow(BadRequestException);
  });
});
