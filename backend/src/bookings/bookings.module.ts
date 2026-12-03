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

@Module({
  imports: [
    AvailabilityModule,
    NotificationsModule,
    PushModule,
    PaymentsModule,
  ],
  controllers: [BookingsController, ManageBookingController],
  providers: [BookingsService, ManageBookingService, ChargesService],
  exports: [ChargesService],
})
export class BookingsModule {}
