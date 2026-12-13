"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  User,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
} from "firebase/auth";
import { getFirebaseAuth, isFirebaseClientConfigured } from "@/lib/firebase/client";
import { gatewayApi } from "@/lib/api/gateway";
import { Permission, TenantRole, UserMembershipSummary } from "@/lib/types";

interface AuthTenantContextValue {
  user: User | null;
  loading: boolean;
  gatewayError: string | null;
  memberships: UserMembershipSummary[];
  activeTenantId: string | null;
  activeMembership: UserMembershipSummary | null;
  activeRole: TenantRole | null;
  permissions: Permission[];
  isPlatformAdmin: boolean;
  getIdToken: () => Promise<string>;
  switchTenant: (tenantId: string) => Promise<void>;
  refreshTenants: () => Promise<void>;
  createOrganization: (name: string) => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (email: string, password: string, displayName: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthTenantContext = createContext<AuthTenantContextValue | undefined>(undefined);

export function AuthTenantProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<UserMembershipSummary[]>([]);
  const [activeTenantId, setActiveTenantId] = useState<string | null>(null);
  const [activeRole, setActiveRole] = useState<TenantRole | null>(null);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState<boolean>(false);

  const loadTenantPermissions = useCallback(async (fbUser: User, tenantId: string) => {
    const token = await fbUser.getIdToken();
    const ctx = await gatewayApi.getCurrentTenantContext(token, tenantId);
    setActiveTenantId(ctx.tenant_id);
    setActiveRole(ctx.role);
    setPermissions(ctx.permissions);
    setIsPlatformAdmin(Boolean(ctx.user?.is_platform_admin));
  }, []);

  const syncWithGateway = useCallback(
    async (fbUser: User, preferredTenantId?: string) => {
      setGatewayError(null);
      try {
        const tokenResult = await fbUser.getIdTokenResult(true);
        if (tokenResult.claims?.routellm_platform_admin === true) {
          setIsPlatformAdmin(true);
        }
        const token = tokenResult.token;
        const boot = await gatewayApi.bootstrapUser(token);
        setMemberships(boot.memberships);
        const targetId =
          preferredTenantId && boot.memberships.some((m) => m.tenantId === preferredTenantId)
            ? preferredTenantId
            : boot.personalTenant.tenantId;
        await loadTenantPermissions(fbUser, targetId);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unable to reach RouteLLM Gateway.";
        setGatewayError(message);
      }
    },
    [loadTenantPermissions]
  );

  useEffect(() => {
    if (!isFirebaseClientConfigured()) {
      setGatewayError(
        "Firebase Web SDK environment variables (NEXT_PUBLIC_FIREBASE_*) are missing."
      );
      setLoading(false);
      return;
    }

    const auth = getFirebaseAuth();
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (fbUser) {
        await syncWithGateway(fbUser);
      } else {
        setMemberships([]);
        setActiveTenantId(null);
        setActiveRole(null);
        setPermissions([]);
        setIsPlatformAdmin(false);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, [syncWithGateway]);

  const getIdToken = useCallback(async (): Promise<string> => {
    if (!user) throw new Error("Not authenticated.");
    return user.getIdToken();
  }, [user]);

  const switchTenant = useCallback(
    async (tenantId: string) => {
      if (!user) return;
      await loadTenantPermissions(user, tenantId);
    },
    [user, loadTenantPermissions]
  );

  const refreshTenants = useCallback(async () => {
    if (!user) return;
    await syncWithGateway(user, activeTenantId ?? undefined);
  }, [user, activeTenantId, syncWithGateway]);

  const createOrganization = useCallback(
    async (name: string) => {
      if (!user) return;
      const token = await user.getIdToken();
      const org = await gatewayApi.createOrganization(token, name);
      await syncWithGateway(user, org.tenantId);
    },
    [user, syncWithGateway]
  );

  const signInEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(getFirebaseAuth(), email, password);
  }, []);

  const signUpEmail = useCallback(
    async (email: string, password: string, displayName: string) => {
      const cred = await createUserWithEmailAndPassword(getFirebaseAuth(), email, password);
      if (displayName.trim()) {
        await updateProfile(cred.user, { displayName: displayName.trim() });
      }
    },
    []
  );

  const signInGoogle = useCallback(async () => {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(getFirebaseAuth(), provider);
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(getFirebaseAuth());
  }, []);

  const activeMembership =
    memberships.find((m) => m.tenantId === activeTenantId) ?? null;

  return (
    <AuthTenantContext.Provider
      value={{
        user,
        loading,
        gatewayError,
        memberships,
        activeTenantId,
        activeMembership,
        activeRole,
        permissions,
        isPlatformAdmin,
        getIdToken,
        switchTenant,
        refreshTenants,
        createOrganization,
        signInEmail,
        signUpEmail,
        signInGoogle,
        signOut,
      }}
    >
      {children}
    </AuthTenantContext.Provider>
  );
}

export function useAuthTenant() {
  const ctx = useContext(AuthTenantContext);
  if (!ctx) {
    throw new Error("useAuthTenant must be used within AuthTenantProvider");
  }
  return ctx;
}

