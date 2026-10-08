# Pharmacy agent council — implementation checklist

## Council proposals

| Reviewer | Independent proposal | Decision |
| --- | --- | --- |
| Transactions | Reject purchase selling rates above MRP; handle older invalid defaults. | Task 1 |
| Transactions | Catch a supplier invoice entered twice with different dates. | Task 1; use supplier + invoice + Indian financial year, with explicit confirmation for genuine number reuse. |
| Backend | Prevent sales from consuming stock before acquisition. | Task 2; check dated stock balances, including intervening movements. |
| Backend | Repeated purchases change the batch's latest unit cost; the resulting stock figure is not historical acquisition value. | Task 6; state the valuation policy accurately, without claiming profit or audited valuation. |
| Management | Daily report misses expense-only and payment-only days. | Task 3 |
| Management | Startup migration needs an automatic safety backup. | Task 5 |
| Design | Sales suggestions should show eligible stock rather than expired quantities. | Task 4 |
| Design | Returns should start from a bill in a searchable register. | Task 4 |
| Root review | Stock adjustments need persistent retry protection; alerts silently stop at 100. | Tasks 2 and 3 |

## Working loop

One task is implemented at a time. For each: implement → run acceptance checks → fix failures → record evidence → mark complete → take the next task. All mutation tests use temporary databases. Live records are preserved. The loop ends when the six tasks and integrated verification pass; unresolved findings are recorded explicitly.

## Tasks

- [x] **1. Purchase entry validation.** Reject a selling rate above a nonzero MRP before any write; existing invalid defaults must not silently become billable prices. Catch duplicate supplier invoices within the same financial year even when the entered dates differ; show the existing bill and allow deliberate confirmation only for genuine number reuse. Acceptance: rejection leaves stock/bills/payments unchanged; valid entry works; duplicate rejection and explicit reuse are exercised.
- [x] **2. Dated stock and adjustment recovery.** Prevent backdated removals that create negative historical daily stock. Persist adjustment request keys and expose explicit recovery after a lost response/reload. Acceptance: acquisition-date and intervening-sale cases reject atomically; valid backdated operation passes; an interrupted adjustment is applied exactly once.
- [x] **3. Complete daily reports and reachable alerts.** Include expense/payment-only days and daily money movement values that reconcile to range totals. Add independent paging/counts for low-stock and expiry alerts. Acceptance: daily sums match summaries; historical assumed payments stay excluded from cash flow; alerts after the first 100 are reachable without duplication or omissions.
- [x] **4. Faster sales search and return lookup.** Show availability appropriate to the bill date, prioritize eligible products in sales, retain full purchase catalog search, and explain unavailable products. Add all-date register search by bill/reference/party and direct Return actions. Acceptance: expired-only products are not suggested as saleable; keyboard selection works; customer and supplier returns can start from a searched bill without knowing its date/internal ID.
- [x] **5. Automatic upgrade backup.** Before changing an existing database for a schema/data upgrade, create and verify a SQLite snapshot. Fresh installs create no snapshot; unchanged starts do not create redundant snapshots. Acceptance: an induced migration failure leaves a readable pre-upgrade snapshot with original records; repeated starts are safe; retention is documented.
- [x] **6. Honest valuation and final delivery.** Label the inventory estimate as units × latest batch purchase cost in the UI, export, and help. Refresh README and the offline ZIP. Acceptance: the two-cost purchase example is explained accurately, the extracted package starts, and integrated backend/browser checks pass.

## Verification record

1. Task 1: six focused purchase tests and `scripts/council_purchase_check.py` passed in root verification. Agent also ran the 26-test suite and existing full browser smoke. Checks include supplier renames, financial-year boundaries, explicit reuse, invalid legacy rates, and a lost confirmed-save response followed by reload/retry. No live data was used.

2. Task 2: five focused dated-stock tests and `scripts/council_adjustment_check.py` passed in root verification. The full backend suite is 31 tests. The check covers a committed adjustment with a lost response, reload/retry, blocked replacement while pending, correction after a definitive error, and normal positive/negative changes. Historical checks use end-of-day balances; unmatched legacy quantity is treated as undated opening stock.

Task 2 final gate: root reran the expanded browser check including Cancel/switch after its search-wait timing fix; passed before Task 3 was released.

3. Task 3: root passed the three focused reporting/API tests and `scripts/council_reporting_check.py`. Daily amounts reconcile; browser checks reach all 117 low-stock and 113 expiry alerts, reject stale responses, clamp shrinking lists, and verify desktop/mobile layout. A direct Reports startup bug found during this check was fixed and verified through reload. Agent full backend suite: 34 tests.

4. Task 4: root passed the three focused search/register API tests and `scripts/council_search_check.py`. Checks cover expired/dated stock, eligible matches beyond the first 30, keyboard choice and Escape, 110-record daily/search pagination, and both bill-to-return actions. Design verified mobile actions after fixing their offscreen layout; root visually reviewed the result. Agent full backend suite: 37 tests.

5. Task 5: root passed all five upgrade-backup tests. An induced migration failure rolls back the original and retains a readable pre-upgrade snapshot; failed backup creation leaves the original unchanged. Fresh/current starts avoid redundant snapshots, newer/corrupt/empty files are refused, and old snapshots are retained. Agent full backend suite: 42 tests.

6. Task 6: root verified the two-cost example (₹400 latest-cost shelf estimate versus ₹300 purchases), updated UI/CSV/help, and passed the final 42-test suite including extracted-package startup. All five real-browser checks passed: full workflow plus purchase, adjustment, report/alert, and search/register acceptance. Desktop/mobile screens passed with no external requests in the full workflow. The workspace database upgraded with a verified retained snapshot; all 7,953 products, 77 parties and zero transaction/stock counts were preserved. The offline package was rebuilt with the completed checklist and verified against source files.

## Completion

All six council tasks are complete. The offline package includes the imported catalog and suppliers, not live records. The remaining product scope limits are documented in README.md; completion of this checklist does not claim full Marg ERP feature parity.
