import { ArgumentMetadata, Injectable, PipeTransform } from '@nestjs/common';

/**
 * Express 5 deja `req.body` en `undefined` cuando la petición no trae cuerpo,
 * y `ValidationPipe` no valida `undefined`: el DTO llegaba vacío al servicio
 * y terminaba en un 500 ("Cannot read properties of undefined"). Este pipe,
 * registrado antes de `ValidationPipe`, sustituye el cuerpo ausente por `{}`
 * para que las reglas del DTO (campos requeridos) respondan 400.
 *
 * Solo actúa sobre `@Body()` completo tipado con una clase DTO; un
 * `@Body('campo')` ausente sigue llegando como `undefined`.
 */
@Injectable()
export class DefaultBodyPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (
      value === undefined &&
      metadata.type === 'body' &&
      !metadata.data &&
      typeof metadata.metatype === 'function' &&
      ![Object, String, Number, Boolean, Array].includes(
        metadata.metatype as never,
      )
    ) {
      return {};
    }
    return value;
  }
}
