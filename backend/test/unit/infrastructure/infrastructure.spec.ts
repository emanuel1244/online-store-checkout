import { ArgumentsHost, HttpException, NotFoundException } from '@nestjs/common';
import { AllExceptionsFilter, toHttpException, unwrap } from '../../../src/adapters/inbound/http/http-errors';
import { Errors } from '../../../src/domain/errors/domain-error';
import { loadConfig } from '../../../src/infrastructure/configuration/app-config';
import { PrismaService } from '../../../src/infrastructure/database/prisma.service';
import { RandomReferenceGenerator, SystemClock } from '../../../src/infrastructure/system/system.adapters';
import { err, ok } from '../../../src/shared/result';

const env = {
  DATABASE_URL: 'postgresql://x',
  CORS_ORIGINS: 'http://a.com, http://b.com,',
  PAYMENT_API_URL: 'https://api-sandbox.example/v1/',
  PAYMENT_PUBLIC_KEY: 'pub_test_1',
  PAYMENT_PRIVATE_KEY: 'prv_test_1',
  PAYMENT_EVENTS_SECRET: 'test_events_1',
  PAYMENT_INTEGRITY_SECRET: 'test_integrity_1',
};

describe('loadConfig', () => {
  it('parses values and applies defaults', () => {
    const config = loadConfig({ ...env, PORT: '4000', BASE_FEE_IN_CENTS: '100' });
    expect(config.port).toBe(4000);
    expect(config.nodeEnv).toBe('development');
    expect(config.corsOrigins).toEqual(['http://a.com', 'http://b.com']);
    expect(config.checkout).toMatchObject({ baseFeeInCents: 100, shippingCostInCents: 1_000_000, currency: 'COP' });
    expect(config.paymentProvider.apiUrl).toBe('https://api-sandbox.example/v1');
  });

  it('fails fast on missing, invalid or production values', () => {
    expect(() => loadConfig({ ...env, PAYMENT_PRIVATE_KEY: ' ' })).toThrow('PAYMENT_PRIVATE_KEY');
    expect(() => loadConfig({ ...env, PORT: '-1' })).toThrow('PORT');
    expect(() => loadConfig({ ...env, PAYMENT_PUBLIC_KEY: 'pub_prod_1' })).toThrow('Sandbox');
    expect(() => loadConfig({ ...env, PAYMENT_API_URL: 'https://production.example/v1' })).toThrow('Sandbox');
  });
});

describe('HTTP error mapping', () => {
  it.each([
    [Errors.productNotFound(), 404],
    [Errors.insufficientStock(), 409],
    [Errors.productInactive(), 422],
    [Errors.invalidEventSignature(), 401],
    [Errors.paymentProviderUnavailable(), 503],
    [Errors.validation('x'), 400],
  ])('maps %o to %i', (error, status) => {
    const exception = toHttpException(error);
    expect(exception.getStatus()).toBe(status);
    expect(exception.getResponse()).toEqual({ statusCode: status, error: error.code, message: error.message });
  });

  it('unwrap returns values and throws mapped errors', () => {
    expect(unwrap(ok(1))).toBe(1);
    expect(() => unwrap(err(Errors.orderNotFound()))).toThrow(HttpException);
  });
});

describe('AllExceptionsFilter', () => {
  const run = (exception: unknown) => {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
    new AllExceptionsFilter().catch(exception, host);
    return { status, json };
  };

  it('passes HTTP exceptions through', () => {
    const { status, json } = run(new NotFoundException('nope'));
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ message: 'nope' }));
  });

  it.each([new Error('db password=secret leaked'), 'boom'])('hides internal details of %p', (exception) => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { status, json } = run(exception);
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({ statusCode: 500, error: 'INTERNAL_ERROR', message: 'Unexpected error' });
  });
});

describe('System adapters', () => {
  it('generates unique, unguessable references', () => {
    const generator = new RandomReferenceGenerator();
    const refs = new Set(Array.from({ length: 100 }, () => generator.next()));
    expect(refs.size).toBe(100);
    expect([...refs][0]).toMatch(/^TX-[0-9A-Z]+-[0-9A-F]{16}$/);
  });

  it('clock returns the current time and sleeps', async () => {
    const clock = new SystemClock();
    expect(Math.abs(clock.now().getTime() - Date.now())).toBeLessThan(1000);
    await expect(clock.sleep(1)).resolves.toBeUndefined();
  });
});

describe('PrismaService', () => {
  it('reports healthy when the query succeeds', async () => {
    const service = new PrismaService({ datasources: { db: { url: 'postgresql://u:p@127.0.0.1:1/x' } } });
    jest.spyOn(service, '$queryRaw').mockResolvedValueOnce([1] as never);
    expect(await service.isHealthy()).toBe(true);
  });

  it('reports unhealthy when the query fails', async () => {
    const service = new PrismaService({ datasources: { db: { url: 'postgresql://u:p@127.0.0.1:1/x' } } });
    jest.spyOn(service, '$queryRaw').mockRejectedValueOnce(new Error('down'));
    expect(await service.isHealthy()).toBe(false);
    await service.onModuleDestroy();
  });
});
