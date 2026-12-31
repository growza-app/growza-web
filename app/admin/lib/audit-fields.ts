import { formatDateTime, formatMoneyMinor } from './format';

/**
 * How to render one diff field, by entity type + field name (GRW-99).
 *
 * Deliberately NOT pattern-matched off the key name — `_minor` as a naming
 * convention is a hint, not a contract, and money is exactly the field a
 * wrong guess misleads on (20000 read as ₹20,000 instead of ₹200). This map
 * is the honest alternative available today: the real entity schemas
 * (zod, elsewhere in the codebase) aren't reachable from this frontend
 * package, so each row here is copied straight from what the four migrated
 * audit writers actually put in a diff (src/modules/booking/{confirm,
 * checkout,cancel,repository}.ts) — grown the same way the AuditAction
 * vocabulary itself grows, one real writer at a time, never speculatively.
 * A field that isn't listed here still renders — plainly, never guessed at.
 */
type FieldKind = 'money' | 'date' | 'status' | 'text';

const ENTITY_FIELD_KINDS: Record<string, Record<string, FieldKind>> = {
  appointment: {
    status: 'status',
    startAt: 'date',
    paidAmountMinor: 'money',
    paymentMode: 'text',
    serviceId: 'text',
    createdVia: 'text',
    bookingGroupId: 'text',
    schedulableId: 'text',
  },
  // GRW-82's discount_set/discount_remove diffs — copied straight from what
  // admin-routes.ts actually writes, same discipline as the appointment map.
  // Deliberately not adding a `status` entry here too: subscription.status
  // values ('ACTIVE'/'CANCELLED'/...) aren't in STATUS_COLORS below, and
  // subscription.status_update's diffs are a different writer's concern —
  // "grown one real writer at a time," not spoken for by this story.
  subscription: {
    discountAmountMinor: 'money',
    finalPriceMinor: 'money',
    // QA pass 7 — discount_set/discount_remove diffs widened to every field
    // the route can change, not just the two money columns; discountType
    // stays undeclared (renders as plain text, same as reaching the
    // fallback below) since 'fixed'/'percent'/'final' aren't a status
    // vocabulary.
    discountReason: 'text',
    discountEndsAt: 'date',
    // Jira GRW-241 · GRW-242 — AutoPay amounts are minor units, never a bare number.
    mandateAmountMinor: 'money',
    fromAmountMinor: 'money',
    toAmountMinor: 'money',
    invoiceTotalMinor: 'money',
    paidMinor: 'money',
    shortfallMinor: 'money',
  },
};

const STATUS_COLORS: Record<string, [fg: string, bg: string]> = {
  confirmed: ['oklch(0.5 0.13 150)', 'oklch(0.95 0.035 150)'],
  completed: ['oklch(0.5 0.13 150)', 'oklch(0.95 0.035 150)'],
  cancelled: ['oklch(0.55 0.17 25)', 'oklch(0.95 0.04 25)'],
  no_show: ['oklch(0.55 0.17 25)', 'oklch(0.95 0.04 25)'],
  active: ['oklch(0.5 0.13 150)', 'oklch(0.95 0.035 150)'],
  deactivated: ['oklch(0.5 0.02 155)', 'oklch(0.95 0.006 150)'],
};

export interface RenderedField {
  key: string;
  kind: FieldKind | 'boolean' | 'list' | 'unknown';
  text: string;
  chip?: [fg: string, bg: string];
}

