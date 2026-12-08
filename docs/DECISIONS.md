# Decision Log

Accepted decisions are binding until the owner explicitly changes them. Add new entries; do not erase historical decisions.

## Accepted

### D-001 — Single operations portal excluding daily accounts

- Date: 2026-08-19
- Decision: Syoat ERP will be the single access point for D2C operational activities, excluding daily financial accounts such as expenses, sales/revenue books, cash received or paid, and cash flow.
- Consequence: Sales order references, quantities, fulfilment, dispatch, cancellations, and returns are allowed for inventory and channel operations, but they must not become a sales ledger, collections record, or cash-flow system. Operational purchasing values and inventory estimates are allowed, but bookkeeping and statutory accounting workflows are not.

### D-002 — PIN-only access

- Date: 2026-08-19
- Decision: Employees authenticate using a PIN. No password, email-link, social-login, or customer-login flow will be added.
- Consequence: PIN security requires server-side verification, hashing, uniqueness, rate limiting, lockout, auditing, and temporary sessions.

### D-003 — Fixed, owner-controlled staff allowlist

- Date: 2026-08-19
- Decision: There will be no public signup, employee-created users, invitations, or in-app add-user feature. Only existing owner-authorized staff records can access the ERP.
- Consequence: Staff activation, deactivation, roles, and PIN resets remain owner-controlled administrative operations outside normal employee workflows.

### D-004 — Correct foundations before new modules

- Date: 2026-08-19
- Decision: Security, authorization, source control, concurrency, inventory correctness, and FBA reconciliation are corrected before adding website, marketplace, social, or collaboration modules.
- Consequence: New feature requests are placed on the roadmap unless they address a foundation risk.

### D-005 — Google Sheets/Apps Script remain near-term backend

- Date: 2026-08-19
- Decision: Preserve the current backend initially while introducing boundaries that support a later database/API migration.
- Consequence: Implement explicit API/domain/repository layers and compensate for Sheets' lack of transactions.

### D-006 — Amazon FCs are distinct locations

- Date: 2026-08-19
- Decision: FBA transit and each actual Amazon fulfilment centre are separate inventory locations with explicit receipt/reconciliation movements.
- Consequence: A snapshot cannot silently substitute for shipment receipt history.

### D-007 — Local changes; owner-controlled deployment

- Date: 2026-08-19
- Decision: Project work is saved and verified in the local repository. The owner will deploy Apps Script and publish the frontend themselves.
- Consequence: Coding tasks must not deploy, publish, push to GitHub, or mutate the live workbook. Every handoff must identify the exact local files changed and any manual deployment step the owner may perform after review.

### D-008 — Interim local PIN-session policy

- Date: 2026-08-19
- Decision: Implement the secure session foundation locally with compatibility for the existing four-digit numeric PIN UI, five failed attempts, a fifteen-minute lock, an eight-hour maximum session, thirty-minute inactivity expiry, no browser persistence, and server PIN confirmation before every current write.
- Consequence: These settings can be reviewed before release. The PIN hash format supports a later move to six digits without redesigning session storage.

### D-009 — Redesign files are ignored test artifacts

- Date: 2026-08-19
- Decision: `index-redesign.html` and `syoat-app-redesign.js` are old test uploads created before editing the live version. They are excluded from active development, tests, API catalogues and publication.
- Consequence: The active frontend source is `index.html` and `syoat-app.js`. Do not edit or publish the redesign artifacts unless the owner explicitly reverses this decision.

### D-010 — Central capability matrix preserves current role intent

- Date: 2026-08-19
- Decision: Every authenticated business action is assigned one backend capability, and roles receive the capability groups documented in `ROLE_CAPABILITIES.md`.
- Consequence: Backend enforcement is authoritative. Existing handler-level role, ownership, maker-checker and state rules remain as narrower restrictions.

### D-011 — Founder and Co-Founder replace the retired Owner role

- Date: 2026-08-19
- Decision: `Owner` is not a valid ERP role. Founder and Co-Founder are the only top-authority roles and receive full classified operational capabilities.
- Consequence: The public picker omits `Owner` rows and login fails closed if the Staff role is unsupported. Any existing Sheet row using `Owner` must be changed manually to Founder or Co-Founder before deployment.

### D-012 — Serialized, durable writes compensate for Google Sheets transactions

