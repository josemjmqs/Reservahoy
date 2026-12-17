import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { ManageOrderController } from './manage-order.controller';
import { PublicOrdersController } from './public-orders.controller';
import { PublicOrdersService } from './public-orders.service';

@Module({
  // acceptsBookings: un negocio sin dueño verificado tampoco recibe pedidos
  imports: [AvailabilityModule],
  controllers: [
    OrdersController,
    PublicOrdersController,
    ManageOrderController,
  ],
  providers: [OrdersService, PublicOrdersService],
})
export class OrdersModule {}
