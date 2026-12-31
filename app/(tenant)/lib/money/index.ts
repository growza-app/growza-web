/*
 * COPY — do not edit here. Copied from the growza API repo, shared/src/money/index.ts, at commit f7af382f (Jira GRW-801).
 * The dashboard pins @growza-app/shared 1.0.89, which has no money rules yet; this copy stands in until a published shared has them,
 * then these imports move to '@growza-app/shared' and the folder goes. Change the API's file and copy it again; money-rules.test.ts
 * runs the API's own fixed cases against this copy. The one change: relative imports without '.js'.
 */
/**
 * Jira GRW-801 — the money rules of a bill: GST on top and inside, buy-get offers, coupons, the discount, points, a free bill and a
 * large amount. Pure functions in whole paise. The API and the dashboard both use these; neither has a copy of its own (FR-1).
 */
export * from './paise';
export * from './offers';
export * from './gst';
export * from './bill';
export * from './code-hash';