- Date: 2026-08-19
- Decision: Every business command requires a request ID and runs inside one Apps Script script lock. Script Properties retain the command fingerprint, status, identifier checkpoints and result; aggregate headers and state fields are written last as commit markers.
- Consequence: Completed retries replay their original result. In-progress or failed requests stop for Founder review through the manual recovery functions documented in `WRITE_INTEGRITY.md`; they are never silently repeated.

### D-013 — Operational files are private and delivered through the authenticated API

- Date: 2026-08-19
- Decision: Uploaded evidence and generated marketplace reports remain private in Drive. Sheet rows store opaque file descriptors and the active frontend obtains file bytes only through a session-protected, capability- and movement-scoped POST action.
- Consequence: Public Drive links are unsupported. Existing files require the owner-run audit and hardening migration in `PRIVATE_FILES_AND_OPERATIONS.md`; in-app viewing is limited to 8 MB per file.

### D-014 — Safe operational errors and restricted health visibility

- Date: 2026-08-19
- Decision: Unexpected backend failures return only a safe message plus request/error references. Detailed records are kept in capped Script Properties storage, and only Founder/Co-Founder can view the sanitized system-health summary.
- Consequence: Resolved operational error records are cleaned after 90 days and storage is capped at 100. Business audit/document retention remains an open module-level policy decision.

### D-015 — Drive roots are environment-specific Script Properties

- Date: 2026-08-19
- Decision: Apps Script resolves the operational Drive root from `SYOAT_DRIVE_ROOT_FOLDER_ID` and the optional legacy folder from `SYOAT_LEGACY_ATTACHMENTS_FOLDER_ID`. Global folder-name discovery is unsupported.
- Consequence: Staging and production must use different explicit folder IDs. Missing/invalid configuration fails closed or appears in Founder health instead of falling back to a similarly named folder.

### D-016 — Performance improvements preserve PIN controls

- Date: 2026-08-19
- Decision: Phase 2 will reduce duplicate requests, lazy-load secondary modules, use revision-safe caching/incremental refresh, batch Sheet operations, classify retryable failures and measure performance. PIN login and server PIN reconfirmation before every write remain mandatory.
- Consequence: Performance telemetry is limited to safe action/timing/outcome/request-reference fields and must never contain actual PINs, PIN hashes/salts, session tokens, private file URLs or business payloads. Cached stock is not authoritative for approval, and retry optimization cannot weaken idempotency, locking, maker-checker or audit controls.

### D-017 — Effective staff access requires aligned active records; Opening Balance is Founder-only

- Date: 2026-10-23
- Decision: The public staff picker returns only identities active in both `Staff` and `App_Logins`, with live-schema `Staff.FullName` and `Staff.Role` authoritative. The backend accepts legacy `Staff.Name` only as a compatibility fallback for older fixtures/copies. Staff/App Login mismatches are reported without email or credential data in Founder System Health. Opening Balance is restricted to the Founder as a migration/setup action.
- Consequence: An archived or missing Staff record cannot appear in the picker even when its App Login remains active. Missing or inactive App Login rows continue to block access. Co-Founder retains broad operational access but neither receives the Opening Balance UI capability nor passes the backend Opening Balance guard. This code decision does not add, activate, archive, or delete any Sheet row.

### D-018 — FBA dispatch, receipt and report evidence form one controlled chain

- Date: 2026-10-27
- Decision: Align warehouse-to-FBA dispatch, transit, Amazon receipt and FBA report upload as one traceable inventory chain. A report snapshot is evidence and cannot silently substitute for a shipment receipt or auto-approve an unexplained adjustment. Phase 2 may implement an aggregate `AMAZON_FBA` bridge; individual FC stock locations, splits and full lifecycle automation remain Phase 3.

### D-019 — Owner-authorized direct-live Phase 2 FBA rollout

- Date: 2026-10-27
- Status: accepted owner exception
- Decision: The owner explicitly directed the Phase 2 FBA work to skip staging and proceed only against the live Apps Script/GitHub application. This exception applies to the prepared FBA bridge only and does not authorize historical inventory rewrites. Release order remains backend first, frontend second, followed by immediate live health, role-access, dispatch-draft and report-safety verification. Staff report uploads remain paused until those checks pass.
- Consequence: New dispatches must reference an open shipment, receipts must clear only linked dispatched quantity, partial/unresolved transit stays visible, duplicate report processing fails closed, and any remaining report variance uses a Pending maker-checker count/adjustment with reason and evidence. Historical records require a reviewed dry-run remediation; they are not silently edited or linked by date.

