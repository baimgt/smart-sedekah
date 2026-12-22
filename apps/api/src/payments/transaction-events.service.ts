import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import type { AdminTransactionItemDto } from '@smart-sedekah/shared';

export interface TransactionStreamEvent {
  type: 'transaction_updated' | 'heartbeat';
  data: AdminTransactionItemDto | { timestamp: string };
}

@Injectable()
export class TransactionEventsService {
  private readonly subject = new Subject<TransactionStreamEvent>();

  emitTransactionUpdate(tx: AdminTransactionItemDto): void {
    this.subject.next({
      type: 'transaction_updated',
      data: tx,
    });
  }

  asObservable(): Observable<TransactionStreamEvent> {
    return this.subject.asObservable();
  }
}
