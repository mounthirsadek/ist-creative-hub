# Subscription management

## What a subscription record holds
Provider, plan name and type, account owner (the mailbox or person who owns the provider account — never
a password), billing period (monthly / annual), purchase and renewal price with currency, start, expiration and renewal
dates, payment status, auto-renew flag, total seats, whether API access is included, included credits, usage limits,
linked provider connection, licensing restrictions and
notes. Cost fields (`purchasePrice`, `renewalPrice`, `paymentStatus`, `accountOwner`, `autoRenew`, `notes`) are returned
only to accounts holding `subscriptions.view_costs`.

## Seats
- A seat links one subscription to **one named employee**. Assigning uses a row lock, so concurrent requests can never
  exceed `seatsTotal`.
- Only active employees can hold a seat. Suspending or deactivating an employee does not silently free the seat — the
  insights view lists it so an administrator can release and reassign it.
- The hub does not check legal entities. If the plan covers only one company, assign its seats only to people who work for that company.
- Seat-based providers (Envato Elements) require the requesting employee to hold a seat; the hub never lets one person
  use another person's seat.
- Reducing `seatsTotal` below the number of assigned seats is refused.

## Renewal reminders
The scheduler runs hourly. For each subscription it finds the tightest reminder threshold reached (default
30 / 15 / 7 / 3 / 1 days, setting `subscriptions.reminderDays`) and notifies everyone who manages subscriptions  (in-app, e-mail, and the Slack/Teams webhook if configured). Each threshold is sent **once** per subscription and
expiry date (`notifications.dedupeKey`). Severity becomes "error" at three days or less.

## Insights (`GET /subscriptions/insights`, Finance and administrators)
| Figure | Meaning |
| --- | --- |
| Monthly cost | Renewal price (or purchase price) ÷ 12 for annual plans |
| Monthly cost in base currency | Converted with the rates in Settings → Currencies (AED base, USD, EUR) |
| Seats assigned / unassigned | From seat records |
| Idle seats (60 days) | Seat holders with no recorded usage of that provider in 60 days |
| Cost per seat / per active seat | Monthly cost ÷ seats, ÷ active holders |
| Estimated waste | Cost per seat × (unassigned + idle seats) |
| Days until expiration | For the countdown and reminder badges |

The *Subscription cost* and *Unused subscriptions* reports provide the same data over time, with export.

## Purchase requests
Any employee can ask for a new plan or more seats (`POST /subscriptions/purchase-requests`). This creates an approval
request of type `SUBSCRIPTION_PURCHASE`; only an approver who also holds `subscriptions.manage` can decide it. Approval
records the decision — the purchase itself is made with the provider, after which the subscription is entered in the hub.

## Typical procedures
| Task | Steps |
| --- | --- |
| New subscription | Management → Subscriptions → New → fill in plan, dates, seats → assign seats |
| Renewal | Open the subscription → update expiration / renewal date and price (the change is audited) |
| Leaver | Employees → suspend/deactivate (access ends immediately) → Subscriptions → release their seats |
| Use by several legal entities | Only after the provider confirms coverage in writing; record it in the licensing restrictions |
| Cancel | Delete the subscription (soft delete; seats are released, history remains) |
