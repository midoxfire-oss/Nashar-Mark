# Security Specification — Nashar Restaurant & POS Management

## 1. Data Invariants
1. A shop profile `/shops/{shopId}` belongs exclusively to the verified user whose `request.auth.uid == shopId` and `ownerId == request.auth.uid`.
2. Every subcollection document (`items`, `sales`, `purchases`, `treasury`) cannot exist without its parent `/shops/{shopId}` document belonging to the same verified `request.auth.uid`.
3. Sales and purchase invoices must contain between 1 and 30 line items (`items.size() >= 1 && items.size() <= 30`), non-negative totals, and valid server timestamps (`createdAt == request.time`).
4. Once an invoice reaches terminal status `'ملغاة'`, it is permanently locked against further updates.
5. Treasury transactions are append-only ledger records (`allow update, delete: if false`), and entries referencing a `'sale'` or `'purchase'` must atomically verify existence of that referenced invoice via `existsAfter()`.
6. All string fields enforce explicit `.size()` bounds and IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated Write**: Creating `/shops/userA/items/item1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: Writing with `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Read/Write**: User B (`uid = userB`) attempting to read or write `/shops/userA/sales/s1` -> `PERMISSION_DENIED`.
4. **OwnerId Spoofing on Create**: User A creating `/shops/userA/items/item1` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: Creating an item with an unexpected field `isAdminApproved: true` -> `PERMISSION_DENIED`.
6. **ID Poisoning Attack**: Writing to `/shops/userA/items/bad$id..with..chars` or >128 chars -> `PERMISSION_DENIED`.
7. **Unbounded Array / Resource Exhaustion**: Creating a sale invoice with 31 line items (`items.size() == 31`) or 0 items -> `PERMISSION_DENIED`.
8. **Negative Financial Manipulation**: Creating a treasury entry with `amount: -500` or a fish item with `sellPrice: -10` -> `PERMISSION_DENIED`.
9. **Timestamp Forgery**: Creating an item with a backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Terminal State Bypass**: Updating a cancelled invoice (`existing.status == 'ملغاة'`) back to `'مكتملة'` -> `PERMISSION_DENIED`.
11. **Treasury Ledger Tampering**: Attempting `update` or `delete` on `/shops/userA/treasury/tx1` -> `PERMISSION_DENIED`.
12. **Orphaned Treasury Reference**: Creating a treasury transaction with `referenceType: "sale"` and a non-existent `referenceId` -> `PERMISSION_DENIED`.
13. **Invalid Business Type Injection**: Updating `/shops/userA` with `businessType: "invalid_type"` -> `PERMISSION_DENIED`.
14. **Oversized Category String**: Creating an item with `category` longer than 40 characters -> `PERMISSION_DENIED`.
15. **Invalid Print Paper Size**: Updating `/shops/userA` with `printPaperSize: "letter"` -> `PERMISSION_DENIED`.
16. **Out-of-Range Discount Limit**: Updating `/shops/userA` with `maxDiscountWithoutPin: 150` or staff `permissions.maxDiscountPercent: -5` -> `PERMISSION_DENIED`.
17. **Oversized Item Barcode**: Creating an item with `barcode` longer than 64 characters -> `PERMISSION_DENIED`.
18. **Unknown Staff Permission Key**: Creating a staff user with an unlisted permission key `isSuperRoot: true` -> `PERMISSION_DENIED`.
19. **Invalid Audit Action Enum**: Creating an audit log with `action: "arbitraryAction"` -> `PERMISSION_DENIED`.

## 3. Verification Runner
See `firestore.rules.test.ts` for payload test definitions matching the 19 invariants above.
