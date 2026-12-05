# FBA Freebie Integrity Recovery

Status: read-only production evidence captured on 2026-12-02; prevention patch prepared locally; no recovery write is authorized.

## Binding rule

Under D-031, an `ItemType=Freebie` product is promotional/sample consumption. It may be entered only as the actual quantity physically packed and stored in a separately traceable `Samples` movement. It is never an Amazon shipment-plan line, sellable FBA Dispatch line, FBA Transit quantity, FBA Receipt line or Amazon FC quantity.

The local prevention patch enforces this rule in the backend and frontend. It also excludes preserved historical Freebie plan/movement evidence from shipment dispatch, receipt and closure arithmetic. Existing rows remain immutable audit evidence; the patch does not edit, reverse, reject or approve any production record.

## Read-only affected-record inventory

The following production rows were identified from `FBA_Shipments`, `FBA_Shipment_Lines`, `Movement_Headers` and `Movement_Lines` on 2026-12-02.

### Historical rows already corrected — preserve, do not act

Approved historical FBA Dispatches `MOV-108`, `MOV-125`, `MOV-144`, `MOV-161`, `MOV-218`, `MOV-225`, `MOV-231`, `MOV-239` and `MOV-258` contain 400 Wooden Combs and 320 Bath Loofahs. Their stock effect was already cleared from Transit to Samples by Approved maker-checker movements `MOV-478` through `MOV-486`. Do not reverse, recreate or clear them again.

### Recent shipment plans and Approved dispatch evidence requiring controlled recovery

| Shipment | Approved dispatch | Freebie evidence incorrectly in the FBA chain |
| --- | --- | --- |
| `SHIP-009` / `FBA15MY96XCS` | `MOV-545` | Wooden Comb 40; Bath Loofah 40 |
| `SHIP-010` / `FBA15MYBX74M` | `MOV-546` | Wooden Comb 40; Bath Loofah 40 |
| `SHIP-012` / `FBA15MYQXDN6` | `MOV-598` | Wooden Comb 40 |

The three plans retain five Freebie plan lines totalling Wooden Comb 120 and Bath Loofah 80. The prevention patch preserves those source rows for audit but excludes them from future dispatch, receipt and shipment-closure calculations.

### Approved receipt evidence requiring controlled recovery

| Movement | Shipment | Freebie quantity | Other sellable lines |
| --- | --- | --- | --- |
| `MOV-590` | `SHIP-009` | Bath Loofah 40 | Yes — mixed receipt; cannot be reversed without restoring its sellable lines too |
| `MOV-620` | `HSHIP-010` | Wooden Comb 36 | No |
| `MOV-624` | `HSHIP-011` | Wooden Comb 36 | No |
| `MOV-625` | `HSHIP-018` | Wooden Comb 36; Bath Loofah 40 | No |

These Approved receipts consumed Wooden Comb 108 and Bath Loofah 80 from Transit. Together with the three recent erroneous dispatches, this explains the inspected Freebie Transit remainder exactly: Wooden Comb `120 - 108 = 12`; Bath Loofah `80 - 80 = 0`.

### Drafts that must remain unapproved

- Mixed FBA Receipts `MOV-589` and `MOV-592` contain sellable lines plus Freebies.
- Freebie-only FBA Receipts `MOV-619`, `MOV-621`, `MOV-622` and `MOV-623` contain no valid sellable receipt quantity.

After the prevention patch is released, approval of any of these Drafts will fail closed. They are not approved-stock evidence and must not be retried or edited into a different meaning.

## Recovery design — not yet authorized

The safe recovery must be a separately reviewed, idempotent maker-checker batch. It must not delete or edit Approved history.

1. Back up the workbook, pause FBA approvals and repeat the read-only manifest preflight.
2. Reject the six affected Drafts. Recreate only the sellable portions of `MOV-589` and `MOV-592` if current Amazon evidence and dispatched-not-received balances still support them; create no replacement for the four Freebie-only Drafts.
3. Reverse Approved receipt `MOV-590`, then create a sellable-only replacement for its verified sellable quantities. Reverse Freebie-only Approved receipts `MOV-620`, `MOV-624` and `MOV-625` with no receipt replacement.
4. Once the receipt reversals have restored the Freebie Transit quantities, prepare three compensating `FBA_TRANSIT -> SAMPLES` Drafts linked to `MOV-545`, `MOV-546` and `MOV-598`, totalling Wooden Comb 120 and Bath Loofah 80.
5. A different authorized manager reviews each replacement/correction Draft before approval. Recalculate Warehouse, Transit and Amazon FBA after every bounded batch.
6. The expected final Freebie effect is Transit minus Wooden Comb 12 and Bath Loofah 0 from the current inspected position, with Warehouse and Amazon FBA unchanged. Sellable quantities must return to their pre-recovery values after the `MOV-590` replacement.
7. Run write-recovery, operational-error and Phase 2 system-health audits. Stop on any changed manifest, negative-stock warning, stale balance, mismatch or partial-write checkpoint.

No manual reversal or approval should begin from this document alone. The correction helper/preflight, exact payload fingerprint, stock deltas and rollback sequence require protected review before owner execution.

## Release verification for the prevention patch

- Creating an FBA shipment plan with a Freebie fails without writes.
- Creating or approving an FBA Dispatch/FBA Receipt containing a Freebie fails without writes.
- The shipment selectors expose only non-Freebie plan/outstanding lines.
- Historical Freebie plan rows remain visible as excluded audit evidence.
- Shipment status/closure uses sellable lines only.
- Existing separate linked `Samples` workflow for genuine newly packed Freebies remains available.
- Final write-recovery and system-health audits are clean.
