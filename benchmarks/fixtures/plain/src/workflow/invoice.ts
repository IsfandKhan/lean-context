import { BaseWorkflow } from "./base.js"; import { generateToken } from "../token/token.js";
export class InvoiceWorkflow extends BaseWorkflow { approve(id: string) { return generateToken(id); } }
