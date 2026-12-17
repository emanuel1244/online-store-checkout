import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { DomainError, DomainErrorCode } from '../../../domain/errors/domain-error';
import { Result } from '../../../shared/result';

const STATUS_BY_CODE: Record<DomainErrorCode, HttpStatus> = {
  VALIDATION_ERROR: HttpStatus.BAD_REQUEST,
  PRODUCT_NOT_FOUND: HttpStatus.NOT_FOUND,
  CUSTOMER_NOT_FOUND: HttpStatus.NOT_FOUND,
  TRANSACTION_NOT_FOUND: HttpStatus.NOT_FOUND,
  ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
  DELIVERY_NOT_FOUND: HttpStatus.NOT_FOUND,
  PRODUCT_INACTIVE: HttpStatus.UNPROCESSABLE_ENTITY,
  INSUFFICIENT_STOCK: HttpStatus.CONFLICT,
  TRANSACTION_NOT_PAYABLE: HttpStatus.CONFLICT,
  IDEMPOTENCY_CONFLICT: HttpStatus.CONFLICT,
  INVALID_EVENT_SIGNATURE: HttpStatus.UNAUTHORIZED,
  EVENT_MISMATCH: HttpStatus.UNPROCESSABLE_ENTITY,
  PAYMENT_REJECTED_BY_PROVIDER: HttpStatus.UNPROCESSABLE_ENTITY,
  PAYMENT_PROVIDER_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
};

export const toHttpException = (error: DomainError): HttpException =>
  new HttpException(
    { statusCode: STATUS_BY_CODE[error.code], error: error.code, message: error.message },
    STATUS_BY_CODE[error.code],
  );

/** End of the railway for HTTP: success returns the value, failure becomes the mapped HTTP error. */
export const unwrap = <T>(result: Result<T, DomainError>): T => {
  if (!result.success) {
    throw toHttpException(result.error);
  }
  return result.value;
};

/** Unexpected errors never leak internals: the client gets a generic 500, details go to the log. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('UnhandledError');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      response.status(exception.getStatus()).json(exception.getResponse());
      return;
    }
    this.logger.error(exception instanceof Error ? exception.message : 'Unknown error');
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'INTERNAL_ERROR',
      message: 'Unexpected error',
    });
  }
}
