import {
  HttpException,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CircuitBreaker } from './circuit-breaker.decorator';

describe('CircuitBreaker decorator', () => {
  it('does not trip on 4xx business exceptions (402/404)', async () => {
    class PaymentTestService {
      @CircuitBreaker({ failureThreshold: 2, resetTimeout: 60_000 })
      async run(mode: '402' | '404' | 'ok') {
        if (mode === '402') {
          throw new HttpException('Sin créditos', HttpStatus.PAYMENT_REQUIRED);
        }
        if (mode === '404') {
          throw new NotFoundException('Not found');
        }
        return 'ok';
      }
    }

    const svc = new PaymentTestService();
    await expect(svc.run('402')).rejects.toMatchObject({ status: 402 });
    await expect(svc.run('402')).rejects.toMatchObject({ status: 402 });
    await expect(svc.run('404')).rejects.toThrow(NotFoundException);

    // Circuit must remain CLOSED after repeated 4xx business errors
    await expect(svc.run('ok')).resolves.toBe('ok');
  });

  it('opens the circuit after failureThreshold upstream/5xx errors', async () => {
    class UpstreamTestService {
      @CircuitBreaker({ failureThreshold: 2, resetTimeout: 60_000 })
      async run() {
        throw new ServiceUnavailableException('Gemini down');
      }
    }

    const svc = new UpstreamTestService();
    await expect(svc.run()).rejects.toThrow(ServiceUnavailableException);
    await expect(svc.run()).rejects.toThrow(ServiceUnavailableException);

    // 3rd call blocked immediately with circuit OPEN message
    await expect(svc.run()).rejects.toThrow(/currently OPEN/);
  });
});