### D-020 — Imported FBA variances require classification before resolution

- Date: 2026-10-28
- Decision: An imported FBA report variance is reviewed only through the dedicated `Review FBA Variance` action. A Manager classifies it as sale timing, receipt, damage/loss, removal order or unexplained and records a short evidence note. Classification remains a Pending evidence record; it does not approve the count, create a movement or change stock.
- Consequence: Generic stock-count approve, edit and reject actions are blocked for imported FBA variance rows in both the frontend and backend. Any later inventory correction must be a separate evidence-backed resolution that preserves maker-checker, PIN confirmation, audit and recovery controls.

### D-021 — Keerthana and Sai Ram have no ERP access

- Date: 2026-10-29
- Decision: The owner explicitly denied ERP login access to Keerthana (active Co-Founder staff record) and Sai Ram (active Accounts staff record). Their Staff records remain active for business/audit identity, while `App_Logins` must contain one matching row each with status `Inactive` and blank PIN, PIN hash and PIN salt fields.
- Consequence: An explicit `Inactive` or `Archived` App Login row is a recorded intentional denial and is not a System Health mismatch. A completely missing login row for an active Staff record remains a mismatch until the owner records either an active login or an explicit non-active denial. Non-active login rows never appear in the picker and cannot authenticate.

### D-022 — Staging is excluded from the current Phase 2 workflow

- Date: 2026-10-30
- Status: accepted owner decision
- Decision: The owner excludes staging from the current Phase 2 continuation, synchronization and release workflow. Existing staging resources and records are retained as historical evidence but are not an open gate, required execution environment or prerequisite for current Phase 2 work. This supersedes the narrower D-019 exception and the older Phase 2 plan language that required staging/UAT and a staging rollback rehearsal.
- Consequence: Work remains local-first and the owner alone deploys, publishes or authorizes live-data changes. Before any owner-approved live release or migration, the project still requires local automated checks, an exact changed-file manifest, current backups, dry-run output for data changes, bounded/idempotent execution, backend-first release where applicable, immediate production smoke/reconciliation checks and a documented production rollback or recovery sequence. Excluding staging does not authorize Codex to deploy, publish, push, alter live configuration or mutate production data.

### D-023 — `main` is protected by pull-request CI

- Date: 2026-10-30
- Status: accepted owner decision
- Decision: repository changes to `main` flow through a pull request and the required `Verify repository` GitHub Actions check. Active ruleset `Protect main` (`26201018`) requires the branch to be up to date, blocks branch deletion and force pushes, has no bypass actors, and requires zero approving reviews so the single owner is not deadlocked.
- Consequence: D-007 remains the default prohibition on agents pushing or publishing without owner authority, but an explicit owner instruction may authorize branch push, pull-request creation and merge. Repository authorization never implies Apps Script deployment, GitHub Pages publication, production-configuration changes or live-data writes; those remain separately owner-controlled.

### D-024 — External Amazon shipment reference has a dedicated field

- Date: 2026-10-31
- Status: accepted owner decision; backend deployed
- Decision: `FBA_Shipments.AmazonReferenceID` stores the external Seller Central shipment/reference value. `FBA_Shipments.ShipmentID` remains the ERP's immutable internal `SHIP-...` identifier, and `Movement_Headers.AmazonShipmentID` remains the internal link to that plan. New shipment references are trimmed, uppercased, validated and unique when created.
- Consequence: Managers enter the external reference once on the shipment plan; Warehouse Operators receive it through the limited picker and do not re-key it for a linked dispatch. Existing approved `Movement_Headers.ReferenceNumber` values are not rewritten to correct historical typos. The three reviewed historical reference corrections belong in the new shipment field during a separately approved migration, preserving the original movement evidence and dry-run manifest.

### D-025 — Historical FBA linking is Founder-only, fixed-manifest and disabled by default

- Date: 2026-11-03
- Status: completed and closed in production on 2026-11-12; the temporary apply gate is removed
- Decision: The reviewed historical FBA shipment-linking migration uses one fixed, fingerprinted manifest. Founder alone may run its read-only preflight or apply command. Apply is limited to five shipments per existing locked/idempotent request and additionally requires an exact confirmation plus a separately configured enable property.
- Consequence: The migration created only the reviewed shipment headers/lines and empty `Movement_Headers.AmazonShipmentID` links. It preserved approved `ReferenceNumber`, movement status and movement lines, created no receipt or adjustment, and had zero stock delta. The final dry run reports zero remaining mutations, the enable property is removed, and the fixed migration must not be rerun with new request IDs.

