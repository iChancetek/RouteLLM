import { describe, expect, it } from "vitest";
import { ENTERPRISE_NAVIGATION, filterNavigationByPermissions } from "../navigation";
import { Permission } from "../types";

describe("Enterprise 30-Section Navigation & RBAC Filtering", () => {
  it("contains all 30 mandatory enterprise navigation sections with unique IDs and all 30 live", () => {
    expect(ENTERPRISE_NAVIGATION).toHaveLength(30);
    const ids = new Set(ENTERPRISE_NAVIGATION.map((n) => n.id));
    expect(ids.size).toBe(30);
    expect(ENTERPRISE_NAVIGATION.every((n) => n.implementedInPhase1)).toBe(true);
  });

  it("restricts viewer role from sensitive admin, billing, and API key areas", () => {
    const viewerPerms: Permission[] = [
      "tenant:read",
      "members:read",
      "projects:read",
      "applications:read",
      "policies:read",
      "usage:read",
      "files:read",
    ];
    const items = filterNavigationByPermissions(viewerPerms).map((i) => i.id);
    expect(items).toContain("overview");
    expect(items).toContain("applications");
    expect(items).not.toContain("audit-logs");
    expect(items).not.toContain("billing");
    expect(items).not.toContain("cost-intelligence");
    expect(items).not.toContain("api-management");
    expect(items).not.toContain("security");
  });

  it("grants billing manager access to Billing and Cost Intelligence but not Audit Logs or API Keys", () => {
    const billingPerms: Permission[] = [
      "tenant:read",
      "members:read",
      "projects:read",
      "applications:read",
      "usage:read",
      "billing:read",
      "billing:write",
    ];
    const items = filterNavigationByPermissions(billingPerms).map((i) => i.id);
    expect(items).toContain("billing");
    expect(items).toContain("cost-intelligence");
    expect(items).not.toContain("audit-logs");
    expect(items).not.toContain("api-management");
  });

  it("grants owner full access to all 30 navigation sections", () => {
    const allPerms: Permission[] = [
      "tenant:read",
      "tenant:manage",
      "members:read",
      "members:manage",
      "projects:read",
      "projects:write",
      "projects:delete",
      "applications:read",
      "applications:write",
      "applications:delete",
      "api_keys:read",
      "api_keys:write",
      "providers:read",
      "providers:write",
      "policies:read",
      "policies:write",
      "usage:read",
      "billing:read",
      "billing:write",
      "evaluations:read",
      "evaluations:write",
      "files:read",
      "files:write",
      "files:delete",
      "integrations:read",
      "integrations:write",
      "audit:read",
      "gateway:invoke",
    ];
    expect(filterNavigationByPermissions(allPerms)).toHaveLength(30);
  });
});

