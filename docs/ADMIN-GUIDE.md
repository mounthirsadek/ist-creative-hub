# Administrator guide

For Super Administrators, Company Administrators, IT Administrators and Finance Managers. Menu names follow the
application's navigation: **Overview · Workspace · Management · Assets & Compliance · Analytics · Administration**.

## 1. Roles at a glance
| Role | Scope | Typical use |
| --- | --- | --- |
| Super Administrator | Organisation | Everything |
| Company Administrator | One company | Employees, departments, projects, subscriptions, approvals for that company |
| Department Manager | One department | Approvals, projects and usage of the department |
| Finance Manager | Organisation | Credits, budgets, subscription costs, financial reports |
| IT Administrator | Organisation | Integrations, employees, system health, settings |
| Graphic Designer / Video Editor / Marketing Specialist / Web Developer | Self | Creative work with the tools their role includes |
| Employee | Self | Browse and submit download **requests** (always approved by someone else) |
| Auditor | Organisation, read-only | Records, reports, audit log |

Custom roles: Management → Roles → New role; pick a scope and permissions. You can only grant what you hold yourself.
The eleven predefined roles cannot be deleted.

## 2. People
- **Add an employee**: Management → Employees → New. Employee ID, name, work e-mail, company, department, manager,
  role(s). The system shows a temporary password once; the employee must change it at first sign-in. With SSO enabled
  the employee can simply sign in with the corporate account — the record must exist first (no self-registration).
- **Suspend / deactivate**: Employees → open → Status. Access ends immediately (all sessions revoked). Then release
  their seats under Subscriptions.
- **Reset password / reset 2FA**: Employees → open → Security. Both actions are audited.
- **Move company or department**: edit the employee; their session is refreshed and their access follows the new scope.
- Per-employee daily and monthly download limits are on the employee record.

## 3. Companies and departments
Management → Companies / Departments. Data is isolated per company; only organisation-scoped roles see across
companies. A company or department that still has employees cannot be deleted.

## 4. Providers (Administration → Integrations)
Follow the ten-step wizard. Details and the go-live checklist: `PROVIDER-INTEGRATIONS.md`.
- **Envato Elements** → mode *Manual workflow*. No credentials are requested.
- **Freepik** and **Magnific AI** → mode *Live API*, paste the API key (stored encrypted, never shown again), verify,
  choose enabled models, set credit rules and limits, confirm disclosure, enable.
- **Mock** connections exist only where `ALLOW_MOCK_PROVIDERS=true`; they are labelled MOCK everywhere.
- **Who may use a provider**: Management → Providers → Access. Grant per company, department or employee; AI models
  can be restricted per grant. A role permission alone is not enough.
- **Usage policy**: Providers → Policy → Publish new version. Everyone must acknowledge again before the next use.
- **Connection health**: statuses are re-checked every 30 minutes; administrators are notified on change.
- **Reconcile**: record the balance shown in the provider's own dashboard (the API does not expose it).
- **Rotate a key**: wizard step 3 again with the new key → Verify. Old key is overwritten.

## 5. Subscriptions (Management → Subscriptions)
Record every plan with dates, price, seats and owner; assign seats to named employees; watch the expiry countdown and the
Insights tab (idle seats, cost per active seat, estimated waste). See `SUBSCRIPTION-MANAGEMENT.md`.

## 6. Credits and budgets (Management → Credits & Budgets)
1. Create accounts top-down: organisation → company → department → employee (and project if you want project caps).
2. **Allocate** credits or set a **monthly allocation** (granted on the 1st; unused credits expire).
3. Optional daily / monthly limits and a low-balance alert per account.
4. **Budgets**: monetary budget per scope, provider and period with an alert threshold; optional hard credit and
   download caps.
5. **Adjust / transfer** with a reason; **credit requests** from employees arrive under Approvals.
All monetary usage figures are estimates. See `CREDIT-ACCOUNTING.md`.

## 7. Approvals (Management → Approvals)
- **Rules** decide when approval is needed. A rule matches on request type (download, AI generation, credit request,
  subscription purchase) and, optionally, company, department, employee, provider, subscription, project, resource type
  or a minimum credit cost. It names the approver (a role or a specific person), can auto-approve, and sets how long the
  request stays open (default 72 hours). The lowest priority number wins.
- Employees with only *request* permission always need approval for downloads.
- Approvers cannot approve their own requests. Rejection needs a comment. Pending requests expire automatically.

## 8. Assets and licences (Assets & Compliance)
- Library of the organisation's own files, AI outputs and licence documents — scanned for malware, private, served
  through short-lived links.
- Licence records are created automatically on completed downloads; add or correct them manually, attach certificates.
- Run *License compliance* regularly (Analytics → Reports).

## 9. Reports (Analytics → Reports)
Thirteen reports with filters (period, company, department, employee, provider, project), export to CSV / Excel / PDF,
and scheduled delivery by e-mail (daily, weekly, monthly). Financial reports need the financial permission. Reports
that include usage from mock connections say so at the top; choose "real data only" to exclude it.

## 10. Audit log (Administration → Audit log)
Search by actor, action, target, result and period. Entries cannot be edited or deleted. Export through the
*Audit activity* report.

## 11. Settings (Administration → Settings)
Credit value and currencies · reminder days · duplicate-download window · whether a project is mandatory for downloads
and generations · Slack/Teams webhook and which events are posted · retention · branding.

## 12. System health (Administration → System health)
Database, Redis, queue depth, storage, malware scanner, mail and provider connection status. See `TROUBLESHOOTING.md`.

## 13. Routine
| When | What |
| --- | --- |
| Daily | Pending approvals; failed jobs; connection status |
| Weekly | Idle seats; budget utilisation; low balances |
| Monthly | Reconcile provider balances; licence compliance report; review leavers |
| Quarterly | Access review (roles, provider grants); restore test; rotate provider keys |
| At renewal | Re-check provider terms and multi-entity coverage; update subscription record |
