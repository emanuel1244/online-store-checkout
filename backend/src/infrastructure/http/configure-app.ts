import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AllExceptionsFilter } from '../../adapters/inbound/http/http-errors';
import { APP_CONFIG, AppConfig } from '../configuration/app-config';

/** Shared by the local server, the Lambda handler and the HTTP tests, so all run the same pipeline. */
export const configureApp = (app: INestApplication): INestApplication => {
  const config = app.get<AppConfig>(APP_CONFIG);
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.enableCors({
    origin: config.corsOrigins,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Idempotency-Key'],
    maxAge: 600,
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Online Store Checkout API')
      .setDescription('Products, customers, transactions, payments (Sandbox), orders and deliveries.')
      .setVersion('1.0.0')
      .build(),
  );
  SwaggerModule.setup('api/docs', app, document);
  return app;
};
