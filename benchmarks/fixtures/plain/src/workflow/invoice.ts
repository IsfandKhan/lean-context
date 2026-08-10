import { generateToken } from '../token/token.js';
import { BaseWorkflow } from './base.js';

export class InvoiceWorkflow extends BaseWorkflow {
  approve(id: string) {
    return generateToken(id);
  }
}
