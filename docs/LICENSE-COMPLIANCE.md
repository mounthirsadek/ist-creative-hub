# Licence compliance

This document explains how the hub supports licence compliance. It is **not legal advice**; provider terms change and
the organisation's Legal/Compliance function must review the current terms of each provider before go-live and at each
renewal. The provider statements below were gathered in December 2026 and could not be re-read on the providers' own
sites from the build environment.

## Principles implemented in the product
| Principle | How the hub enforces it |
| --- | --- |
| No shared credentials | Provider API keys stay on the server. Envato Elements is used only through each employee's own seat on the official site. The hub stores no Envato passwords, cookies or sessions |
| No unauthorised automation | No scraping, headless browsing, cookie reuse or CAPTCHA handling exists in the code base. Envato has no HTTP client at all |
| Named, traceable use | Every download and AI job records employee, company, department, project, provider, resource, time and credits |
| Licence evidence | A licence record is created for each completed download: provider, resource id and URL, licence type, holder (company), date, project, restrictions, optional certificate file |
| One download = one licensed use | Provider files are not cached for reuse. A second employee needing the same item triggers a new provider download (and charge). Duplicate detection warns the *same* employee before paying twice |
| No redistribution library | Third-party **source files are not stored** by default. The asset library holds the organisation's own work, AI outputs, brand assets and licence documents. Storing a provider source file requires an administrator to record that the licence permits it (`sourceAssetStorage` on the connection) |
| Entity boundaries | Subscriptions belong to one company. Seats and connections are shared across companies only when "covered companies" is recorded **and** the multi-entity licence confirmation is ticked |
| Informed users | Each provider has a versioned usage policy that employees must acknowledge before first use and again after every change; acknowledgements are stored with time and IP address |
| Audit | Append-only audit log of access, approvals, configuration and exports |

## Provider notes
### Envato Elements
- Licences are registered **per end use (project)** while the subscription is active; the hub asks for the project on
  every request and reminds the employee to register the project licence on Envato when downloading.
- Seats are personal. Sharing a login is a breach of terms — the hub's seat model and policy text make that explicit.
- Whether one subscription may serve several legal entities depends on the plan (Individual / Teams / Enterprise).
  **Decision required:** obtain written confirmation from Envato before ticking the multi-entity confirmation.
- What happens to already-licensed uses after cancellation, and the rules for items removed from the library, are set by
  Envato's licence terms — keep the licence certificates (upload them to the licence record).

### Freepik / Magnific (API)
- API use is governed by the API services terms, separate from the website subscription. **Decision required:** Legal to
  confirm that an internal, multi-user, multi-entity tool is within the purchased API plan and whether the provider must
  be informed. The hub blocks enabling a live connection until an administrator confirms this.
- Free-tier stock content generally requires attribution; premium content does not. The hub shows the
  `attributionRequired` flag returned with the licence information and stores it on the licence record.
- Do not build a competing library: the hub only stores metadata and licence records for stock items.
- AI outputs: review the provider's terms on ownership, commercial use and prohibited content. The AI usage policy in
  the hub requires employees not to submit confidential, personal or third-party material without the right to do so,
  and to review outputs for rights and accuracy before publication.

## Records and reports
| Need | Where |
| --- | --- |
| Proof of licence for an asset used in a campaign | Assets & Compliance → Licences (filter by project) |
| Downloads without a licence record, expired licences, missing certificates | Report *License compliance* |
| Who downloaded what, when, for which project | Report *Downloads*; Audit log |
| Who acknowledged which policy version | Audit log (`policy.acknowledged`); `policy_acknowledgements` table |
| Seats held by leavers or unused seats | Subscriptions → Insights; report *Unused subscriptions* |

## Open decisions for the business
1. Multi-entity coverage of each subscription (Envato, Freepik/Magnific) — written confirmation from the provider.
2. Disclosure of the internal application to Magnific under the API terms.
3. Whether any provider licence permits storing source files centrally (default: no).
4. Retention period for licence records after a subscription ends (default: kept indefinitely).
5. Policy texts — the shipped texts are sensible defaults and must be reviewed by Compliance.
