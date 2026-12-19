# Credit accounting

## What a "credit" is
Hub credits are an **internal allocation unit** set by Finance. They are not provider credits and not money. Their
monetary value is an estimate: `credits × value per credit` (setting `credits.unitCost`, default 0.01 USD per credit — change it to your own figure). Provider
prices are not available through any API the hub uses, so **every monetary figure derived from usage is labelled
"estimated"** and every usage settlement is stored with `isEstimate = true`. Confirmed figures only enter the system
through manual reconciliation by Finance.

## Accounts and hierarchy
One account per owner (`ORGANIZATION`, `COMPANY`, `DEPARTMENT`, `USER`, `PROJECT`). Each has:
`balance`, `reserved`, `monthlyAllocation`, optional `dailyLimit`, `monthlyLimit`, `lowBalanceThreshold`.
`available = balance − reserved`.

The hierarchy is **nested caps, not a waterfall**. An operation by an employee is charged against *every* account in
their chain that exists: organisation → company → department → employee (+ project when one is selected). All of them
must have enough available credits. Consequences:
- A company can never spend more than it was given, no matter what its departments were allocated.
- Allocating to a department does not move credits out of the company; it sets how much of the company's pool that
  department may consume.
- The employee's effective allowance is the **minimum** available across the chain (`GET /credits/me` →
  `effectiveAvailable`).
- Employees without any account in their chain cannot spend (`NO_CREDIT_ALLOCATION`).

## Lifecycle of a charge
```
reserve(estimate)  ──►  provider operation  ──►  settle(actual)      on success
                                             └─►  release()           on failure, rejection, cancellation
```
1. **Reserve** — in one database transaction, all chain accounts are locked (`SELECT … FOR UPDATE`, ordered by id to
   avoid deadlocks), limits are checked, `reserved` is increased and a `RESERVATION` row is written per account.
2. **Settle** — `reserved` is decreased by the reserved amount and `balance` by the actual amount; a `SETTLEMENT` row is
   written. If the actual amount is lower, the difference simply becomes available again.
3. **Release** — `reserved` is decreased; a `RELEASE` row is written. Failed and cancelled operations cost nothing.
4. **Refund** — an authorised user can return settled credits (`REFUND`), referencing the original group.

Settling or releasing the same reservation twice is a no-op (the reservation status is checked under the lock), so a
retried worker cannot double-charge.

## Ledger
`credit_transactions` is append-only (enforced by a database trigger): type, signed `amount`, `reservedDelta`,
`balanceAfter`, `reservedAfter`, `groupId` (ties the rows of one operation across the chain), reference to the download
or job, provider, actor, description, `isEstimate`, optional `expiresAt`.

| Type | Effect | Created by |
| --- | --- | --- |
| `ALLOCATION` | + balance | Finance, monthly cycle, approved credit request |
| `RESERVATION` | + reserved | Start of a download / AI job |
| `SETTLEMENT` | − balance, − reserved | Successful operation |
| `RELEASE` | − reserved | Failure, rejection, cancellation |
| `REFUND` | + balance | Authorised correction |
| `ADJUSTMENT` | ± balance | Finance (reason mandatory, audited) |
| `TRANSFER_OUT` / `TRANSFER_IN` | − / + balance | Transfer between accounts |
| `EXPIRATION` | − balance | Temporary credits expired, month-end reset |
| `RECONCILIATION` | ± balance | Reserved for provider reconciliation entries |

The balance can always be recomputed from the ledger; `CHECK` constraints stop a negative balance or a reservation above
the balance even if application code were wrong.

## Limits
| Limit | Where | Error |
| --- | --- | --- |
| Available credits at each level | Credit account | `402 INSUFFICIENT_CREDITS` (names the level) |
| Daily credit limit | Credit account `dailyLimit` | `429 DAILY_LIMIT_REACHED` |
| Monthly credit limit | Credit account `monthlyLimit` | `429 MONTHLY_LIMIT_REACHED` |
| Budget credit cap per period (per provider or all) | Budget allocation `creditLimit` | `429 PROVIDER_CREDIT_LIMIT_REACHED` |
| Budget download cap per period | Budget allocation `downloadLimit` | `429 DOWNLOAD_LIMIT_REACHED` |
| Employee daily / monthly download limit | Employee record | `429 DAILY_DOWNLOAD_LIMIT_REACHED` / `MONTHLY_DOWNLOAD_LIMIT_REACHED` |

## Monthly cycle
At 00:05 UTC on the first day of each month (with an hourly catch-up that is idempotent per account and period), every
account with a `monthlyAllocation` receives it. Unused, unreserved credits from the previous month are **expired first**
(there is no roll-over in this release; grant a one-off allocation if a team must carry credits forward). Temporary allocations (for example an approved credit request with an end
date) are removed when they expire — only the part that is still unused.

## Transfers and adjustments
- **Transfer**: both accounts locked; only unreserved credits can be moved (`INSUFFICIENT_UNRESERVED_BALANCE`).
- **Adjustment**: positive or negative, mandatory reason, cannot take the balance below what is reserved.
- Both need `credits.manage` and are written to the audit log with before/after values.

## Budgets
A budget (`budget_allocations`) sets, per scope, provider (optional) and period (`YYYY-MM` or `YYYY`): a monetary amount
with currency, an optional hard credit cap, an optional download cap and an alert threshold (default 80 %).
Utilisation = estimated spend ÷ amount. Owners are notified once when the threshold is crossed and once at 100 %.

## Currencies
AED (base), USD and EUR (GBP and SAR rates are also pre-defined). Rates are static values maintained by Finance in Settings (default USD 3.6725, EUR 4.00 per AED-based conversion);
there is no automatic exchange-rate feed, so review them periodically.

## Alerts
- Low balance: when `available ≤ lowBalanceThreshold` (once per account and day).
- Budget threshold and budget exhausted.
- Failed operation: the employee is told that the reservation was released.

## Mock usage
Usage on mock connections goes through the same ledger so that the workflow can be demonstrated, but the usage rows are
flagged `isMock`. Dashboards show a demonstration-data notice and reports can exclude them (`dataMode=real`). Use a
separate environment for demonstrations; do not enable mock providers in production.

## Reconciling with the provider
1. Open the provider's own dashboard and note the remaining balance / invoice.
2. Integrations → connection → **Reconcile**: enter the value and date (stored and shown as "reported manually on …").
3. Compare with the *Credit consumption* report for the same period; adjust the per-model credit rules or the value per
   credit so that internal credits track real cost more closely.
