import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { ServicesModule } from './services/services.module';
import { ProductsModule } from './products/products.module';
import { OrdersModule } from './orders/orders.module';
import { WorkingHoursModule } from './working-hours/working-hours.module';
import { AvailabilityModule } from './availability/availability.module';
import { BookingsModule } from './bookings/bookings.module';
import { AgendaModule } from './agenda/agenda.module';
import { MembersModule } from './members/members.module';
import { TimeBlocksModule } from './time-blocks/time-blocks.module';
import { StorageModule } from './storage/storage.module';
import { SettingsModule } from './settings/settings.module';
import { BusinessModule } from './business/business.module';
import { InvitationsModule } from './invitations/invitations.module';
import { SupportModule } from './support/support.module';
import { PushModule } from './push/push.module';
import { PaymentsModule } from './payments/payments.module';
import { CustomersModule } from './customers/customers.module';
import { ExportModule } from './export/export.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({ isGlobal: true }),
    // 60 peticiones por minuto por IP. THROTTLE_LIMIT solo se sube en las pruebas
    // e2e, donde todas las peticiones del navegador llegan con la misma IP
    ThrottlerModule.forRoot([
      { ttl: 60000, limit: Number(process.env.THROTTLE_LIMIT) || 60 },
    ]),
    PrismaModule,
    StorageModule,
    AuthModule,
    ServicesModule,
    ProductsModule,
    WorkingHoursModule,
    AvailabilityModule,
    BookingsModule,
    // Después de AvailabilityModule: GET /public/:slug/availability va antes
    // que GET /public/orders/:token (un negocio con slug "orders")
    OrdersModule,
    AgendaModule,
    MembersModule,
    TimeBlocksModule,
    SettingsModule,
    BusinessModule,
    InvitationsModule,
    SupportModule,
    CustomersModule,
    ExportModule,
    PushModule,
    PaymentsModule,
  ],
  controllers: [AppController, HealthController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Envía a Sentry los errores inesperados (los que terminan en 500). Las
    // HttpException (404, 403, 409, 503 sin R2...) son respuestas esperadas y no
    { provide: APP_FILTER, useClass: SentryGlobalFilter },
  ],
})
export class AppModule {}
