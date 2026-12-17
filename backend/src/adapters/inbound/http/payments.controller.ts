import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { ProcessPaymentUseCase } from '../../../application/use-cases/process-payment.use-case';
import {
  GetAcceptanceTokensUseCase,
  GetPaymentStatusUseCase,
} from '../../../application/use-cases/payment-status.use-cases';
import { ErrorResponse, TransactionResponse } from './dto/response.dto';
import { unwrap } from './http-errors';

export class CreatePaymentDto {
  @ApiProperty({ example: 'TX-MJA1B2C3-9F8E7D6C5B4A3921' })
  @Matches(/^TX-[A-Z0-9-]{10,60}$/)
  reference: string;

  @ApiProperty({ description: 'Single-use card token created by the browser with the public key' })
  @Matches(/^tok_[A-Za-z0-9_]{5,100}$/)
  cardToken: string;

  @ApiProperty({ minimum: 1, maximum: 36, example: 1 })
  @IsInt()
  @Min(1)
  @Max(36)
  installments: number;

  @ApiProperty({ description: 'Token of the accepted terms (from acceptance-tokens)' })
  @IsString()
  @MaxLength(2000)
  acceptanceToken: string;

  @ApiProperty({ description: 'Token of the accepted personal data policy' })
  @IsString()
  @MaxLength(2000)
  personalDataAuthToken: string;
}

export class AcceptanceTokensResponse {
  @ApiProperty() acceptanceToken: string;
  @ApiProperty() acceptancePermalink: string;
  @ApiProperty() personalDataAuthToken: string;
  @ApiProperty() personalDataAuthPermalink: string;
}

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    @Inject(ProcessPaymentUseCase) private readonly processPayment: ProcessPaymentUseCase,
    @Inject(GetPaymentStatusUseCase) private readonly paymentStatus: GetPaymentStatusUseCase,
    @Inject(GetAcceptanceTokensUseCase) private readonly acceptanceTokens: GetAcceptanceTokensUseCase,
  ) {}

  @Get('acceptance-tokens')
  @ApiOkResponse({ type: AcceptanceTokensResponse, description: 'Contracts the buyer must accept before paying' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  async tokens(): Promise<AcceptanceTokensResponse> {
    return unwrap(await this.acceptanceTokens.execute());
  }

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiCreatedResponse({
    type: TransactionResponse,
    description: 'Status verified with the provider: APPROVED, DECLINED, ERROR or PENDING',
  })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Already paid, payment in progress or expired' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async pay(@Body() body: CreatePaymentDto): Promise<TransactionResponse> {
    return TransactionResponse.from(unwrap(await this.processPayment.execute(body)));
  }

  @Get(':reference')
  @ApiOkResponse({ type: TransactionResponse, description: 'Reconciles with the provider while PENDING' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async status(@Param('reference') reference: string): Promise<TransactionResponse> {
    return TransactionResponse.from(unwrap(await this.paymentStatus.execute(reference)));
  }
}
