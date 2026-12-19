/** Shapes returned by the IST Creative Hub API (mirrors the NestJS controllers). */

export type RoleScope = 'ORGANIZATION' | 'COMPANY' | 'DEPARTMENT' | 'SELF';
export type ThemePref = 'light' | 'dark' | 'system';
export type Locale = 'en' | 'ar';

export interface Me {
  id: string;
  employeeId: string;
  fullName: string;
  email: string;
  jobTitle: string | null;
  locale: string;
  theme: string;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  company: { id: string; name: string; slug: string; brandColor: string | null; logoUrl: string | null; defaultCurrency: string } | null;
  department: { id: string; name: string } | null;
  roles: string[];
  scope: RoleScope;
  permissions: string[];
  companyIds: string[];
}

export interface Ref { id: string; name: string }

export interface Company {
  id: string; name: string; slug: string; legalName: string | null; brandColor: string | null; logoUrl: string | null; defaultCurrency: string; isActive: boolean; createdAt: string;
  _count?: { departments: number; users: number; projects: number };
}
export interface Department {
  id: string; companyId: string; name: string; code: string | null; managerId: string | null; createdAt: string;
  company?: Ref; manager?: { id: string; fullName: string } | null; _count?: { users: number };
}
export interface RoleRef { id: string; key: string; name: string; scope: RoleScope }
export interface User {
  id: string; employeeId: string; fullName: string; email: string; jobTitle: string | null; status: string; companyId: string; departmentId: string | null; managerId: string | null;
  lastLoginAt: string | null; twoFactorEnabled: boolean; dailyDownloadLimit: number | null; monthlyDownloadLimit: number | null; createdAt: string; locale: string;
  company: Ref; department: Ref | null; manager: { id: string; fullName: string } | null; roles: RoleRef[];
}
export interface CreditLevel { accountId: string; level: string; balance: number; reserved: number; available: number; dailyLimit: number | null; monthlyLimit: number | null; monthlyAllocation: number; usedToday: number; usedThisMonth: number }
export interface CreditSummary { levels: CreditLevel[]; effectiveAvailable: number; hasAllocation: boolean }
export interface AuditLog { id: string; companyId: string | null; actorId: string | null; actorEmail: string | null; action: string; targetType: string | null; targetId: string | null; changes: unknown; result: string; requestId: string | null; ip: string | null; userAgent: string | null; createdAt: string }
export interface UserDetail extends User {
  seats: { id: string; assignedAt: string; subscription: { id: string; name: string; provider: { key: string; name: string } } }[];
  providerAccess: { providerKey: string; providerName: string; allowed: boolean; source: string; allowedModels: string[] }[];
  credits: CreditSummary;
  activity: AuditLog[];
}
export interface DirectoryUser { id: string; fullName: string; jobTitle: string | null; companyId: string; departmentId: string | null }
export interface Role { id: string; key: string; name: string; description: string | null; scope: RoleScope; isSystem: boolean; userCount: number; permissions: string[] }
export interface Permission { id: string; key: string; name: string; category: string; description: string | null }

export interface Project {
  id: string; companyId: string; departmentId: string | null; code: string; name: string; description: string | null; clientName: string | null; status: string; startDate: string | null; endDate: string | null; createdAt: string;
  company?: Ref; department?: Ref | null; _count?: { members: number };
}
export interface ProjectDetail extends Project {
  members: { userId: string; role: string; user: { id: string; fullName: string; jobTitle: string | null; email: string } }[];
  stats: { downloads: number; generations: number; assets: number; licenses: number; myCollectionItems: number; creditsUsed: number };
}

