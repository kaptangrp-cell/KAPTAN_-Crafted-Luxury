# Inventory operations and upgrade

## Daily use

Open `/warehouse` or Admin → Inventory. Both use the same inventory screen.

- **Add stock:** select product/variant, quantity and location. Add more rows or import the CSV template for review. An invoice is not required. Leave “Generate barcodes now” unchecked to manage goods without printing labels. Save only goods physically received; do not re-enter existing stock.
- **Existing unallocated stock:** open All products & stock allocation. Assign the existing total to its actual variants once. The total must equal the current product stock. Existing outstanding orders must finish before conversion. Products without variants can use the standard one-size option. No products are duplicated and no colour quantities are guessed.
- **Move or update:** search by product, SKU or unit number; select units and choose status or destination. Table controls and Kanban use the same confirmation and permission checks. Record a reason for status changes. Order-linked units remain protected from unrelated manual changes.
- **Labels:** generate barcodes later for selected units without changing their identities. Download one unit's PDF or select multiple; with no selection the PDF contains all filtered labelled units. One landscape 6 × 4-inch page per unit. Print on 4 × 6-inch stock at actual size, one page per sheet. Never use multiple-pages-per-sheet. Reprinting does not add stock or advance numbering.
- **Returns:** mark physically returned goods Returned, then inspect before returning them to In Stock. A payment refund alone does not return goods to stock.
- **Orders:** Pack & dispatch online orders retains the existing fulfilment workflow. Payment reservations and releases continue using the established order functions. Cancelling an order releases only unshipped reserved/packed units, once.
- **Locations and staff:** admins manage active locations here and use the existing Staff page for access. Staff permissions are enforced by the database as well as the screen.

## Data preservation and migration

The upgrade is additive. `inventory_units`, existing product/variant IDs, barcode numbers, order integration, finance stock triggers and movement history remain authoritative. Lost units use the existing damaged accounting state with a separate loss marker. Restoring damaged/lost goods passes through inspection so the existing cost restoration trigger runs.

Migrations, in order:
1. `20261204100000_simple_inventory.sql` — private database backup, metadata, locations, secured transactional operations, cancellation release and metadata history.
2. `20261205110000_inventory_locked_permissions.sql` — recheck status permission after row locks to prevent concurrent changes bypassing the receiving-only restriction.

Both were applied to the live KAPTAN project through the SQL Editor. Do not rerun the first migration: it intentionally creates a one-time backup. Record applied migrations in the normal deployment ledger before a future automated migration runner is introduced.

Private pre-upgrade JSON backup: `/tmp/kaptan-inventory-backup-20261204` (permissions restricted). The database also retains `inventory_upgrade_backup`, inaccessible to ordinary signed-in users. Backups must not be committed or served publicly.

Read-only comparison on 5 December 2026 confirmed all original fields unchanged: 16 products, 43 variants, 67 inventory units, 129 movement events. No records missing; balances unchanged. The separate JSON backup also contains purchases, orders, staff, checkout drafts and barcode series.

For rollback, redeploy the previous frontend while retaining additive tables, columns and history. Do not restore an old snapshot over newer orders or stock movements. Investigate and reconcile individual records under a maintenance window if a data repair is needed. The previous database functions and fulfilment components remain compatible.

## Verification

- TypeScript check, targeted ESLint, production build.
- Automated PostgreSQL tests: stock allocation conservation, CSV quantities, addition retry/idempotency, invalid-location rollback, permissions, transfers, sold/returned/restock, lost/restock, mixed-batch rollback, reservation protection and cancellation release once.
- Existing checkout, payment-first, festival, warehouse, unit operation and finance costing regressions: 13 tests passed.
- PDF tests verify one page per label, exact 432 × 288-point dimensions, individual and bulk generation. A six-label live-product download was verified as six pages of these dimensions.
- Signed-in preview verified dashboard balances, all-product count, barcode search and add-stock form; downloading the six filtered fire-bowl labels succeeded without stock mutation.
- Physical printer, camera hardware and touch drag gestures require device checks; dropdown controls provide the same operations without dragging or scanning.
