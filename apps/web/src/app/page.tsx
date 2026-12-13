"use client";

import React, { useState } from "react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { AuthGate } from "@/components/AuthGate";
import { ConsoleShell } from "@/components/ConsoleShell";
import { RouteLLMMark } from "@/components/RouteLLMLogo";
import { getNavItemById } from "@/lib/navigation";
import { OverviewView } from "@/components/views/OverviewView";
import { AiGatewayView } from "@/components/views/AiGatewayView";
import { OrganizationsView } from "@/components/views/OrganizationsView";
import { ApplicationsView } from "@/components/views/ApplicationsView";
import { ApiManagementView } from "@/components/views/ApiManagementView";
import { AuditLogsView } from "@/components/views/AuditLogsView";
import { SecurityView } from "@/components/views/SecurityView";
import { SettingsView } from "@/components/views/SettingsView";
import { ProvidersView } from "@/components/views/ProvidersView";
import { ModelRegistryView } from "@/components/views/ModelRegistryView";
import { IntelligentRouterView } from "@/components/views/IntelligentRouterView";
import { RoutingPoliciesView } from "@/components/views/RoutingPoliciesView";
import { ModelMarketplaceView } from "@/components/views/ModelMarketplaceView";
import { CompareModelsView } from "@/components/views/CompareModelsView";
import { PlaygroundView } from "@/components/views/PlaygroundView";
import { ModelIntelligenceLabView } from "@/components/views/ModelIntelligenceLabView";
import { ObservabilityView } from "@/components/views/ObservabilityView";
import { BillingCostView } from "@/components/views/BillingCostView";
import { CacheManagementView } from "@/components/views/CacheManagementView";
import { ContextRagView } from "@/components/views/ContextRagView";
import { PromptStudioView } from "@/components/views/PromptStudioView";
import { MultimodalView } from "@/components/views/MultimodalView";
import { AgentsPipelinesView } from "@/components/views/AgentsPipelinesView";
import { GovernanceView } from "@/components/views/GovernanceView";
import { PhaseWorkspaceView } from "@/components/views/PhaseWorkspaceView";

export default function HomePage() {
  const { user, loading } = useAuthTenant();
  const [activeSection, setActiveSection] = useState<string>("overview");

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#03050A] future-grid-bg text-slate-600 dark:text-slate-300 flex flex-col items-center justify-center gap-4 text-xs font-mono">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500/35 via-cyan-400/35 to-violet-500/35 p-[1px] animate-pulse shadow-lg shadow-indigo-500/20">
          <div className="w-full h-full rounded-[15px] bg-white dark:bg-[#070B14] flex items-center justify-center">
            <RouteLLMMark className="w-8 h-8" />
          </div>
        </div>
        <span className="tracking-wider text-slate-500 dark:text-slate-400">
          INITIALIZING NEURAL ROUTER & TENANT ISOLATION...
        </span>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const navItem = getNavItemById(activeSection) ?? getNavItemById("overview")!;

  function renderSection() {
    switch (navItem.id) {
      case "overview":
        return <OverviewView onNavigate={setActiveSection} />;
      case "ai-gateway":
        return <AiGatewayView />;
      case "model-marketplace":
        return <ModelMarketplaceView />;
      case "providers":
        return <ProvidersView />;
      case "model-registry":
        return <ModelRegistryView />;
      case "intelligent-router":
        return <IntelligentRouterView />;
      case "routing-policies":
        return <RoutingPoliciesView />;
      case "compare-models":
        return <CompareModelsView />;
      case "ai-playground":
        return <PlaygroundView />;
      case "model-intelligence":
        return <ModelIntelligenceLabView initialTab="promotions" />;
      case "evaluations":
        return <ModelIntelligenceLabView initialTab="evaluations" />;
      case "benchmarks":
        return <ModelIntelligenceLabView initialTab="benchmarks" />;
      case "observability":
        return <ObservabilityView />;
      case "usage":
        return <BillingCostView initialTab="usage" />;
      case "cost-intelligence":
        return <BillingCostView initialTab="cost" />;
      case "billing":
        return <BillingCostView initialTab="billing" />;
      case "cache-management":
        return <CacheManagementView />;
      case "context-intelligence":
      case "vector-search":
        return <ContextRagView />;
      case "prompt-studio":
        return <PromptStudioView />;
      case "multimodal-engine":
        return <MultimodalView />;
      case "agents":
        return <AgentsPipelinesView initialTab="agents" />;
      case "pipelines":
        return <AgentsPipelinesView initialTab="pipelines" />;
      case "governance":
        return <GovernanceView />;
      case "organizations":
        return <OrganizationsView />;
      case "applications":
        return <ApplicationsView />;
      case "api-management":
        return <ApiManagementView />;
      case "audit-logs":
        return <AuditLogsView />;
      case "security":
        return <SecurityView />;
      case "settings":
        return <SettingsView />;
      default:
        return <PhaseWorkspaceView item={navItem} />;
    }
  }

  return (
    <ConsoleShell activeSectionId={navItem.id} onSelectSection={setActiveSection}>
      {renderSection()}
    </ConsoleShell>
  );
}