export type CapabilityState = 'supported' | 'unsupported' | 'manual';
export interface LicenseInfo { type: string; summary: string; url: string; attributionRequired: boolean | null }
export interface ModelInfo { key: string; name: string; type: string; description: string; defaultCredits: number; aspectRatios?: string[]; resolutions?: string[]; maxOutputs: number; requiresReferenceImage: boolean; docsVerified: boolean; estimatedCredits?: number }
export interface PolicyRef { id: string; title: string; version: number; content?: string }
export interface ProviderCatalogueItem {
  key: string; name: string; description: string | null; websiteUrl: string | null; integrationType: 'API' | 'MANUAL'; available: boolean; reason: 'ROLE' | 'ACCESS_NOT_GRANTED' | 'NOT_CONNECTED' | null;
  mode: 'LIVE' | 'MOCK' | 'MANUAL' | null; isMock: boolean; status: string; capabilities: Record<string, CapabilityState> | null; models: ModelInfo[]; license: LicenseInfo | null; restrictions: string[]; pendingPolicies: PolicyRef[];
}
export interface Connection {
  id: string; providerId: string; companyId: string | null; name: string; mode: 'LIVE' | 'MOCK' | 'MANUAL'; status: string; accountType: string | null; credentialsHint: string | null;
  capabilities: Record<string, CapabilityState>; entitlements: { enabledModels?: string[] } & Record<string, unknown>; creditRules: { download?: Record<string, number> | number; models?: Record<string, number> };
  limits: Record<string, unknown>; wizardStep: number; enabled: boolean; disclosedToProvider: boolean; manualBalance: number | null; manualBalanceAt: string | null; lastVerifiedAt: string | null; lastError: string | null; createdAt: string;
  provider: { id: string; key: string; name: string; description: string | null; websiteUrl: string | null; docsUrl: string | null; integrationType: 'API' | 'MANUAL'; capabilities: Record<string, CapabilityState> };
  hasCredentials: boolean; credentialsKeyVersion: number | null; mockAllowed: boolean;
}
export interface ConnectionOptions { mockAllowed: boolean; providers: { key: string; name: string; integrationType: 'API' | 'MANUAL'; docsUrl: string | null; description: string | null; modes: ('LIVE' | 'MOCK' | 'MANUAL')[]; models: ModelInfo[] }[] }
export interface ProviderGrant { id: string; providerId: string; companyId: string | null; departmentId: string | null; userId: string | null; allowed: boolean; allowedModels: string[] }
export interface ProviderPolicy { id: string; providerId: string; version: number; title: string; content: string; isActive: boolean; createdAt: string; provider: { key: string; name: string }; _count: { acknowledgments: number } }

export interface ResourceSummary { providerKey: string; id: string; title: string; type: string; previewUrl: string | null; sourceUrl: string; premium: boolean | null; orientation?: string | null; author?: string | null; formats?: string[]; isMock?: boolean }
export interface ResourceDetail extends ResourceSummary { description?: string | null; width?: number | null; height?: number | null; license: LicenseInfo; restrictions: string[]; estimatedCredits: number; estimateIsInternal: boolean; favorite: boolean }
export interface SearchProviderResult { providerKey: string; providerName: string; status: 'ok' | 'unsupported' | 'unavailable' | 'error'; message?: string; isMock?: boolean; externalSearchUrl?: string; items: ResourceSummary[]; total: number | null; totalPages: number | null }
export interface SearchResponse { term: string; page: number; results: SearchProviderResult[] }
export interface Favorite { id: string; providerKey: string; resourceId: string; resourceType: string | null; title: string; previewUrl: string | null; sourceUrl: string | null; projectId: string | null; createdAt: string }

export interface DownloadRequest {
  id: string; userId: string; companyId: string; projectId: string | null; providerKey: string; resourceId: string; resourceTitle: string; resourceUrl: string; resourceType: string | null; fileFormat: string | null; fileSizeBytes: string | null;
  estimatedCredits: number; actualCredits: number | null; workflow: 'API' | 'MANUAL'; status: string; approvalStatus: string; approvalRequestId: string | null; licenseId: string | null; justification: string | null; failureReason: string | null;
  reportedAt: string | null; completedAt: string | null; createdAt: string; userName?: string; project?: { id: string; name: string; code: string } | null;
}
export interface DownloadTicket { url: string; fileName?: string; format?: string; sizeBytes?: number; providerReference?: string }
export interface DownloadInstructions { officialUrl: string; steps: string[]; canProceed: boolean }
export interface DownloadResult { request: DownloadRequest; replayed?: boolean; ticket: DownloadTicket | null; instructions: DownloadInstructions | null }
export interface DownloadDetail extends DownloadRequest {
  transactions: { id: string; success: boolean; deliveredVia: string; error: string | null; executedAt: string; creditsCharged: number | null; fileType: string | null }[];
  license: LicenseRecord | null; instructions: DownloadInstructions | null;
}

export interface GenerationOutput { id: string; jobId: string; index: number; assetId: string | null; mimeType: string | null; sizeBytes: number | null; text: string | null; previewUrl: string | null }
export interface GenerationJob {
  id: string; userId: string; projectId: string | null; providerKey: string; type: string; model: string; prompt: string | null; aspectRatio: string | null; resolution: string | null; numOutputs: number; estimatedCredits: number; actualCredits: number | null;
  status: string; progress: number; isMock: boolean; approvalRequestId: string | null; error: string | null; submittedAt: string | null; completedAt: string | null; createdAt: string; outputs: GenerationOutput[]; userName?: string;
}

