import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PushModule } from '../push/push.module';
import { OrderNoticesService } from './order-notices.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { ManageOrderController } from './manage-order.controller';
import { PublicOrdersController } from './public-orders.controller';
import { PublicOrdersService } from './public-orders.service';

@Module({
  // acceptsBookings: un negocio sin dueño verificado tampoco recibe pedidos.
  // BookingsModule: ChargesService, que cobra los pedidos
  imports: [
    AvailabilityModule,
    BookingsModule,
    NotificationsModule,
    PushModule,
  ],
  controllers: [
    OrdersController,
    PublicOrdersController,
    ManageOrderController,
  ],
  providers: [OrdersService, PublicOrdersService, OrderNoticesService],
})
export class OrdersModule {}
