import { PaymentService } from '../payment/payment.service.js';

export class InvoiceService {
  constructor(private payments: PaymentService) {}
  approveInvoice(id: string) {
    return this.payments.capture(id);
  }
}