export interface ApprovalDecision { id: string; actorId: string | null; fromStatus: string; toStatus: string; comment: string | null; createdAt: string; actorName?: string | null }
export interface ApprovalRequest {
  id: string; type: string; status: string; companyId: string; departmentId: string | null; requesterId: string; subjectType: string; subjectId: string; title: string; summary: string | null; payload: Record<string, unknown> | null;
  approverRoleKey: string | null; approverUserId: string | null; expiresAt: string | null; decidedAt: string | null; createdAt: string; requesterName?: string | null; canDecide: boolean; decisions: ApprovalDecision[];
}
export interface ApprovalRule {
  id: string; name: string; type: string; priority: number; enabled: boolean; companyId: string | null; departmentId: string | null; userId: string | null; providerKey: string | null; subscriptionId: string | null; resourceType: string | null; projectId: string | null;
  minCreditCost: number | null; minMonthlyCredits: number | null; autoApprove: boolean; approverRoleKey: string | null; approverUserId: string | null; expiresAfterHours: number;
}

export interface CreditAccount { id: string; ownerType: string; ownerId: string; balance: number; reserved: number; monthlyAllocation: number; dailyLimit: number | null; monthlyLimit: number | null; lowBalanceThreshold: number | null; ownerName: string; companyId: string | null; companyName: string | null; available: number; usedThisMonth: number }
export interface CreditTransaction { id: string; accountId: string; type: string; amount: number; balanceAfter: number; reservedAfter: number; description: string | null; isEstimate?: boolean; referenceType?: string | null; referenceId?: string | null; expiresAt?: string | null; createdAt: string }
export interface Budget { id: string; scopeType: string; scopeId: string; providerKey: string; period: string; currency: string; amount: number; creditLimit: number | null; downloadLimit: number | null; alertThresholdPct: number; notes: string | null; scopeName: string; spentEstimate: number; creditsUsed: number; utilisationPct: number; spendIsEstimate: boolean; companyId: string | null }

export interface Subscription {
  id: string; companyId: string; name: string; type: string; accountOwner?: string; billingPeriod: 'MONTHLY' | 'ANNUAL'; purchasePrice?: number; renewalPrice?: number | null; currency: string; startDate: string; expirationDate: string; renewalDate: string | null;
  paymentStatus?: string; autoRenew?: boolean; seatsTotal: number; apiAvailable: boolean; creditsAvailable: number | null; usageLimits: string | null; connectionId: string | null; licensingRestrictions: string | null; coveredCompanyIds: string[]; multiEntityLicenseConfirmed: boolean; notes?: string | null;
  provider: { key: string; name: string }; company: Ref; seatsAssigned: number; seatsAvailable: number; daysUntilExpiration: number; mySeat: boolean;
}
export interface Seat { id: string; userId: string; assignedAt: string; releasedAt: string | null; user: { id: string; fullName: string; email: string; companyId: string; status: string } }
export interface SubscriptionDetail extends Subscription { seats: Seat[] }
export interface SubscriptionInsight {
  id: string; name: string; provider: string; providerKey: string; company: string; billingPeriod: string; currency: string; monthlyCost: number; monthlyCostBase: number | null; baseCurrency: string; seatsTotal: number; seatsAssigned: number; seatsUnassigned: number; seatsIdle60d: number;
  idleSeats: { seatId: string; userId: string; fullName: string; status: string; assignedAt: string }[]; costPerSeatBase: number | null; costPerActiveSeatBase: number | null; estimatedWasteBase: number | null; daysUntilExpiration: number; expirationDate: string; autoRenew: boolean; paymentStatus: string;
}
export interface SubscriptionInsights { baseCurrency: string; totalMonthlyCostBase: number; subscriptions: SubscriptionInsight[] }

export interface Asset { id: string; companyId: string; projectId: string | null; uploadedById: string; kind: string; title: string; description: string | null; tags: string[]; fileName: string; mimeType: string; sizeBytes: number; scanStatus: string; providerKey: string | null; sourceUrl: string | null; createdAt: string; previewUrl?: string | null }
export interface LicenseRecord {
  id: string; companyId: string; projectId: string | null; providerKey: string; licenseHolder: string; resourceId: string; resourceTitle: string | null; licenseType: string; licenseDate: string; expiresAt: string | null; usageRestrictions: string | null; sourceUrl: string;
  certificateAssetId: string | null; downloadRequestId: string | null; notes: string | null; createdAt: string; project?: { id: string; name: string; code: string } | null; registeredByName?: string; companyName?: string; certificateUrl?: string | null;
}

