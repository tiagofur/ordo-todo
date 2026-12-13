import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { GlobalExceptionFilter } from './global-exception.filter';

describe('GlobalExceptionFilter (headersSent)', () => {
  function mockHost(headersSent: boolean) {
    const reply = jest.fn();
    const response = { headersSent };
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({}),
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;
    const httpAdapterHost = {
      httpAdapter: {
        reply,
        getRequestUrl: () => '/x',
      },
    } as unknown as HttpAdapterHost;
    return { host, httpAdapterHost, reply };
  }

  it('should reply normally when headers are not sent', () => {
    const { host, httpAdapterHost, reply } = mockHost(false);
    const filter = new GlobalExceptionFilter(httpAdapterHost);
    filter.catch(new Error('boom'), host);
    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ statusCode: HttpStatus.INTERNAL_SERVER_ERROR }),
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  });

  it('should log and skip the reply when the response was committed', () => {
    const { host, httpAdapterHost, reply } = mockHost(true);
    const filter = new GlobalExceptionFilter(httpAdapterHost);
    const warn = jest
      .spyOn(
        (filter as unknown as { logger: { warn: jest.Mock } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    filter.catch(new Error('boom'), host);

    expect(reply).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Exception after response committed'),
      expect.any(String),
    );
    warn.mockRestore();
  });

  // ODD 012 S4: el payload accionable de los límites de plan debe llegar
  // íntegro al cliente (plan, resource, limit, upgradeUrl), no solo
  // message/error/code.
  it('preserva los campos extra de una HttpException de objeto en el cuerpo serializado', () => {
    const { host, httpAdapterHost, reply } = mockHost(false);
    const filter = new GlobalExceptionFilter(httpAdapterHost);
    const exception = new HttpException(
      {
        message: 'Llegaste al límite de 1 espacios de trabajo en el plan Free.',
        error: 'PLAN_LIMIT_REACHED',
        plan: 'free',
        resource: 'workspaces',
        limit: 1,
        upgradeUrl: '/settings/billing',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );

    filter.catch(exception, host);

    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        message: expect.stringContaining('Llegaste al límite'),
        error: 'PLAN_LIMIT_REACHED',
        plan: 'free',
        resource: 'workspaces',
        limit: 1,
        upgradeUrl: '/settings/billing',
      }),
      HttpStatus.PAYMENT_REQUIRED,
    );
  });
});

describe('GlobalExceptionFilter (status mapping)', () => {
  function run(exception: unknown, env = 'test') {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = env;
    const reply = jest.fn();
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({}),
        getResponse: () => ({ headersSent: false }),
      }),
    } as unknown as ArgumentsHost;
    const filter = new GlobalExceptionFilter({
      httpAdapter: { reply, getRequestUrl: () => '/x' },
    } as unknown as HttpAdapterHost);
    try {
      filter.catch(exception, host);
    } finally {
      process.env.NODE_ENV = prev;
    }
    const [, body, status] = reply.mock.calls[0];
    return { body, status };
  }

  it('usa el texto del status como error cuando la HttpException no lo trae', () => {
    const { body, status } = run(
      new HttpException(
        { message: 'Nombre inválido', code: 'INVALID_NAME' },
        400,
      ),
    );
    expect(status).toBe(400);
    expect(body.error).toBe('Bad Request');
    expect(body.code).toBe('INVALID_NAME');
  });

  it('etiqueta bien una HttpException con payload string (429)', () => {
    const { body, status } = run(new HttpException('Too many attempts', 429));
    expect(status).toBe(429);
    expect(body.error).toBe('Too Many Requests');
  });

  it('mapea PrismaClientValidationError a 400 sin filtrar detalles internos', () => {
    const err = new Prisma.PrismaClientValidationError(
      'Invalid `this.prisma.x.findUnique()` invocation in /srv/app/dist/x.js',
      { clientVersion: '7' },
    );
    const { body, status } = run(err);
    expect(status).toBe(400);
    expect(JSON.stringify(body)).not.toContain('prisma');
  });

  it('mapea P2023 (id con formato inválido) a 400 y no expone el mensaje', () => {
    const err = new Prisma.PrismaClientKnownRequestError(
      'Inconsistent column data: /srv',
      {
        code: 'P2023',
        clientVersion: '7',
      },
    );
    const { body, status } = run(err);
    expect(status).toBe(400);
    expect(body.message).not.toContain('/srv');
  });

  it.each([
    ['Task not found', 404],
    ['Usuário não encontrado', 404],
    ['Unauthorized', 403],
    ['User is not a member of this workspace', 403],
    ['Task is not deleted', 400],
    ['No active timer session found', 400],
    ['User ID is required', 400],
    ['Task cannot depend on itself', 400],
    ['Score must be between 0 and 1', 400],
  ])('mapea el error de dominio "%s" a %d', (msg, expected) => {
    const { body, status } = run(new Error(msg), 'production');
    expect(status).toBe(expected);
    expect(body.message).toBe(msg);
  });

  it('no mapea errores de programación (TypeError) y oculta el mensaje en producción', () => {
    const { body, status } = run(
      new TypeError("Cannot read properties of undefined (reading 'x')"),
      'production',
    );
    expect(status).toBe(500);
    expect(body.message).toBe('Internal server error');
  });
});
