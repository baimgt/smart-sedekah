import { Global, Module } from '@nestjs/common';
import { MidtransService } from './midtrans.service';
import { ShopeePayGatewayService } from './shopeepay-gateway.service';
import { TransactionEventsService } from './transaction-events.service';

@Global()
@Module({
  providers: [
    MidtransService,
    ShopeePayGatewayService,
    TransactionEventsService,
  ],
  exports: [MidtransService, ShopeePayGatewayService, TransactionEventsService],
})
export class PaymentsModule {}
