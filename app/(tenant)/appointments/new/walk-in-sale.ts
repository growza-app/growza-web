/**
 * Owner, 2026-12-29 — at a shop, a bill that has only products needs no customer name.
 *
 * "Complete sale" works at once, with nobody added, and the sale is the branch's walk-in sale: kept with no client on
 * it, the way a kitchen's counter order with nobody is. The customer field stays on the till, so a cashier can still
 * add a customer in one tap; it is only not asked for. This replaces the shop part of the owner's 2026-11-22 rule
 * (Jira GRW-747: "a shop still names who a sale is for").
 *
 * Not changed: a bill with a service on it needs a name, and a salon's till (it has a diary, so it is not a shop)
 * needs one even for a bill of products.
 *
 * The API decides the same thing from the same two facts (`saleMayHaveNobody`), so the till never offers a sale the
 * server would refuse. The API has a third: a shop's bill kept UNPAID still says whose it is. That one is the API's
 * only — a shop's till has no "Keep payment pending" (the order queue is a kitchen's, `hasOrderQueue`), so no till
 * can send such a bill and nothing here asks about it.
 */
export function shopSaleNeedsNoName(bill: {
  /**
   * The products-only till of a shop. "A shop" is what the session says it is (`areas.saleNeedsNoName`, the API's own
   * `shopSaleNeedsNoName`): stock counted and no diary by the business's OWN capabilities. Not `billGoesByNumber`,
   * which is also true of a salon while the platform's booking flag is off (code review, 2026-12-29).
   */
  shopTill: boolean;
  /** A service is on the bill. */
  serviceOnBill: boolean;
}): boolean {
  return bill.shopTill && !bill.serviceOnBill;
}

/**
 * Owner, 2026-12-29 — is a phone number with no name enough to put a customer on the bill?
 *
 * At a kitchen it always was (Jira GRW-747, FR-03). At a shop it now is on a bill of products: Save works in the
 * customer sheet with a number alone, and the sale goes on the customer that number already is, or on a new one with
 * the number and no name. A salon, and a bill with a service on it, still need the name. The API decides the same
 * (`numberAloneIsACustomer`).
 */
export function numberAloneIsACustomer(bill: { kitchenTill: boolean; shopTill: boolean; serviceOnBill: boolean }): boolean {
  return bill.kitchenTill || (bill.shopTill && !bill.serviceOnBill);
}