### D-026 — Historical shipment IDs use a reserved namespace and formatting-only FC differences normalize

- Date: 2026-11-11
- Status: completed and verified in production on 2026-11-12
- Decision: Historical Manifest V2 uses `HSHIP-001` through `HSHIP-023`, not normal live `SHIP-###` identifiers. FC comparison removes case, whitespace and punctuation differences. `SHIP-001.AmazonReferenceID` may be filled only when blank and only with reviewed value `FBA15MRFBLH8` while approved `MOV-379` remains linked to `SHIP-001`; a different non-empty value is a blocking conflict.
- Consequence: the completed historical migration did not collide with or advance normal live shipment numbering, and current `SHIP-002` to `SHIP-004` remained untouched. Formatting variants such as `PNQ-3`/`PNQ3`, `HYD- 3`/`HYD3` and `DEL-5`/`DEL5` did not create false conflicts. This metadata-only migration had zero stock delta and did not reconcile Transit inventory; Transit-to-FC receipt and balance reconciliation remain open work.

### D-027 — Phase 2 includes a shared marketplace inventory-reconciliation bridge

- Date: 2026-11-13
- Status: accepted owner decision; implementation follows the current inventory baseline and canonical-ledger work
- Decision: Phase 2 will establish one channel-neutral inventory lifecycle for products fulfilled from the main warehouse through FirstCry, Flipkart, Myntra, JioMart, the website/Shopify and future marketplaces. The lifecycle records reservation, warehouse dispatch to channel transit, delivery completion, pre-dispatch cancellation release, returns to inspection/disposition and reviewed loss/damage or unexplained exceptions. Controlled report upload is the initial reconciliation method; official APIs may replace or supplement it only after each platform's access, status mapping, idempotency and failure behavior are documented.
- Consequence: marketplaces do not receive separate stock-calculation rules. The canonical movement ledger remains authoritative, external order/shipment data remains evidence, duplicate events cannot change stock twice, and unknown statuses or unmapped SKUs fail visibly. Phase 2 remains limited to operational inventory quantities and references. Broader marketplace operations stay in Phase 4, while revenue, settlements, fees, receipts/collections, taxation and accounting remain out of scope. Work begins only after the read-only Work Package 2 baseline and the Work Package 4 canonical ledger are established; FirstCry is the first planned channel implementation.

### D-028 — Avee inventory is legacy evidence and must not map to active Syoat products

- Date: 2026-11-13
- Status: accepted owner decision; historical/product-level evidence confirmed and upload exclusion reconfirmed on 2026-11-14
- Decision: Avee ASINs are no longer active products in the Syoat ERP. Any remaining Avee FBA stock is handled separately through the owner-directed removal-order process. Historical Amazon evidence retains the Avee identity, but FBA uploads must ignore Avee rows before product mapping and exclude them from Syoat reconciliation counts, FC snapshots, analytics and stock totals. Avee must never be mapped to a Syoat product; no Avee-to-Syoat mapping treatment is required.
- Consequence: the 40-unit Avee line in historical shipment `FBA15M1Z6GTC` cannot resolve or adjust the `PRD-P001` Syoat shampoo line recorded on `MOV-088`. The preserved Approved row remains immutable historical evidence and is excluded from Syoat receipt/shortage/excess proof. Avee cannot create a Syoat receipt, shortage, excess, report adjustment, product-master row, available-stock quantity, valuation or netting entry. Upload processing may report only a safe ignored-row/ASIN count for audit clarity.

### D-029 — FBA dispatch posts only at physical courier handover

- Date: 2026-11-13
- Status: accepted owner decision; current pickup schedule confirmed
- Decision: An Amazon shipment status, planned pickup date or booking does not move ERP stock. Warehouse stock moves to `FBA_TRANSIT` only when the packed shipment is physically handed to the courier and the Warehouse Operator records the linked FBA Dispatch with the available pickup/AWB evidence. The current plans remain `Working` until handover: `FBA15MV3JWHZ` is planned for 2026-11-19, while `FBA15MVVJWB2` and `FBA15MW115K6` are planned for 2026-11-28.
- Consequence: no dispatch movement is created in advance and a changed or missed pickup date has no stock effect. At actual handover, staff select the existing open shipment, verify the reference, destination and quantities, record the dispatch once, and follow the normal approval controls. Amazon `In transit` remains external workflow evidence and cannot independently trigger or backdate an ERP movement.

