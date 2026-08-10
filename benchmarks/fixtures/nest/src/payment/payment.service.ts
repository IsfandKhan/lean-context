export class PaymentService {
  capture(invoiceId: string) {
    return `captured:${invoiceId}`;
  }
}
