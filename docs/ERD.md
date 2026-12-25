# Entity-relationship diagram

> Since 1.2.0 access and credits live on `users` (`isAdmin`, `permissions`) and on the USER credit account. `companies`, `departments`,
> `projects`, `project_members`, `roles`, `role_permissions`, `user_roles`, provider access grants and `budget_allocations` are legacy
> tables: their rows stay for history and are not used by the application.

Generated from `apps/api/prisma/schema.prisma` (36 tables, 35 foreign-key relations). GitHub, GitLab and most Markdown
viewers render the Mermaid block below. Tables with more than 14 columns are truncated in the diagram — the schema file
is the source of truth. Polymorphic references (for example `CreditAccount.ownerId`, `ApprovalRequest.subjectId`,
`BudgetAllocation.scopeId`, `AuditLog.targetId`) are intentionally not foreign keys and therefore have no line.

```mermaid
erDiagram
  Organization ||--o{ Company : "organization"
  Company ||--o{ Department : "company"
  User |o--o{ Department : "manager"
  Organization ||--o{ User : "organization"
  Company ||--o{ User : "company"
  Department |o--o{ User : "department"
  User |o--o{ User : "manager"
  User ||--o{ RefreshToken : "user"
  Organization ||--o{ Role : "organization"
  Role ||--o{ RolePermission : "role"
  Permission ||--o{ RolePermission : "permission"
  User ||--o{ UserRole : "user"
  Role ||--o{ UserRole : "role"
  Organization ||--o{ ProviderConnection : "organization"
  Provider ||--o{ ProviderConnection : "provider"
  Provider ||--o{ ProviderAccess : "provider"
  Provider ||--o{ ProviderPolicy : "provider"
  User ||--o{ PolicyAcknowledgement : "user"
  ProviderPolicy ||--o{ PolicyAcknowledgement : "policy"
  Provider ||--o{ Subscription : "provider"
  Company ||--o{ Subscription : "company"
  Subscription ||--o{ SubscriptionSeat : "subscription"
  User ||--o{ SubscriptionSeat : "user"
  Company ||--o{ Project : "company"
  Department |o--o{ Project : "department"
  Project ||--o{ ProjectMember : "project"
  User ||--o{ ProjectMember : "user"
  Company ||--o{ Asset : "company"
  User ||--o{ Favorite : "user"
  DownloadRequest ||--o{ DownloadTransaction : "request"
  GenerationJob ||--o{ GenerationOutput : "job"
  CreditAccount ||--o{ CreditTransaction : "account"
  ApprovalRequest ||--o{ ApprovalDecision : "request"
  User ||--o{ Notification : "user"
  Organization ||--o{ SystemSetting : "organization"
  Organization {
    String id PK
    String name
    String slug UK
    String defaultCurrency
    DateTime createdAt
    DateTime updatedAt
  }
  Company {
    String id PK
    String organizationId FK
    String name
    String slug
    String legalName
    String brandColor
    String logoUrl
    String defaultCurrency
    Boolean isActive
    DateTime deletedAt
    DateTime createdAt
    DateTime updatedAt
  }
  Department {
    String id PK
    String companyId FK
    String name
    String code
    String managerId FK
    DateTime deletedAt
    DateTime createdAt
    DateTime updatedAt
  }
  User {
    String id PK
    String organizationId FK
    String companyId FK
    String departmentId FK
    String employeeId
    String fullName
    String email UK
    String passwordHash
    String jobTitle
    String managerId FK
    Boolean isAdmin
    String[] permissions
    UserStatus status
    String locale
    String theme
    Boolean twoFactorEnabled
    string more_14_columns
  }
  RefreshToken {
    String id PK
    String userId FK
    String familyId FK
    String tokenHash UK
    DateTime expiresAt
    DateTime revokedAt
    String replacedById FK
    String ip
    String userAgent
    DateTime createdAt
  }
  Role {
    String id PK
    String organizationId FK
    String key
    String name
    String description
    RoleScope scope
    Boolean isSystem
    DateTime createdAt
    DateTime updatedAt
  }
  Permission {
    String id PK
    String key UK
    String name
    String category
    String description
  }
  RolePermission {
    String roleId FK
    String permissionId FK
  }
  UserRole {
    String userId FK
    String roleId FK
    String assignedById FK
    DateTime createdAt
  }
  Provider {
    String id PK
    String key UK
    String name
    String description
    String websiteUrl
    String docsUrl
    IntegrationType integrationType
    Json capabilities
    Boolean isActive
    DateTime createdAt
    DateTime updatedAt
  }
  ProviderConnection {
    String id PK
    String organizationId FK
    String providerId FK
    String companyId FK
    String name
    ConnectionMode mode
    ConnectionStatus status
    String accountType
    String credentialsEnc
    String credentialsHint
    Json capabilities
    Json entitlements
    Json creditRules
    Json limits
    string more_10_columns
  }
  ProviderAccess {
    String id PK
    String providerId FK
    String companyId FK
    String departmentId FK
    String userId FK
    Boolean allowed
    String allowedModels
    DateTime createdAt
    DateTime updatedAt
  }
  ProviderPolicy {
    String id PK
    String providerId FK
    Int version
    String title
    String content
    Boolean isActive
    DateTime effectiveAt
    DateTime createdAt
  }
  PolicyAcknowledgement {
    String userId FK
    String policyId FK
    DateTime acknowledgedAt
    String ip
  }
  Subscription {
    String id PK
    String providerId FK
    String companyId FK
    String name
    String type
    String accountOwner
    BillingPeriod billingPeriod
    Decimal purchasePrice
    Decimal renewalPrice
    String currency
    DateTime startDate
    DateTime expirationDate
    DateTime renewalDate
    PaymentStatus paymentStatus
    string more_13_columns
  }
  SubscriptionSeat {
    String id PK
    String subscriptionId FK
    String userId FK
    String assignedById FK
    DateTime assignedAt
    DateTime releasedAt
  }
  Project {
    String id PK
    String companyId FK
    String departmentId FK
    String code
    String name
    String description
    String clientName
    ProjectStatus status
    DateTime startDate
    DateTime endDate
    String createdById FK
    DateTime deletedAt
    DateTime createdAt
    DateTime updatedAt
  }
  ProjectMember {
    String projectId FK
    String userId FK
    String role
    DateTime createdAt
  }
  Asset {
    String id PK
    String companyId FK
    String projectId FK
    String uploadedById FK
    AssetKind kind
    String title
    String description
    String tags
    String storageKey UK
    String fileName
    String mimeType
    Int sizeBytes
    String checksum
    ScanStatus scanStatus
    string more_6_columns
  }
  AssetLicense {
    String id PK
    String companyId FK
    String projectId FK
    String providerKey
    String licenseHolder
    String resourceId
    String resourceTitle
    String licenseType
    DateTime licenseDate
    DateTime expiresAt
    String usageRestrictions
    String sourceUrl
    String certificateAssetId FK
    String downloadRequestId UK
    string more_4_columns
  }
  Favorite {
    String id PK
    String userId FK
    String providerKey
    String resourceId
    String resourceType
    String title
    String previewUrl
    String sourceUrl
    String projectId FK
    DateTime createdAt
  }
  DownloadRequest {
    String id PK
    String userId FK
    String companyId FK
    String departmentId FK
    String projectId FK
    String providerKey
    String connectionId FK
    String subscriptionId FK
    String resourceId
    String resourceTitle
    String resourceUrl
    String resourceType
    String fileFormat
    BigInt fileSizeBytes
    string more_15_columns
  }
  DownloadTransaction {
    String id PK
    String downloadRequestId FK
    String userId FK
    String companyId FK
    String providerKey
    Boolean success
    Int creditsCharged
    String providerReference
    String fileType
    BigInt fileSizeBytes
    String deliveredVia
    String error
    DateTime executedAt
  }
  GenerationJob {
    String id PK
    String userId FK
    String companyId FK
    String departmentId FK
    String projectId FK
    String providerKey
    String connectionId FK
    GenerationType type
    String model
    String prompt
    Json params
    String referenceAssetIds
    String aspectRatio
    String resolution
    string more_16_columns
  }
  GenerationOutput {
    String id PK
    String jobId FK
    Int index
    String assetId FK
    String storageKey
    String mimeType
    Int sizeBytes
    String text
    DateTime createdAt
  }
  CreditAccount {
    String id PK
    String organizationId FK
    CreditOwnerType ownerType
    String ownerId FK
    Int balance
    Int reserved
    Int monthlyAllocation
    Int dailyLimit
    Int monthlyLimit
    Int lowBalanceThreshold
    DateTime createdAt
    DateTime updatedAt
  }
  CreditTransaction {
    String id PK
    String accountId FK
    CreditTxType type
    Int amount
    Int reservedDelta
    Int balanceAfter
    Int reservedAfter
    ReservationStatus reservationStatus
    String groupId FK
    String referenceType
    String referenceId FK
    String providerKey
    Boolean isEstimate
    String description
    string more_3_columns
  }
  BudgetAllocation {
    String id PK
    String organizationId FK
    CreditOwnerType scopeType
    String scopeId FK
    String providerKey
    String period
    String currency
    Decimal amount
    Int creditLimit
    Int downloadLimit
    Int alertThresholdPct
    String notes
    DateTime createdAt
    DateTime updatedAt
  }
  UsageRecord {
    String id PK
    String organizationId FK
    String companyId FK
    String departmentId FK
    String userId FK
    String projectId FK
    String providerKey
    UsageType type
    Int credits
    Decimal costAmount
    String costCurrency
    Boolean costIsEstimate
    Boolean isMock
    Boolean success
    string more_4_columns
  }
  ApprovalRule {
    String id PK
    String organizationId FK
    String name
    ApprovalType type
    Int priority
    Boolean enabled
    String companyId FK
    String departmentId FK
    String userId FK
    String providerKey
    String subscriptionId FK
    String resourceType
    String projectId FK
    Int minCreditCost
    string more_7_columns
  }
  ApprovalRequest {
    String id PK
    String organizationId FK
    String companyId FK
    String departmentId FK
    String requesterId FK
    ApprovalType type
    ApprovalStatus status
    String ruleId FK
    String approverRoleKey
    String approverUserId FK
    String subjectType
    String subjectId FK
    String title
    String summary
    string more_6_columns
  }
  ApprovalDecision {
    String id PK
    String approvalRequestId FK
    String actorId FK
    ApprovalStatus fromStatus
    ApprovalStatus toStatus
    String comment
    DateTime createdAt
  }
  Notification {
    String id PK
    String userId FK
    String type
    String severity
    String title
    String body
    String link
    Json data
    String dedupeKey UK
    DateTime readAt
    DateTime emailedAt
    DateTime createdAt
  }
  AuditLog {
    String id PK
    String organizationId FK
    String companyId FK
    String actorId FK
    String actorEmail
    String action
    String targetType
    String targetId FK
    Json changes
    AuditResult result
    String requestId FK
    String ip
    String userAgent
    DateTime createdAt
  }
  SystemSetting {
    String id PK
    String organizationId FK
    String key
    Json value
    Boolean isSecret
    String updatedById FK
    DateTime createdAt
    DateTime updatedAt
  }
  ScheduledReport {
    String id PK
    String organizationId FK
    String createdById FK
    String name
    String reportKey
    Json filters
    String format
    ReportFrequency frequency
    String recipients
    Boolean enabled
    DateTime lastRunAt
    DateTime nextRunAt
    DateTime createdAt
    DateTime updatedAt
  }
```