### D-030 — Only one current Amazon-only shipment is added to ERP

- Date: 2026-11-13
- Status: accepted owner decision; staff entry planned for 2026-11-14
- Decision: Staff will create an ERP shipment plan for Amazon reference `FBA15MW9M3TG` on 2026-11-14. Amazon-only Working references `FBA15MV7CDHJ`, `FBA15MRCH332` and `FBA15MP17F6M` are owner-directed exclusions and must not be created or linked in ERP unless the owner explicitly reactivates them.
- Consequence: the three excluded records remain preserved as external audit evidence but have no ERP stock effect. Creating the `FBA15MW9M3TG` shipment plan also has no stock effect. Its linked FBA Dispatch is recorded separately only at physical courier handover under D-029, with quantities and available pickup/AWB evidence verified by staff.

### D-031 — FBA freebies are optional manual warehouse consumption

- Date: 2026-11-13
- Status: accepted owner decision; permanent prevention correction prepared locally on 2026-12-02; bounded recovery remains pending
- Decision: Wooden Combs, Bath Loofahs and any future freebie are optional packing choices made physically by the warehouse team. Staff must enter the actual freebie product and quantity manually for each shipment when packing/handover occurs. The ERP must not infer, auto-add or calculate freebies from the sellable product, combo, shipment quantity, Amazon plan or a default ratio. Omitting a freebie means zero was packed.
- Consequence: a freebie is warehouse promotional/sample consumption, not an Amazon sellable shipment line. Active freebie products use exact `ItemType=Freebie`. New freebie quantities reduce `MAIN_WH` only after approval of a separately traceable `Samples` movement linked to the ERP shipment, Amazon reference and Approved FBA Dispatch; they are not included in the sellable `FBA Dispatch`, `FBA_TRANSIT`, an FBA Receipt or Amazon FC stock. Backend validation must reject Freebies at shipment-plan creation, Dispatch/Receipt creation and Draft approval; selector and lifecycle arithmetic must exclude preserved historical Freebie evidence. The local workflow enforces whole-number quantities, no duplicates, current warehouse availability and dispatch-first approval. The original 720-unit historical correction is complete; the separately recorded 2026-12-02 recent-record recovery remains non-posting and unauthorized until its own protected maker-checker design is accepted.

### D-032 — Daily movement events and irregular FBA snapshots use separate clocks

- Date: 2026-11-15
- Status: accepted owner decision; operating SOP updated, implementation gaps remain P0
- Decision: Warehouse-affecting movements for the website and every marketplace, including Flipkart, FirstCry, JioMart and Myntra, are recorded from day-to-day physical/order events. FBA Inventory Ledger uploads are independent dated snapshots supplied approximately weekly, commonly Monday or Tuesday but without a guaranteed upload day. A late or irregular FBA upload must retain both its Amazon report cutoff date and ERP upload time and must never overwrite, backdate or replace intervening warehouse, marketplace, FBA Dispatch or linked FBA Receipt movements.
- Consequence: the Approved movement ledger remains the continuous inventory authority for `MAIN_WH` and `FBA_TRANSIT`. Each marketplace event requires a channel, external order/shipment reference, exact SKU, quantity, event date/status and idempotency key so the same report row cannot move stock twice. An FBA snapshot is compared only with ERP `AMAZON_FBA` at the same cutoff; later events are outside that comparison. Pending snapshot variances carry their evidence date, remain review-only until separately resolved and are not accumulated across duplicate/superseding uploads. The UI and reports must expose snapshot `as of` date and age so the accepted 95-99% current-date FBA operating target cannot be mistaken for a same-date discrepancy.

### D-033 — Amazon acceptance clears Transit; dated snapshots own Amazon FBA

