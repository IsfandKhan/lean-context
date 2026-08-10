import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export function createFixtureRepository(): string {
  const root = mkdtempSync(join(tmpdir(), "lean-context-"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src/payment.service.ts"), `
export class PaymentService {
  capture(invoiceId: string): boolean {
    return invoiceId.length > 0;
  }
}
`);
  writeFileSync(join(root, "src/invoice.service.ts"), `
import { PaymentService } from "./payment.service.js";

export interface Approver { approve(): void; }

export class InvoiceService implements Approver {
  constructor(private readonly payments: PaymentService) {}

  approve(): void {
    this.payments.capture("invoice-1");
  }
}
`);
  writeFileSync(join(root, "src/invoice.service.spec.ts"), `
import { InvoiceService } from "./invoice.service.js";
export function invoiceApprovalTest(): string { return InvoiceService.name; }
`);
  writeFileSync(join(root, "src/invoice.controller.ts"), `
import { InvoiceService } from "./invoice.service.js";
export class InvoiceController { constructor(private readonly invoices: InvoiceService) {} approve(): void { this.invoices.approve(); } }
`);
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "fixture"], { cwd: root });
  return root;
}

export function removeFixtureRepository(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

export function createAliasFixtureRepository(): string {
  const root = mkdtempSync(join(tmpdir(), "lean-context-alias-"));
  mkdirSync(join(root, "src/modules"), { recursive: true });
  mkdirSync(join(root, "src/one"), { recursive: true });
  mkdirSync(join(root, "src/two"), { recursive: true });
  writeFileSync(join(root, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      baseUrl: "./src",
      paths: { "@/*": ["*"] },
      jsx: "react-jsx"
    },
    include: ["src/**/*.ts"]
  }, null, 2));
  writeFileSync(join(root, "src/modules/base.service.ts"), `export class BaseService { audit(): void {} }\n`);
  writeFileSync(join(root, "src/modules/payment.service.ts"), `export class PaymentService { capture(): boolean { return true; } }\n`);
  writeFileSync(join(root, "src/modules/auth.service.ts"), `
import { BaseService } from "@/modules/base.service";
import { PaymentService } from "@/modules/payment.service";

export class AuthService extends BaseService {
  constructor(private readonly payments: PaymentService) { super(); }
  login(): boolean { return this.payments.capture(); }
}

`);
  writeFileSync(join(root, "src/one/token.ts"), `export function generateToken(): string { return "one"; }\n`);
  writeFileSync(join(root, "src/two/token.ts"), `export function generateToken(): string { return "two"; }\n`);
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "alias fixture"], { cwd: root });
  return root;
}

export function createScopedVariableFixtureRepository(): string {
  const root = mkdtempSync(join(tmpdir(), "lean-context-scopes-")); mkdirSync(join(root, "src"));
  writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext" }, include: ["src/**/*.ts"] }));
  writeFileSync(join(root, "src/scopes.ts"), `export function first() { const repository = 1; return repository; }\nexport function second() { const repository = 2; return repository; }\nexport function third() { const repository = 3; return repository; }\nconst register = (name: string, fn: () => void) => fn();\nregister("one", () => { const service = 1; return service; });\nregister("two", () => { const service = 2; return service; });\nexport function overloaded(value: string): string;\nexport function overloaded(value: number): string;\nexport function overloaded(value: string | number): string { return String(value); }\nexport interface Parser { parse(value: string): string; parse(value: number): string; }\nexport class Worker { parse(value: string): string; parse(value: number): string; parse(value: string | number): string { return String(value); } }\n`);
  execFileSync("git", ["init", "-q"], { cwd: root }); execFileSync("git", ["add", "."], { cwd: root }); execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "scopes"], { cwd: root }); return root;
}
