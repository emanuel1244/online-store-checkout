import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CreateCustomerUseCase, GetCustomerUseCase } from '../../../application/use-cases/customer.use-cases';
import { CreateTransactionUseCase } from '../../../application/use-cases/create-transaction.use-case';
import { GetDeliveryUseCase, GetOrderUseCase } from '../../../application/use-cases/order.use-cases';
import { GetTransactionUseCase } from '../../../application/use-cases/payment-status.use-cases';
import {
  GetProductInventoryUseCase,
  GetProductUseCase,
  ListProductsUseCase,
} from '../../../application/use-cases/product.use-cases';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { CreateCustomerDto, CreateTransactionDto, IDEMPOTENCY_KEY_PATTERN } from './dto/request.dto';
import {
  CustomerResponse,
  DeliveryResponse,
  ErrorResponse,
  InventoryResponse,
  OrderResponse,
  ProductResponse,
  TransactionResponse,
} from './dto/response.dto';
import { unwrap } from './http-errors';

const uuid = new ParseUUIDPipe({ version: '4' });

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(
    @Inject(ListProductsUseCase) private readonly listProducts: ListProductsUseCase,
    @Inject(GetProductUseCase) private readonly getProduct: GetProductUseCase,
    @Inject(GetProductInventoryUseCase) private readonly getInventory: GetProductInventoryUseCase,
  ) {}

  @Get()
  @ApiOkResponse({ type: [ProductResponse] })
  async list(): Promise<ProductResponse[]> {
    return (await this.listProducts.execute()).map(ProductResponse.from);
  }

  @Get(':id')
  @ApiOkResponse({ type: ProductResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async get(@Param('id', uuid) id: string): Promise<ProductResponse> {
    return ProductResponse.from(unwrap(await this.getProduct.execute(id)));
  }

  @Get(':id/inventory')
  @ApiOkResponse({ type: InventoryResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async inventory(@Param('id', uuid) id: string): Promise<InventoryResponse> {
    return unwrap(await this.getInventory.execute(id));
  }
}

@ApiTags('Customers')
@Controller('customers')
export class CustomersController {
  constructor(
    @Inject(CreateCustomerUseCase) private readonly createCustomer: CreateCustomerUseCase,
    @Inject(GetCustomerUseCase) private readonly getCustomer: GetCustomerUseCase,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: CustomerResponse, description: 'Created, or updated when the email exists' })
  async create(@Body() body: CreateCustomerDto): Promise<CustomerResponse> {
    return CustomerResponse.from(await this.createCustomer.execute(body));
  }

  @Get(':id')
  @ApiOkResponse({ type: CustomerResponse, description: 'Public profile only (no email or phone)' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async get(@Param('id', uuid) id: string): Promise<CustomerResponse> {
    return CustomerResponse.from(unwrap(await this.getCustomer.execute(id)));
  }
}

@ApiTags('Transactions')
@Controller('transactions')
export class TransactionsController {
  constructor(
    @Inject(CreateTransactionUseCase) private readonly createTransaction: CreateTransactionUseCase,
    @Inject(GetTransactionUseCase) private readonly getTransaction: GetTransactionUseCase,
  ) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Retries with the same key return the original transaction',
  })
  @ApiCreatedResponse({ type: TransactionResponse, description: 'PENDING transaction with reserved stock' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'INSUFFICIENT_STOCK or IDEMPOTENCY_CONFLICT' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async create(
    @Body() body: CreateTransactionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<TransactionResponse> {
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key must be 8-64 characters [A-Za-z0-9_-]');
    }
    const result = await this.createTransaction.execute({ ...body, idempotencyKey: idempotencyKey ?? null });
    return TransactionResponse.from(unwrap(result));
  }

  @Get(':reference')
  @ApiOkResponse({ type: TransactionResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async get(@Param('reference') reference: string): Promise<TransactionResponse> {
    return TransactionResponse.from(unwrap(await this.getTransaction.execute(reference)));
  }
}

@ApiTags('Orders')
@Controller()
export class OrdersController {
  constructor(
    @Inject(GetOrderUseCase) private readonly getOrder: GetOrderUseCase,
    @Inject(GetDeliveryUseCase) private readonly getDelivery: GetDeliveryUseCase,
  ) {}

  @Get('orders/:id')
  @ApiOkResponse({ type: OrderResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async order(@Param('id', uuid) id: string): Promise<OrderResponse> {
    return OrderResponse.from(unwrap(await this.getOrder.execute(id)));
  }

  @Get('deliveries/:id')
  @ApiOkResponse({ type: DeliveryResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async delivery(@Param('id', uuid) id: string): Promise<DeliveryResponse> {
    return DeliveryResponse.from(unwrap(await this.getDelivery.execute(id)));
  }
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ schema: { example: { status: 'ok', database: 'up' } } })
  async check(): Promise<{ status: string; database: string }> {
    if (!(await this.prisma.isHealthy())) {
      throw new ServiceUnavailableException({ status: 'error', database: 'down' });
    }
    return { status: 'ok', database: 'up' };
  }
}