- Date: 2026-11-16
- Status: accepted owner decision
- Decision: An Approved linked FBA Receipt records product-level Amazon located/accepted evidence and removes that quantity from `FBA_TRANSIT`; it must not add the quantity to `AMAZON_FBA`. The receipt route is internally `FBA_TRANSIT -> FBA_ACCEPTED`, where `FBA_ACCEPTED` is an auditable virtual evidence endpoint and never a stock-holding location. It must not appear as an inventory location or accepted-stock balance in the staff interface. The dated Amazon Inventory Ledger snapshot remains the sole quantity authority for aggregate `AMAZON_FBA` in Phase 2.
- Consequence: receipt capture may occur before or after the next irregular weekly snapshot without double-counting Amazon stock. Partial acceptance leaves the remaining quantity in Transit. Shipment closure still requires linked Approved receipt quantities or separately classified exceptions to balance every sellable Syoat line. Reversals restore Transit through the existing immutable reversal controls. The current-date Amazon FBA dashboard may lag the live Seller Central position until the next controlled report upload, and must show the snapshot cutoff/age rather than implying real-time stock.

### D-034 — FBA shipment status is derived from approved evidence

- Date: 2026-11-17
- Status: accepted and owner-released on 2026-11-17
- Decision: FBA shipment lifecycle is not a manual workflow control. It is derived from Approved linked movements: no dispatch is `Working`; dispatch without receipt is `In Transit`; partial receipt is `Receiving`; and `Received` requires the complete shipment plan to be dispatched and every dispatched unit to have Approved FBA Receipt evidence. Approval, reversal, link and unlink operations must resynchronize the stored status and `ClosedAt` with an audit trail. A manual API request may only reconcile to the exact evidence-derived result and cannot skip stages or force closure.
- Consequence: a shipment label cannot move stock or conceal an open Transit balance. Existing stale manual labels may be displayed with their derived status but are not silently rewritten during reads. Shortage, loss, removal, excess and other classifications do not satisfy shipment closure; full Approved receipt evidence is required unless a future separately approved shipment-exception design changes that rule. P0-2 evidence resolution closes a report-variance row only and does not close a shipment. The dated Inventory Ledger remains independently authoritative for aggregate Amazon FBA under D-033.

### D-035 — FBA variance resolution closes evidence, not inventory

- Date: 2026-11-17
- Status: accepted and owner-released on 2026-11-17
- Decision: Imported Amazon variance evidence is first classified by an authorized Amazon manager and remains `Pending`. A different authorized Amazon manager may then record an evidence reference and checker note to close the row as `Resolved`, or supersede it with identified later evidence as `Superseded`. The classifier cannot resolve their own row, an `Unexplained` classification cannot close, and a stale review timestamp fails closed.
- Consequence: Resolution never changes stock, creates an adjustment movement or alters Approved history. Any genuine Transit clearance, loss, damage, removal or other inventory correction remains a separate evidence-backed movement under its own maker-checker, idempotency, recovery and audit controls. The dedicated resolution action provides the missing evidence lifecycle without turning Amazon snapshots into a second stock ledger.

### D-036 — Amazon FC identity is external in Phase 2 and owner-mapped before Phase 3 stock use

- Date: 2026-11-18
- Status: accepted and owner-released on 2026-11-19
- Decision: `FBA_Shipments.DestinationFC`, movement `AmazonDestinationFC` and snapshot `FC` retain Amazon's external fulfilment-centre code. Phase 2 must accept a normalized future Amazon FC code without requiring it to exist in the ERP `Locations` table or requiring a deployment. The Locations–FC screen continues to read the dated Inventory Ledger snapshot by its external `FC` value. A new code may be surfaced for owner review, but it is not automatically a stock-holding ERP location and adding or observing the code has no stock effect.
- Consequence: the Phase 2 audit validates that a shipment FC is present and syntactically usable, not that it matches an internal `LocationID`. Aggregate `AMAZON_FBA` remains the snapshot-controlled quantity authority under D-033. Before Phase 3 uses individual FC stock locations, the owner must verify each external code and activate an explicit external-code-to-internal-location mapping; mapping creation itself cannot move stock. Historical FC formatting differences normalize under D-026, while the source code remains preserved as evidence.

### D-037 — A corrected same-date FBA file supersedes only its active unresolved evidence

