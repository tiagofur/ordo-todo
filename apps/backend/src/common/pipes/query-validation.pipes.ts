import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

/**
 * Valida un query param de fecha opcional sin cambiar su tipo: si viene,
 * debe ser una fecha parseable (ISO 8601). Antes `new Date('basura')`
 * llegaba como Invalid Date a Prisma y respondía 500.
 */
@Injectable()
export class OptionalDatePipe implements PipeTransform {
  transform(value: unknown): unknown {
    if (value === undefined || value === null || value === '') return value;
    if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) {
      throw new BadRequestException('Invalid date: use ISO 8601 (YYYY-MM-DD)');
    }
    return value;
  }
}

/**
 * Valida un query param entero no negativo opcional (limit, offset, days…)
 * sin cambiar su tipo. Antes `parseInt('abc')` producía NaN y Prisma
 * respondía 500 en `take`/`skip`.
 */
@Injectable()
export class OptionalNonNegativeIntPipe implements PipeTransform {
  transform(value: unknown): unknown {
    if (value === undefined || value === null || value === '') return value;
    const ok =
      (typeof value === 'string' && /^\d+$/.test(value)) ||
      (typeof value === 'number' && Number.isInteger(value) && value >= 0);
    if (!ok) {
      throw new BadRequestException('Expected a non-negative integer');
    }
    return value;
  }
}
