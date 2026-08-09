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
