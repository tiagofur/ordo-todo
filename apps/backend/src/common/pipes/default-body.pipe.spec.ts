import { DefaultBodyPipe } from './default-body.pipe';

class SomeDto {
  title!: string;
}

describe('DefaultBodyPipe', () => {
  const pipe = new DefaultBodyPipe();

  it('convierte un body ausente tipado con DTO en {}', () => {
    expect(
      pipe.transform(undefined, { type: 'body', metatype: SomeDto }),
    ).toEqual({});
  });

  it('no toca un body presente', () => {
    const body = { title: 'x' };
    expect(pipe.transform(body, { type: 'body', metatype: SomeDto })).toBe(
      body,
    );
  });

  it('no toca @Body("campo") ni params/query', () => {
    expect(
      pipe.transform(undefined, { type: 'body', metatype: String, data: 'x' }),
    ).toBeUndefined();
    expect(
      pipe.transform(undefined, { type: 'query', metatype: SomeDto }),
    ).toBeUndefined();
  });

  it('no toca bodies sin DTO (any/Object)', () => {
    expect(
      pipe.transform(undefined, { type: 'body', metatype: Object }),
    ).toBeUndefined();
  });
});
