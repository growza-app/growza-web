'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { offlineChip } from '../lib/offline-words';
import { billGoesByNumber } from '../lib/bill-number';
import { useKeptSent } from '../lib/use-kept-sent';
import { api, formatMoney } from '../lib/api';
import type { OrderListRow, OrdersPage } from '../lib/api-types';
import { CHANNEL_CHIPS, EMPTY_QUERY, KNOWN_STATES, ORDERS_PAGE_SIZE, STATE_CHIPS, TYPE_CHIPS, isFiltered, readQuery, toSearch, type OrdersQuery } from '../lib/orders-filter';
import { SEARCH_DEBOUNCE_MS, worthSearching } from '../lib/search-tuning';
import { Pagination } from '../components/Pagination';
import { SearchClear } from '../components/SearchClear';
import { useBranch } from '../components/BranchProvider';
import { IconSearch } from '../components/icons';
import { intlLocale } from '../lib/format';
import { useAreas } from '../components/SessionProvider';
import { hasOrderQueue } from '../lib/areas';
import { channelsOf, isDeliveryApp, sellsOnMarketplaces } from '../lib/order-channels';
import { formatTokenNo } from '../pos/pos-helpers';
import { groupByDay } from './order-days';
import { OrdersDeskTiles } from './OrdersDeskTiles';
import { allCameBack } from '../lib/order-items';
import { GraphicSvg } from '../components/ProductPhoto';
import { orderTile } from './order-tile';
import { nameOrNumber } from '../lib/name-or-number';

/**
 * Jira GRW-614 — the Orders list.
 *
 * Every filter, every search and every page is the SERVER asking again (BR-01): this component never narrows rows it
 * already holds, and never holds more than a page. A chip is a request; so is the next page; so is a pause in typing.
 *
 * Laid out at 344px first: each order is a card — when, where from, who, how much, the state as a quiet chip. From 861px
 * the same rows are a table, as Bookings and Sales draw theirs; the two are the same data under a media query, not two
 * screens. The chips are a row, not a dropdown, with the one in force plainly marked, and every chip is 2.75rem tall.
 *
 * What the address bar holds is exactly what the server reads on arrival (channel, status, q, page), so a filtered list
 * can be linked to, bookmarked, and linked INTO — Home's counts do (FR-06). A chip is a new place to be and pushes, so
 * Back undoes it; typing and paging refine the same view and replace, so Back does not walk through every keystroke.
 *
 * A row opens the order's own screen (Jira GRW-615): the whole card on a phone, the date and code in the table.
 */
/**
 * Review 2026-12-03 — a shop's bill number ("SSH/2026-27/0042") is long for a 344px card. It may break only after a
 * "/", never inside the running number, so "0042" is always read whole.
 */
