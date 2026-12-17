import { Body, Controller, Headers, HttpCode, HttpStatus, Inject, Logger, Post } from '@nestjs/common';
import { ApiOkResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { HandlePaymentEventUseCase } from '../../../application/use-cases/payment-status.use-cases';
import { toHttpException } from '../http/http-errors';

export interface WebhookAck {
  received: true;
  applied?: boolean;
  ignored?: string;
}

/**
 * Provider notifications. Only an invalid signature gets a non-200 answer: any other problem
 * (unknown reference, unsupported event, data mismatch) would never succeed on retry.
 */
@ApiTags('Webhooks')
@Controller('webhooks')
@SkipThrottle()
export class PaymentWebhookController {
  private readonly logger = new Logger('PaymentWebhook');

  constructor(@Inject(HandlePaymentEventUseCase) private readonly handleEvent: HandlePaymentEventUseCase) {}

  @Post('payments')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ schema: { example: { received: true, applied: true } } })
  @ApiUnauthorizedResponse({ description: 'Checksum does not match' })
  async receive(
    @Body() body: unknown,
    @Headers('x-event-checksum') checksum?: string,
  ): Promise<WebhookAck> {
    const result = await this.handleEvent.execute({ body, checksumHeader: checksum });
    if (result.success) {
      this.logger.log(
        `Event ${result.value.transaction.reference} -> ${result.value.transaction.status} (applied=${result.value.applied})`,
      );
      return { received: true, applied: result.value.applied };
    }
    if (result.error.code === 'INVALID_EVENT_SIGNATURE') {
      this.logger.warn('Rejected event with invalid signature');
      throw toHttpException(result.error);
    }
    this.logger.warn(`Ignored event: ${result.error.code}`);
    return { received: true, ignored: result.error.code };
  }
}