/** One value in a diff, rendered by its declared kind — or, for a field this frontend has never seen, by its actual runtime type, never by guessing at its name. */
export function renderDiffField(entityType: string | null, key: string, value: unknown, timeZone?: string): RenderedField {
  const declared = entityType ? ENTITY_FIELD_KINDS[entityType]?.[key] : undefined;

  if (value === null || value === undefined) return { key, kind: 'unknown', text: '—' };

  if (declared === 'money' && typeof value === 'number') return { key, kind: 'money', text: formatMoneyMinor(value) };
  if (declared === 'date' && typeof value === 'string') return { key, kind: 'date', text: formatDateTime(value, timeZone) };
  if (declared === 'status' && typeof value === 'string') {
    return { key, kind: 'status', text: value.replace(/_/g, ' '), chip: STATUS_COLORS[value] ?? ['oklch(0.45 0.02 155)', 'oklch(0.95 0.006 150)'] };
  }
  if (declared === 'text' && typeof value === 'string') return { key, kind: 'text', text: value };

  // Not in the map (or the runtime value didn't match what was declared) —
  // fall back to the value's own type. A boolean is unambiguous to render
  // regardless of field name; a number with no declared kind stays a plain
  // number rather than being guessed at as money; a string is always safe
  // to show as plain text.
  if (typeof value === 'boolean') return { key, kind: 'boolean', text: value ? 'On' : 'Off' };
  if (typeof value === 'string' || typeof value === 'number') return { key, kind: 'text', text: String(value) };
  if (Array.isArray(value)) return { key, kind: 'list', text: value.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ') };
  return { key, kind: 'unknown', text: JSON.stringify(value) };
}

/** `paidAmountMinor` → `Paid amount`. Cosmetic only — never used to decide a field's kind. */
export function fieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\bminor\b/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

const ACTION_LABELS: Record<string, string> = {
  'appointment.create': 'Booking created',
  'appointment.status_change': 'Booking status changed',
  'appointment.checkout': 'Booking checked out',
  'appointment.walk_in': 'Walk-in recorded',
  'appointment.rescheduled': 'Booking rescheduled',
  'appointment.reclaimed': 'Booking reclaimed',
  'appointment.corrected': 'Booking corrected',
  'appointment.stylist_assigned': 'Provider assigned',
  'customer.updated': 'Customer updated',
  'customer.erasure_requested': 'Customer erasure requested',
  'customer.erasure_cancelled': 'Customer erasure cancelled',
  'customer.erased': 'Customer erased',
  'business.create': 'Business enrolled',
  'business.activate': 'Business activated',
  'business.suspend': 'Business suspended',
  'business.test_set': 'Test business mark changed',
  'business.list_exported': 'Business list exported',
  'business.note_added': 'Support note added',
  'business.note_removed': 'Support note removed',
  'business.reactivate': 'Business reactivated',
  'business.branch_add': 'Branch added',
  'business.branch_close': 'Branch closed',
  'business.branch_reopen': 'Branch reopened',
  'business.branch_make_main': 'Main branch changed',
  'business.branch_places_set': 'Branch stylist places changed',
  'plan.create': 'Plan created',
  'plan.update': 'Plan updated',
  'plan.delete': 'Plan deleted',
  'plan.version_create': 'Plan version created',
  'plan.entitlements_update': 'Plan entitlements updated',
  'subscription.create': 'Subscription created',
  'subscription.status_update': 'Subscription status updated',
  'subscription.entitlement_set': 'Subscription entitlement set',
  'subscription.entitlement_remove': 'Subscription entitlement removed',
  'subscription.discount_set': 'Discount applied',
  'subscription.discount_remove': 'Discount removed',
  'subscription.branch_price_set': 'Branch price updated',
  'subscription.cancel_at_period_end': 'Cancellation scheduled',
  'subscription.reenrol': 'Subscription re-enrolled',
  'subscription.dunning_escalate': 'Dunning escalated',
  'subscription.mandate_requested': 'AutoPay mandate requested',
  'subscription.mandate_state_change': 'AutoPay mandate updated',
  'subscription.mandate_reapproval_requested': 'AutoPay re-approval requested',
  'subscription.mandate_reapproval_reminded': 'AutoPay reminder sent',
  'subscription.mandate_reapproved': 'AutoPay re-approved',
  'subscription.mandate_reapproval_expired': 'AutoPay re-approval expired',
  'subscription.mandate_reapproval_withdrawn': 'AutoPay re-approval withdrawn',
  'subscription.mandate_shortfall': 'AutoPay shortfall recorded',
  'subscription.mandate_cancelled': 'AutoPay mandate cancelled',
  'tax_rule.create': 'Tax rule created',
  'tax_rule.update': 'Tax rule updated',
  'platform_role.create': 'Platform role created',
  'platform_role.update': 'Platform role updated',
  'platform_role.delete': 'Platform role deleted',
  'platform_user.create': 'Administrator added',
  'platform_user.role_update': 'Administrator role changed',
  'platform_user.status_update': 'Administrator status changed',
  'platform_user.password_reset': 'Administrator password reset',
  'payment.record_offline': 'Offline payment recorded',
  'payment.attribution_conflict': 'Payment attribution conflict',
  'payment.refund_recorded': 'Refund recorded',
  'payment.bill_edited': 'Paid bill edited',
  // Jira GRW-780 — money paid out to a supplier, and a payment undone.
  'payment.supplier_paid': 'Supplier paid',
  'payment.supplier_payment_undone': 'Supplier payment undone',
  // Jira GRW-781 — goods sent back to a supplier, and a send-back undone.
  'payment.supplier_goods_sent_back': 'Goods sent back to supplier',
  'payment.supplier_send_back_undone': 'Send-back undone',
  // Jira GRW-782 — a product's expiry switch, and its stock split into dated batches.
  'catalog.expiry_switched': 'Expiry date switched on or off',
  'catalog.batches_split': 'Stock split into dated batches',
  // Jira GRW-785 — the owner or a manager sold expired stock anyway at the till.
  'stock.expired_sold': 'Expired stock sold anyway',
  // Jira GRW-798 — a bill taken offline: looked at, or removed when nobody could save it.
  'offline.flag_checked': 'Offline bill checked',
  'offline.bill_removed': 'Offline bill removed',
  'till.changed': 'Till named, or marked as lost or found',
  'till.pin_set': 'Till PIN set or changed',
  // Jira GRW-788 — a batch held off the till and released, and the bills that took one downloaded.
  'stock.batch_held': 'Batch put on hold',
  'stock.batch_released': 'Batch released from hold',
  'stock.batch_trace_exported': 'Batch customers downloaded',
  'stock.batch_trace_viewed': 'Batch customers viewed',
  'feature_flag.update': 'Feature flag updated',
  'feature_flag.override_set': 'Feature flag override set',
  'feature_flag.override_remove': 'Feature flag override removed',
  'impersonation.start': 'Started viewing as owner',
  'impersonation.end': 'Stopped viewing as owner',
  'team.member_removed': 'Team member removed',
  'team.role_assigned': 'Team role assigned',
  'team.invite_created': 'Team invite sent',
  'team.invite_accepted': 'Team invite accepted',
  'attendance.marked': 'Attendance marked',
  'attendance.cleared': 'Attendance cleared',
  'attendance.approved': 'Attendance approved',
  'attendance.rejected': 'Attendance rejected',
  'order.status_change': 'Order status changed',
  'order.client_attached': 'Client attached to order',
  'order.client_detached': 'Client taken off order',
  'order.buyer_erased': 'Order buyer erased',
  'order.exchange': 'Order item exchanged',
  'channel.branch_set': 'Channel branch set',
  'channel.credentials_saved': 'Channel credentials saved',
  'channel.stock_buffer_set': 'Channel stock buffer set',
  'channel.queue_retried': 'Channel queue retried',
  'role.created': 'Role created',
  'role.updated': 'Role updated',
  'role.deleted': 'Role deleted',
  // Fix pass (Jira GRW-773 · GRW-774, D12) — the actions that had no plain-words label (see KNOWN_ACTIONS).
  'business.branch_table_orders_set': 'Table orders switched at a branch',
  'business.branch_service_charge_set': 'Branch service charge set',
  'platform_user.mfa_reset': 'Administrator two-step reset',
  'order.type_change': 'Order type changed',
  'order.items_cancelled': 'Items taken off a bill',
  'order.table_moved': 'Party moved to another table',
  'order.tables_merged': 'Two tables’ bills joined',
  'order.table_seated': 'Guests seated',
  'order.table_freed': 'Table freed',
  'catalog.kitchen_station_saved': 'Kitchen station saved',
  'catalog.area_prices_saved': 'Area prices saved',
  'catalog.barcodes_made': 'Barcodes made',
  'catalog.bill_offer_saved': 'Bill offer saved',
  'order.service_charge_added': 'Service charge added',
  'order.service_charge_removed': 'Service charge removed',
  'catalog.addon_group_saved': 'Add-on group saved',
  'order.kitchen_ready': 'Kitchen marked order ready',
  'order.kitchen_ready_undone': 'Kitchen ready undone',
  'business.branch_kitchen_late_set': 'Kitchen late time set',
  'business.kitchen_stock_set': 'Kitchen stock switched',
  'catalog.material_saved': 'Raw material saved',
  'catalog.material_archived': 'Raw material archived',
  'catalog.material_opened': 'Opening count saved',
  'catalog.recipe_saved': 'Recipe saved',
  'catalog.supplier_saved': 'Supplier saved',
  'catalog.supplier_archived': 'Supplier archived',
  'catalog.purchase_saved': 'Stock bought or order saved',
  'catalog.purchase_corrected': 'Stock bought or order changed',
  'catalog.purchase_deleted': 'Stock bought or order deleted',
  'catalog.material_wasted': 'Raw material wasted',
  'catalog.count_finished': 'Stock count finished',
  'catalog.cost_typed': 'Cost price typed',
  'stock.thrown_away': 'Expired stock thrown away',
  'stock.throw_away_undone': 'Throw-away undone',
  'stock.warn_days_set': 'Expiry warning days changed',
  'bill.sent_elsewhere': 'Bill sent to another number',
  'expense.created': 'Expense added',
  'expense.updated': 'Expense changed',
  'expense.deleted': 'Expense deleted',
  'expense.restored': 'Expense restored',
  'business.expense_desk_limit_set': 'Desk expense limit set',
  'delivery_payout.file_checked': 'Payout file checked',
  'delivery_payout.file_replaced': 'Payout file replaced',
  'delivery_payout.outlet_moved': 'Delivery outlet moved',
  'delivery_app.commission_filled': 'Commission given to past orders',
};

/**
 * Jira GRW-695 — what an audit row says it was, in plain words. An action with no label yet reads "Account change",
 * never its raw code: the code is how the system names it, not something an admin should have to decode. The test
 * beside this file fails, naming the action, the moment one is added without a label.
 */
export const UNLABELLED_ACTION = 'Account change';

export function formatAuditAction(action: string): string {
  return ACTION_LABELS[action] ?? UNLABELLED_ACTION;
}

/** The actions in `actions` that have no plain-words label. Empty is the only acceptable answer. */
export function actionsWithoutLabels(actions: readonly string[]): string[] {
  return actions.filter((a) => !Object.hasOwn(ACTION_LABELS, a));
}