export interface ReportMeta { key: string; title: string; financial: boolean }
export interface ReportResult {
  key: string; title: string; generatedAt: string; period: { from: string; to: string }; columns: { key: string; label: string; type?: 'number' | 'money' | 'date' | 'percent' | string }[]; rows: Record<string, unknown>[]; summary: Record<string, number | string | null>;
  comparison?: { period: { from: string; to: string }; summary: Record<string, number | string | null>; deltaPct: Record<string, number | null> }; chart?: { type: 'bar' | 'line' | 'pie'; x: string; series: string[] }; notes: string[];
}
export interface ReportSchedule { id: string; name: string; reportKey: string; filters: Record<string, unknown>; format: string; frequency: string; recipients: string[]; enabled: boolean; nextRunAt: string | null; lastRunAt: string | null; createdAt: string }

export interface Notification { id: string; type: string; severity: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }

export interface AdminDashboard {
  period: { from: string; to: string };
  totals: { employees: number; activeEmployees: number; connectedProviders: number; configuredProviders: number; activeSubscriptions: number; monthlySubscriptionCost: number | null; baseCurrency: string; creditBalance: number; creditBalanceLevel: string; creditConsumption: number; downloads: number; pendingRequests: number; aiGenerations: number; failedApiRequests: number };
  renewals: { id: string; name: string; provider: string; company: string; expirationDate: string; daysLeft: number; autoRenew: boolean; seatsTotal: number; seatsAssigned: number }[];
  usageByType: { type: string; count: number; credits: number }[];
  topDepartments: { id: string | null; name: string; credits: number; actions: number }[];
  topEmployees: { id: string; name: string; jobTitle?: string | null; credits: number; actions: number }[];
  providerDistribution: { providerKey: string | null; name: string; credits: number; actions: number }[];
  creditTrend: { date: string; credits: number }[];
  budgetUtilisation: { id: string; name: string; scopeType: string; amount: number; spentEstimate: number; currency: string; utilisationPct: number }[];
  providers: { id: string; provider: string; providerKey: string; name: string; mode: string; status: string; enabled: boolean; lastVerifiedAt: string | null; manualBalance: number | null; manualBalanceAt: string | null }[];
  alerts: { severity: string; title: string; detail: string; link: string }[];
  dataNotice: { containsMockData: boolean; mockConnections: string[]; demoSeed: boolean };
}
export interface MyDashboard {
  services: { key: string; name: string; description: string | null; integrationType: string; available: boolean; isMock: boolean; status: string }[];
  projects: { id: string; name: string; code: string; status: string; endDate: string | null }[];
  subscriptions: { id: string; name: string; expirationDate: string; provider: { key: string; name: string } }[];
  credits: CreditSummary;
  limits: { dailyDownloadLimit: number | null; monthlyDownloadLimit: number | null; downloadsToday: number; downloadsThisMonth: number };
  activeRequests: DownloadRequest[]; downloadHistory: DownloadRequest[]; favorites: Favorite[];
  recentOutputs: { id: string; model: string; type: string; prompt: string | null; isMock: boolean; completedAt: string | null; previewUrl: string | null }[];
  pendingApprovals: ApprovalRequest[]; approvalsToDecide: number; notifications: Notification[];
}
export interface SystemHealth {
  status: string;
  components: {
    database: { ok: boolean; pendingMigrations: number | null }; redis: { ok: boolean }; objectStorage: { ok: boolean; driver: string }; queue: Record<string, string | number> | null;
    email: { configured: boolean }; malwareScanner: { configured: boolean; required: boolean }; sso: { enabled: boolean }; encryption: { currentKeyVersion: number }; mockProviders: { allowed: boolean };
  };
  providers: { id: string; provider: string; name: string; mode: string; status: string; enabled: boolean; lastVerifiedAt: string | null; lastError: string | null; failedCalls24h: number }[];
  jobs: { stuck: number; failed24h: number };
  recentProviderFailures: { id: string; providerKey: string | null; occurredAt: string; metadata: Record<string, unknown> | null }[];
  version: string; environment: string; serverTime: string;
}
export interface PublicSettings { currencies: { base: string; rates: Record<string, number> }; branding: { productName: string; supportEmail: string } }
