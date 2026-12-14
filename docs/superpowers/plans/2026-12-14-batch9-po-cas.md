# Batch 9 — PO claim ordering + CAS (sweep 7, A1/A2)

## A1 — Cancel-PO claims before reading and CASes the save
- **C:** a receipt lands between the cancel's `resolveLivePO` and its claim, or between the
  claim and the save.
- **P:** the claim is taken first, the live row is read after it, and the save carries
  `expectedUpdatedAt`; a conflict aborts with a warning and rolls back any stock it cut.
- **Preserved:** CANCELLED short-circuit, reason payload, claim release in `finally`,
  `canEdit` gating, missing-row handling.

## A2 — Quick receive CASes the PO save
- **C:** a metadata-only edit bypasses the receive claim (Batch 8 B17) and moves the row
  version while the receive is applying stock.
- **P:** the receive save uses the post-claim `updated_at`; a conflict rolls back the applied
  stock and shows "PO changed while receiving" instead of overwriting the edit.
- **Preserved:** claim lifecycle, receive-key replay, partial footer, rollback site, success
  toasts.

## Tests
- Receive save carries `{ expectedUpdatedAt }`.
- Receive conflict → warning + stock rollback path.
- Cancel claims before `PurchaseOrderAPI.get` and saves with `{ expectedUpdatedAt }`.

## Gate
`npm run lint` · `TZ=Asia/Bangkok npm test` · `npm run build`.
