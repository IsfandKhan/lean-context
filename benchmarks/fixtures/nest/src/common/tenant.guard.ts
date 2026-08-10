export class TenantGuard {
  enforceTenant(tenantId: string, resourceTenantId: string) {
    if (tenantId !== resourceTenantId) throw new Error('tenant isolation violation');
    return true;
  }
}
