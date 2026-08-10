import { InvoiceWorkflow } from './invoice.js';

export function invoiceWorkflowTest() {
  return new InvoiceWorkflow().approve('id');
}
