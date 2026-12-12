"use client";

import dynamic from "next/dynamic";
import { CompanyPortalSkeleton, CompanySectionSkeleton } from "@/components/company-section-skeleton";

// Keep section code behind a client import boundary. The server still loads
// only the selected tab's data, and profile loads don't preload charts/inbox.
const loadingAnalysis = () => <CompanySectionSkeleton tab="analyse" />;
const loadingConversations = () => <CompanySectionSkeleton tab="conversations" />;

export const CompanyAnalysisDashboard = dynamic(() => import("./company-analysis-dashboard").then(module => module.CompanyAnalysisDashboard), { loading: loadingAnalysis });
export const CompanyPortalWorkspace = dynamic(() => import("./company-portal-workspace").then(module => module.CompanyPortalWorkspace), { loading: CompanyPortalSkeleton });
export const EmailInboxWorkspace = dynamic(() => import("./email-inbox").then(module => module.EmailInboxWorkspace), { loading: loadingConversations });