function BillNo({ no }: { no: string }) {
  const parts = no.split('/');
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 ? (
            <>
              /<wbr />
            </>
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

export function OrdersClient({
  initialQuery,
  initial,
  timezone,
  payout = null,
}: {
  initialQuery: OrdersQuery;
  initial: OrdersPage | null;
  timezone: string;
  /** The delivery-app payout row, drawn under the filters so the orders come first on a phone (owner, 10 Nov 2026). */
  payout?: ReactNode;
}) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const branchContext = useBranch();
  // An owner's free choice of branch narrows the list; a desk is held to its own by the server whatever is sent.
  const branch = branchContext.ready && branchContext.multi ? branchContext.choice : null;
  /**
   * The branch an order was rung up at, named only on the "All branches" list of a business with several. Each branch
   * counts its own tokens from 1, so "#04" at one shop and "#04" at the other are two different orders side by side.
   */
  const branchOf = (locationId: string): string | null =>
    branchContext.ready && branchContext.multi && branch === null ? (branchContext.branches.find((b) => b.id === locationId)?.name ?? null) : null;

  const [query, setQuery] = useState<OrdersQuery>(initialQuery);
  // What is TYPED, apart from what has been SENT: the box answers every keystroke, the server only hears the pause.
  const [typed, setTyped] = useState(initialQuery.q);
  const [page, setPage] = useState<OrdersPage | null>(initial);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(initial === null);
  // The branch the rows on screen were read for — a server render read every branch.
  const loadedFor = useRef<{ q: OrdersQuery; branch: string | null } | null>(initial ? { q: initialQuery, branch: null } : null);
  const requestId = useRef(0);

  const load = useCallback((q: OrdersQuery, location: string | null) => {
    const mine = ++requestId.current;
    setLoading(true);
    api
      .orders({ channel: q.channel, status: q.status, q: q.q.trim(), type: q.type, customerId: q.customerId, page: q.page, pageSize: ORDERS_PAGE_SIZE, location })
      .then((r) => {
        // A slower, older answer must not overwrite a newer one.
        if (mine !== requestId.current) return;
        setPage(r);
        setFailed(false);
        loadedFor.current = { q, branch: location };
      })
      .catch(() => {
        if (mine === requestId.current) setFailed(true);
      })
      .finally(() => {
        if (mine === requestId.current) setLoading(false);
      });
  }, []);

  // Ask again whenever what is asked has changed — the first render already holds the server's page.
  useEffect(() => {
    const seen = loadedFor.current;
    if (seen && seen.branch === branch && JSON.stringify(seen.q) === JSON.stringify(query)) return;
    load(query, branch);
  }, [query, branch, load]);

  // Jira GRW-797 — the bills this device kept are in the list now.
  useKeptSent(() => load(query, branch));

  // Typing is debounced into `query.q`. Too short a term is not worth asking about; an empty box is "every order" and is.
  useEffect(() => {
    if (typed === query.q) return;
    if (!worthSearching(typed)) return;
    const timer = setTimeout(() => {
      setQuery((cur) => ({ ...cur, q: typed, page: 1 }));
      window.history.replaceState(null, '', `${window.location.pathname}${toSearch({ ...query, q: typed, page: 1 })}`);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, query]);

  const go = (next: OrdersQuery, how: 'push' | 'replace') => {
    setQuery(next);
    setTyped(next.q);
    window.history[how === 'push' ? 'pushState' : 'replaceState'](null, '', `${window.location.pathname}${toSearch(next)}`);
  };

  // Back / Forward move through the chips pushed above.
  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      const next = readQuery({ channel: params.get('channel') ?? '', status: params.get('status') ?? '', q: params.get('q') ?? '', type: params.get('type') ?? '', customerId: params.get('customerId') ?? '', page: params.get('page') ?? '' });
      setQuery(next);
      setTyped(next.q);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /*
   * Owner, 2026-10-24 — the chips are this business's own channels: a shop's marketplaces, a restaurant's delivery
   * apps. The states (to send, sent, delivered, came back) are a parcel's: where nothing ships there are none to pick.
   */
  const areas = useAreas();
  const offered = channelsOf(areas).filter((c): c is (typeof CHANNEL_CHIPS)[number] => (CHANNEL_CHIPS as readonly string[]).includes(c));
  const ships = sellsOnMarketplaces(areas);
  const pickChannel = (channel: string) => go({ ...query, channel, page: 1 }, 'push');
  /*
   * Jira GRW-720 — how the orders were eaten, only for a kitchen (the one kind of business whose orders have a type).
   * "Before types" is the honest name for orders taken before order types existed: never guessed into one.
   */
  const kitchen = hasOrderQueue(areas);
  const pickType = (type: string) => go({ ...query, type, page: 1 }, 'push');
  const typeWord = (type: string | null): string | null =>
    type === 'dine_in' ? t('types.dine_in') : type === 'takeaway' ? t('types.takeaway') : type === 'delivery' ? t('types.delivery') : null;
  const pickState = (status: string) => go({ ...query, status, page: 1 }, 'push');
  // The client is a scope, not a filter: clearing the chips and the search leaves you looking at the same person.
  // Only the banner's "Show all orders" lets them go.
  const clearAll = () => go({ ...EMPTY_QUERY, customerId: query.customerId }, 'push');
  const filtered = isFiltered(query);

  // Typed lookups, not `t(`states.${x}`)`: the message keys are checked, and a key that does not exist cannot compile.
  const stateWords: Record<(typeof KNOWN_STATES)[number], string> = {
    done: t('states.done'),
    new: t('states.new'),
    packed: t('states.packed'),
    sent: t('states.sent'),
    delivered: t('states.delivered'),
    cancelled: t('states.cancelled'),
    returned: t('states.returned'),
  };
  const channelWords: Record<(typeof CHANNEL_CHIPS)[number], string> = {
    counter: t('channels.counter'),
    flipkart: t('channels.flipkart'),
    amazon: t('channels.amazon'),
    swiggy: t('channels.swiggy'),
    zomato: t('channels.zomato'),
  };
  const stateWord = (status: string): string => stateWords[status as keyof typeof stateWords] ?? t('list.unknownState');
  // On a phone the day is the group's heading, so a row says only the time.
  const timeOf = (iso: string) => new Intl.DateTimeFormat(intlLocale(locale), { hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(new Date(iso));
  const dayLabel = (key: string, kind: 'today' | 'yesterday' | 'other') =>
    kind === 'today'
      ? t('list.today')
      : kind === 'yesterday'
        ? t('list.yesterday')
        : new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${key}T12:00:00Z`));
  // Owner, 2026-12-29 — a customer who is a number alone is shown by the number, never as "No name".
  const whoOf = (r: OrderListRow) => nameOrNumber(r.who?.name, r.who?.phone, t('list.noName'));
  // Cancelled and returned orders brought in no money: greyed and the amount crossed through, so a glance adds up only real sales.
  const isVoid = (r: OrderListRow) => r.status === 'cancelled' || r.status === 'returned';
  // A channel this build has no word for is shown as the data spells it.
  const channelWord = (c: string): string => channelWords[c as keyof typeof channelWords] ?? c;

  // Owner, 2026-11-21 — each order's tile: how it went out, drawn on its colour (order-tile.ts).
  const tileOf = (r: OrderListRow) => {
    const tile = orderTile(r, kitchen);
    return (
      <span className="ord-tile" data-hue={tile.hue} aria-hidden="true">
        <GraphicSvg kind={tile.kind} />
      </span>
    );
  };
  // How it was eaten and where, for a kitchen ("Dine-in · T5"); otherwise where it came from.
  const howOf = (r: OrderListRow) =>
    kitchen && r.orderType && r.orderType !== 'delivery' ? [typeWord(r.orderType), r.tableName].filter(Boolean).join(' · ') : channelWord(r.channel);
  const tokenOf = (r: OrderListRow) => r.offlineToken ?? (r.tokenNo ? formatTokenNo(r.tokenNo) : null);
  // Owner, 2026-12-02 — a shop's order goes by its bill's number, the one on the customer's bill (billGoesByNumber).
  const shopBills = billGoesByNumber(areas);
  const numberOf = (r: OrderListRow) => (shopBills && r.billNo ? r.billNo : tokenOf(r));
  /**
   * Jira GRW-802 (FR-5, FR-8) — the token on the paper the guest holds, beside a bill that goes by its number, so a bill found by "A05"
   * says why; and the one the till printed, when the bill was saved under another. The day is the list's own heading: tokens repeat each day.
   */
  const receiptOf = (r: OrderListRow): string | null =>
    r.offlineToken && r.givenAs ? t('list.receiptGivenAs', { token: r.offlineToken, printed: r.givenAs }) : r.offlineToken && shopBills && r.billNo ? t('list.receiptToken', { token: r.offlineToken }) : null;
  const open = (r: OrderListRow) => window.location.assign(`/orders/${r.id}`);

  const rows = page?.rows ?? [];
  const showMoney = rows.some((r) => r.amountMinor !== undefined);

  return (
    <div className="ord" aria-busy={loading || undefined}>
      {/* Says whose orders these are and how to get back out — the same banner, and the same reason for it, as the
          diary's. Without it a list holding one person's three orders is indistinguishable from a very quiet shop.

          The name is the SERVER's (`page.client`), not the rows': read off the rows it vanished at the one moment
          it matters, when the list is empty and the banner is all there is to say what you are looking at. A row's
          name is still the fallback, for an API a deploy behind. */}
      {query.customerId && (
        <div className="ord-client-banner">
          <span>
            {t.rich('list.clientShowing', {
              name: nameOrNumber(page?.client?.name?.trim() || rows[0]?.who?.name, rows[0]?.who?.phone, t('list.thisClient')),
              b: (chunks) => <strong>{chunks}</strong>,
            })}
          </span>
          <a className="btn btn-ghost btn-sm" href="/orders">
            {t('list.showAllOrders')}
          </a>
        </div>
      )}
      {/* Emerald v3 — a laptop's row of today's figures; renders nothing on a phone. */}
      <OrdersDeskTiles />
      <div className="ord-tools">
        <label className="search-wrap ord-search">
          <IconSearch />
          <input
            type="search"
            className="search-input search-input-bare"
            placeholder={t(shopBills ? 'list.searchPlaceholderShop' : 'list.searchPlaceholder')}
            aria-label={t(shopBills ? 'list.searchLabelShop' : 'list.searchLabel')}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            inputMode="search"
          />
          <SearchClear
            value={typed}
            onClear={() => {
              setTyped('');
              go({ ...query, q: '', page: 1 }, 'replace');
            }}
          />
        </label>

        {/*
          Owner's review 2026-11-13 — on a phone the two chip groups were ~130px (three wrapped rows, then two
          scrollers); they are one row of two dropdown pills there, the current choice readable without opening.
          A shop that sells only at the counter gets no "Where from" pill. The chips stay for a laptop; the CSS
          (99-orders.css) draws one or the other by width.
        */}
        {offered.length > 1 || ships ? (
        <div className="ord-selects">
          {offered.length > 1 ? (
            <label className="ord-select">
              <span className="ord-select-l">{t('list.channelGroup')}</span>
              <select aria-label={t('list.channelGroup')} value={query.channel} onChange={(e) => pickChannel(e.target.value)}>
                <option value="">{t('list.allChannels')}</option>
                {offered.map((c) => (
                  <option key={c} value={c}>
                    {channelWords[c]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {ships ? (
            <label className="ord-select">
              <span className="ord-select-l">{t('list.stateGroup')}</span>
              <select aria-label={t('list.stateGroup')} value={query.status} onChange={(e) => pickState(e.target.value)}>
                <option value="">{t('list.allStates')}</option>
                {STATE_CHIPS.map((c) => (
                  <option key={c.key} value={c.value}>
                    {t(`list.stateChips.${c.key}`)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        ) : null}

        <div className="ord-chips ord-chips-channel" role="group" aria-label={t('list.channelGroup')}>
          <button type="button" className={`ord-chip ${query.channel === '' ? 'is-on' : ''}`} aria-pressed={query.channel === ''} onClick={() => pickChannel('')}>
            {t('list.allChannels')}
          </button>
          {offered.map((c) => (
            <button key={c} type="button" className={`ord-chip ${query.channel === c ? 'is-on' : ''}`} aria-pressed={query.channel === c} onClick={() => pickChannel(c)}>
              {channelWords[c]}
            </button>
          ))}
        </div>

        {kitchen ? (
          <div className="ord-chips ord-chips-type" role="group" aria-label={t('types.group')}>
            <button type="button" className={`ord-chip ${query.type === '' ? 'is-on' : ''}`} aria-pressed={query.type === ''} onClick={() => pickType('')}>
              {t('types.all')}
            </button>
            {TYPE_CHIPS.map((c) => (
              <button key={c} type="button" className={`ord-chip ${query.type === c ? 'is-on' : ''}`} aria-pressed={query.type === c} onClick={() => pickType(c)}>
                {t(`types.${c}`)}
              </button>
            ))}
          </div>
        ) : null}

        {ships ? (
        <div className="ord-chips ord-chips-state" role="group" aria-label={t('list.stateGroup')}>
          <button type="button" className={`ord-chip ${query.status === '' ? 'is-on' : ''}`} aria-pressed={query.status === ''} onClick={() => pickState('')}>
            {t('list.allStates')}
          </button>
          {STATE_CHIPS.map((c) => (
            <button key={c.key} type="button" className={`ord-chip ${query.status === c.value ? 'is-on' : ''}`} aria-pressed={query.status === c.value} onClick={() => pickState(c.value)}>
              {t(`list.stateChips.${c.key}`)}
            </button>
          ))}
        </div>
        ) : null}
      </div>

      {payout}

      {failed ? (
        <div className="ord-state" role="alert">
          <p>{t('list.error.body')}</p>
          <button type="button" className="btn" onClick={() => load(query, branch)}>
            {t('list.error.retry')}
          </button>
        </div>
      ) : page === null ? (
        <ul className="ord-cards ord-skeleton" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="ord-card ord-card-skel" />
          ))}
        </ul>
      ) : rows.length === 0 ? (
        <div className="ord-state">
          {/* "Your first sale will show up here" is the shop's sentence, and it is not true of a list scoped to one
              person who simply has not ordered yet. Theirs says so instead. */}
          <strong>{filtered ? t('list.noMatch.title') : query.customerId ? t('list.clientEmpty.title') : t('list.empty.title')}</strong>
          <p>{filtered ? t('list.noMatch.body') : query.customerId ? t('list.clientEmpty.body') : t('list.empty.body')}</p>
          {filtered ? (
            <button type="button" className="btn" onClick={clearAll}>
              {t('list.noMatch.clear')}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {/* Owner, 10 Nov 2026 — on a phone, one rounded list per day under its own heading; each order is two lines:
              token, who and how much, then the time, where from, how many and its state. */}
          <div className="ord-days">
            {groupByDay(rows, timezone, Date.now()).map((day) => (
              <section key={day.key} className="ord-day" aria-label={dayLabel(day.key, day.kind)}>
                <h3 className="ord-day-head">{dayLabel(day.key, day.kind)}</h3>
                <ul className="ord-cards">
                  {day.rows.map((r) => (
                    <li key={r.id} className="ord-card-item">
                      <a className={`ord-card${isVoid(r) ? ' is-void' : ''}`} href={`/orders/${r.id}`}>
                        {tileOf(r)}
                        <div className="ord-card-body">
                        <div className="ord-card-top">
                          <span className="ord-who">
                            {shopBills && r.billNo ? (
                              <span className="ord-token is-bill"><BillNo no={r.billNo} /></span>
                            ) : r.offlineToken ? (
                              <span className="ord-token">{r.offlineToken}</span>
                            ) : r.tokenNo ? (
                              <span className="ord-token">{formatTokenNo(r.tokenNo)}</span>
                            ) : null}
                            {offlineChip(r) ? <span className="ord-late">{t(offlineChip(r)!)}</span> : null}
                            {whoOf(r)}
                          </span>
                          {showMoney && r.amountMinor !== undefined ? <span className="ord-amount">{formatMoney(r.amountMinor, 'INR', locale)}</span> : null}
                        </div>
                        <div className="ord-card-foot">
                          <span className="ord-card-mid">
                            <span>{timeOf(r.soldAt)}</span>
                            {receiptOf(r) ? <span className="ord-code">{receiptOf(r)}</span> : null}
                            <span aria-hidden="true">·</span>
                            {/* QA 2026-11-16 — on the phone a kitchen's order says how it is eaten and where ("Dine-in · T5 ·
                                AC Hall"), as the desktop table does; it said only "Counter", so a table's bill could not be told apart. */}
                            <span>
                              {kitchen && r.orderType && r.orderType !== 'delivery'
                                ? [typeWord(r.orderType), r.tableName].filter(Boolean).join(' · ')
                                : channelWord(r.channel)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{allCameBack(r) ? t('list.itemsAllBack', { count: r.itemsSold }) : t('list.itemCount', { count: r.items })}</span>
                            {branchOf(r.locationId) ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{branchOf(r.locationId)}</span>
                              </>
                            ) : null}
                            {/* A token says which order this is; only an order without one (a marketplace's, an older one) needs its code. */}
                            {r.tokenNo ? null : <span className="ord-code">{t('list.orderCode', { code: r.code.toUpperCase() })}</span>}
                            {isDeliveryApp(r.channel) && r.externalRef ? <span className="ord-code">{t('list.appOrder', { ref: r.externalRef })}</span> : null}
                          </span>
                          <span className={`ord-state-chip ${r.paymentPending ? 'ord-s-waiting' : `ord-s-${r.known ? r.status : 'unknown'}`}`}>{r.paymentPending ? t('list.paymentPending') : stateWord(r.status)}</span>
                          {r.marketplaceUnconfirmed ? <span className="ord-unconfirmed">{t('list.notConfirmed')}</span> : null}
                        </div>
                        </div>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {/* Owner, 2026-11-21 ("redesign the orders page like this too") — the Menu's table look: a mint header, the
              orders under a bar for each day, each order its tile, its token and name, then where from, how many, how
              much in forest and its state as a coloured pill. The whole row opens the order; its name is the link. */}
          <table className="ord-table">
            <thead>
              <tr>
                <th>{t('list.cols.order')}</th>
                <th>{t('list.cols.from')}</th>
                <th className="ord-num">{t('list.cols.items')}</th>
                {showMoney ? <th className="ord-num">{t('list.cols.amount')}</th> : null}
                <th>{t('list.cols.state')}</th>
              </tr>
            </thead>
            {groupByDay(rows, timezone, Date.now()).map((day) => (
              <tbody key={day.key}>
                <tr className="ord-tday">
                  <th colSpan={showMoney ? 5 : 4} scope="colgroup">
                    {dayLabel(day.key, day.kind)}
                  </th>
                </tr>
                {day.rows.map((r) => (
                  <tr key={r.id} className={`ord-tr${isVoid(r) ? ' is-void' : ''}`} onClick={() => open(r)}>
                    <td>
                      <div className="ord-order">
                        {tileOf(r)}
                        <div className="ord-order-text">
                          <a className="ord-row-link" href={`/orders/${r.id}`} onClick={(e) => e.stopPropagation()}>
                            {shopBills && r.billNo ? (
                              <span className="ord-token is-bill"><BillNo no={r.billNo} /></span>
                            ) : numberOf(r) ? <span className="ord-token">{numberOf(r)}</span> : null}
                            <span className="ord-order-name">{whoOf(r)}</span>
                          </a>
                          <span className="ord-order-sub">
                            <span>{timeOf(r.soldAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{howOf(r)}</span>
                            {branchOf(r.locationId) ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{branchOf(r.locationId)}</span>
                              </>
                            ) : null}
                            {tokenOf(r) ? null : <span className="ord-code">{t('list.orderCode', { code: r.code.toUpperCase() })}</span>}
                            {isDeliveryApp(r.channel) && r.externalRef ? <span className="ord-code">{t('list.appOrder', { ref: r.externalRef })}</span> : null}
                            {receiptOf(r) ? <span className="ord-code">{receiptOf(r)}</span> : null}
                            {offlineChip(r) ? <span className="ord-late">{t(offlineChip(r)!)}</span> : null}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`ord-chan-badge ord-chan-${r.channel}`}>{channelWord(r.channel)}</span>
                    </td>
                    <td className="ord-num ord-td-items">{allCameBack(r) ? t('list.itemsAllBack', { count: r.itemsSold }) : r.items}</td>
                    {showMoney ? <td className="ord-num ord-td-amount">{r.amountMinor !== undefined ? formatMoney(r.amountMinor, 'INR', locale) : ''}</td> : null}
                    <td>
                      <span className={`ord-state-chip ${r.paymentPending ? 'ord-s-waiting' : `ord-s-${r.known ? r.status : 'unknown'}`}`}>{r.paymentPending ? t('list.paymentPending') : stateWord(r.status)}</span>
                      {r.marketplaceUnconfirmed ? <span className="ord-unconfirmed">{t('list.notConfirmed')}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>

          <Pagination page={query.page} total={page.total} pageSize={ORDERS_PAGE_SIZE} noun={t('list.nounOrders')} onChange={(p) => go({ ...query, page: p }, 'replace')} />
        </>
      )}
    </div>
  );
}
