import { Module } from '@nestjs/common';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  // Para decir en la página pública si se paga al reservar
  imports: [PaymentsModule],
  controllers: [AvailabilityController],
  providers: [AvailabilityService],
  exports: [AvailabilityService],
})
export class AvailabilityModule {}
