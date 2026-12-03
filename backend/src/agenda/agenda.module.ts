import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BookingsModule } from '../bookings/bookings.module';
import { AgendaController } from './agenda.controller';
import { AgendaService } from './agenda.service';

@Module({
  imports: [NotificationsModule, BookingsModule],
  controllers: [AgendaController],
  providers: [AgendaService],
})
export class AgendaModule {}