- Date: 2026-11-19
- Status: accepted and owner-released on 2026-11-21
- Decision: the full report checksum and report cutoff date identify an FBA Inventory Ledger import. An exact retry of the active file is rejected. A different file for the same cutoff can replace the active snapshot only after the authenticated uploader explicitly confirms the currently active import key. The new import creates the corrected Pending evidence and becomes the sole active batch returned to FC views. Pending rows from the immediately previous active batch become non-posting `Superseded` evidence; resolved, rejected and already superseded rows remain immutable.
- Consequence: raw snapshot rows, private source files, checksums, cutoff/upload timestamps, count history and audit events are preserved. Supersession creates no movement and changes neither Warehouse, Transit nor Amazon FBA quantities. The date-specific active-import property is written last as the commit marker; an interrupted multi-row write remains visible through write recovery rather than being silently retried. This special import replacement does not weaken D-035's different-person rule for manual evidence classification/resolution and does not reverse, net or rewrite the 29 legacy Amazon adjustment movements.

### D-038 — Full repository protection mode begins at the owner-confirmed 95% project checkpoint

- Date: 2026-11-23
- Status: accepted owner decision; deferred milestone recorded, not yet executed
- Decision: the owner will continue the current protected-branch development workflow while the ERP is being completed. When the owner explicitly confirms that the overall project has reached 95% completion, work will pause for a dedicated protection-mode migration: move the complete source, backend, tests and internal documentation into an access-restricted private repository, and retain only the minimum browser-delivery assets in a separately controlled public deployment repository if GitHub Pages remains the production host. The percentage is an owner release checkpoint, not an automatically calculated code metric.
- Consequence: the present `aashyacosmetics/syoat-inventory` repository remains public and continues serving the live GitHub Pages application until that migration is reviewed and executed, so its committed history and internal documents remain publicly readable during the interim. This accepted deferment does not permit secrets, PINs, session tokens, private Drive links or production credentials in source control. Active `main` protection, required verification, Secret Protection and push protection remain mandatory; access, deploy-key, GitHub App and security-alert reviews continue. A detected credential leak, unauthorized collaborator or exploitable access-control defect overrides the 95% deferment and requires immediate containment. Protection mode must include backup, access review, private-source/public-deployment separation, Pages continuity testing, remote updates, rollback planning and post-migration verification before normal feature work resumes.

### D-039 — Pre-write validation rejection is not write recovery

- Date: 2026-12-08
- Status: accepted owner direction; local candidate prepared, not yet released
- Decision: a recognized business validation failure with zero durable write checkpoints is terminal `REJECTED_VALIDATION`, not `FAILED_REVIEW_REQUIRED`. It returns the exact safe correction and creates no recovery work. A failure after any allocation/write checkpoint remains `FAILED_REVIEW_REQUIRED` regardless of message wording. Parsed API errors are authoritative and are never automatically retried by the browser; only transport failures receive bounded retry.
- Consequence: invalid FBA shipment quantities, state conflicts and similar pre-write rules no longer turn into misleading recovery warnings on an automatic second attempt. Record Movement keeps its form and attachments and blocks an unchanged rejected payload until the operator changes the movement details. Recovery audits remain reserved for commands that may have partially written, preserving D-012.

## Open decisions

### Access and production-baseline decisions captured 2026-10-23

- Keerthana and Sai Ram access decisions were resolved as **No** under D-021. The owner confirmed the task closed on 2026-10-30 with matching `Inactive` App Login rows and blank PIN/hash/salt fields; no further access action is open.
- Decide whether Sravanthi should remain archived. The local candidate now hides the archived identity from the picker; if the archive is permanent, the stale active `App_Logins` row should still be deactivated deliberately, while restoration requires explicit owner approval.
- Decide whether to change the live workbook timezone from `America/Los_Angeles` to an India timezone after assessing formulas, triggers, stored timestamps, and reports.
- Decide whether the Record Movement form should continue opening on Setup -> Opening Balance -> Warehouse or default to the most common safe staff workflow.
- Confirm the retention purpose of the two older workbooks and the untitled Google Doc in `01_Backend`.
- Decide whether and how to remove the trailing space from `03_FBA_Documents/03_Returns_Removals `; this requires a coordinated code/configuration change, not a Drive-only rename.

These must be resolved before the relevant production rollout:

- PIN format and length: preserve four digits or migrate to a longer numeric PIN.
- Whether the interim failed-attempt, lock, session and re-confirmation settings in D-008 should become the final production policy.
- Final capability refinements for non-founder roles based on operational review.
- Who besides the owner, if anyone, may disable staff or reset a PIN.
- Production hosting remains an open long-term platform decision. Current Phase 2 staging use is resolved by D-022: staging is excluded unless the owner explicitly reopens it.
- Document retention and access rules by module.
- Objective thresholds that trigger migration from Sheets/Apps Script.
