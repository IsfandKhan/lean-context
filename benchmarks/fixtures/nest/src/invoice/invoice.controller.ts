import { InvoiceService } from './invoice.service.js';

export class InvoiceController {
  constructor(private invoices: InvoiceService) {}
  approve() {
    return this.invoices.approveInvoice('invoice');
  }
}
