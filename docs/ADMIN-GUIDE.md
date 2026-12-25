# Administrator guide

For administrators and anyone with management access. Everything about a person is set in one place: their user account.

## 1. Two kinds of account
| Account type | What it can do |
| --- | --- |
| **Administrator** | Everything. No switches to set |
| **Employee** | Only what is switched on in the account |

| Switch | Allows |
| --- | --- |
| Freepik / Magnific stock | Search and request images, vectors and videos |
| Envato Elements | Request items through the official site (also needs a seat, see Subscriptions) |
| Download directly | Download without waiting for approval, unless a rule asks for one. Off = every download is a request |
| AI images · AI video · Upscale images | The matching tools under *Create with AI* |
| File library | Shared files, own uploads and licence records |
| Approve requests | Decide requests; sees everyone's downloads and AI jobs |
| Users and credits | Create accounts, set access and credits (never more access than the person has) |
| Reports · Subscriptions · Audit log | The matching pages |
| Integrations and settings | API keys, approval rules, licence records, system settings and health |

## 2. Users (People & subscriptions → Users)
- **Add a user**: name, work e-mail, account type, credits, switches → Save. A temporary password is shown once; it must be changed at
  first sign-in. With SSO enabled the person can sign in with the corporate account, but the record must exist first.
- **Change access, credits or limits**: open the user → Edit. Changes apply from the person's next action.
- **Credits** is what the person can spend from now on. **Monthly credits** (optional) resets the balance to that number on the 1st.
- **Download limits** per day and per month are optional.
- **Suspend / deactivate**, **reset password**, **reset two-step verification**: the row menu. Access ends immediately. Release the
  person's seats under Subscriptions afterwards.
- *limited* next to a switch: the account has only part of that access (possible for accounts created before 1.2). It stays as it is until
  you change that switch.
- Nobody can change their own access. Keep at least two administrators.

## 3. The organisation
There is one organisation. Its name, and the legal name written on licence records, are under Settings → Organisation. Companies,
departments, projects and roles do not exist any more; old records keep their history in the database.

## 4. Providers (Administration → Integrations)
Follow the ten-step wizard. Details and the go-live checklist: `PROVIDER-INTEGRATIONS.md`.
- **Envato Elements** → mode *Manual workflow*. No credentials are requested.
- **Freepik** and **Magnific AI** → mode *Live API*, paste the API key (stored encrypted, never shown again), verify,
  choose enabled models, set credit rules and limits, confirm disclosure, enable.
- **Mock** connections exist only where `ALLOW_MOCK_PROVIDERS=true`; they are labelled MOCK everywhere.
- **Who may use a provider**: the switches on each user account.
- **Usage policy**: Providers → Policy → Publish new version. Everyone must acknowledge again before the next use.
- **Connection health**: statuses are re-checked every 30 minutes; administrators are notified on change.
- **Reconcile**: record the balance shown in the provider's own dashboard (the API does not expose it).
- **Rotate a key**: wizard step 3 again with the new key → Verify. Old key is overwritten.

## 5. Subscriptions (Management → Subscriptions)
Record every plan with dates, price, seats and owner; assign seats to named employees; watch the expiry countdown and the
Insights tab (idle seats, cost per active seat, estimated waste). See `SUBSCRIPTION-MANAGEMENT.md`.

## 6. Credits
One balance per person, set in the user account. When somebody asks for more, the request appears under Approvals; approving it adds the
credits. Every change is kept in the credit history of the user. Money figures are estimates. See `CREDIT-ACCOUNTING.md`.

## 7. Approvals (Management → Approvals)
- **Rules** decide when approval is needed. A rule matches on request type (download, AI generation, credit request,
  subscription purchase) and, optionally, employee, provider, subscription, resource type
  or a minimum credit cost. It names one approver, or anyone with *Approve requests*, can auto-approve, and sets how long the
  request stays open (default 72 hours). The lowest priority number wins.
- Employees without *Download directly* always need approval for downloads.
- Approvers cannot approve their own requests. Rejection needs a comment. Pending requests expire automatically.

## 8. Assets and licences (Assets & Compliance)
- Library of the organisation's own files, AI outputs and licence documents — scanned for malware, private, served
  through short-lived links.
- Licence records are created automatically on completed downloads; add or correct them manually, attach certificates.
- Run *License compliance* regularly (Analytics → Reports).

## 9. Reports (Analytics → Reports)
Ten reports with filters (period, employee, provider), export to CSV / Excel / PDF,
and scheduled delivery by e-mail (daily, weekly, monthly). Financial reports need the financial permission. Reports
that include usage from mock connections say so at the top; choose "real data only" to exclude it.

## 10. Audit log (Administration → Audit log)
Search by actor, action, target, result and period. Entries cannot be edited or deleted. Export through the
*Audit activity* report.

## 11. Settings (Administration → Settings)
Credit value and currencies · reminder days · duplicate-download window · licence holder · Slack/Teams webhook and which events are posted · retention · branding.

## 12. System health (Administration → System health)
Database, Redis, queue depth, storage, malware scanner, mail and provider connection status. See `TROUBLESHOOTING.md`.

## 13. Routine
| When | What |
| --- | --- |
| Daily | Pending approvals; failed jobs; connection status |
| Weekly | Idle seats; low balances |
| Monthly | Reconcile provider balances; licence compliance report; review leavers |
| Quarterly | Access review (user accounts and their switches); restore test; rotate provider keys |
| At renewal | Re-check provider terms and multi-entity coverage; update subscription record |
