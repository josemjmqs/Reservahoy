import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { ManageBookingController } from './manage.controller';
import { ManageBookingService } from './manage.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { PushModule } from '../push/push.module';
import { PaymentsModule } from '../payments/payments.module';
import { ChargesService } from './charges.service';
import { PanelBookingsController } from './panel-bookings.controller';
import { PaymentWebhookController } from './payment-webhook.controller';

@Module({
  imports: [
    AvailabilityModule,
    NotificationsModule,
    PushModule,
    PaymentsModule,
  ],
  // El aviso de Mercado Pago va aquí y no en PaymentsModule: lo atiende
  // ChargesService, y PaymentsModule no puede importar BookingsModule (ciclo)
  controllers: [
    BookingsController,
    ManageBookingController,
    PanelBookingsController,
    PaymentWebhookController,
  ],
  providers: [BookingsService, ManageBookingService, ChargesService],
  exports: [ChargesService],
})
export class BookingsModule {}
