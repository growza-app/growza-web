import { hindiPart } from './hindi-time';
import type { Lang } from './lang';
import { copy } from './copy';
import { isLocalised, nounInSentence } from './nouns';

/**
 * Jira GRW-222 — every word on the three Homes, the header and the navigation,
 * in English and Hindi.
 *
 * English reuses `copy.ts` wherever the same idea is already worded there (the
 * client segment names, the nav labels) so one idea keeps one wording across
 * screens. The Hindi is the design's own wording, taken verbatim.
 *
 * Domain nouns stay with the vertical: in English the provider and booking
 * words come from `ctx.labels`, so a clinic reads "Doctor" and "Visits". The
 * vertical configs carry no Hindi labels yet, so Hindi uses the design's
 * generic words (स्टाफ़, बुकिंग, ग्राहक) for every vertical — better a correct
 * general word than an English noun in the middle of a Hindi sentence.
 *
 * Jira GRW-363 — स्टाफ़, with the nukta, as `nouns.staff` and every other screen spell it. Home
 * wrote स्टाफ, so the day summary's heading and its "कोई स्टाफ़ नहीं" row disagreed on one page.
 */

type Labels = Record<string, string>;

const segmentsHi = {
  active: { label: 'आ रहे हैं', range: '0–30 दिन' },
  due: { label: 'आने का समय', range: '31–45 दिन' },
  at_risk: { label: 'दूर हो रहे हैं', range: '46–90 दिन' },
  inactive: { label: 'आना बंद कर दिया', range: '90+ दिन' },
} as const;

export function homeCopy(lang: Lang, labels: Labels = {}) {
  const hi = lang === 'hi';
  const S = (en: string, h: string) => (hi ? h : en);
  // QA 2026-11-14 (F17) — in Hindi, the vertical's own word when the labels arrive in Hindi (the layout puts them
  // through `verticalNouns`): a clinic's nav says परामर्श and डॉक्टर, as English says Consultations and Doctors.
  const H = (label: string | undefined, generic: string) => (isLocalised(label) ? label : generic);
  const bookingsWord = hi ? H(labels.appointments, 'बुकिंग') : (labels.appointments ?? copy.nav.appointments).toLowerCase();
  const clientsWord = hi ? H(labels.customers, 'ग्राहक') : (labels.customers ?? copy.nav.customers);
  const staffWord = hi ? H(labels.providers, 'स्टाफ़') : (labels.providers ?? copy.nav.staff);
  /*
   * "1 booking", not "1 bookings". The vertical carries both forms
   * (`appointment` / `appointments`, `customer` / `customers`); Hindi uses one
   * word for both, as the design does.
   */
  const bookingWord = (n: number) => (hi ? 'बुकिंग' : (n === 1 ? (labels.appointment ?? 'booking') : bookingsWord).toLowerCase());
  const newClientWord = (n: number) =>
    hi ? 'नए ग्राहक' : `new ${(n === 1 ? (labels.customer ?? 'client') : clientsWord).toLowerCase()}`;

  return {
    lang,
    langToggleLabel: S('Change language', 'भाषा बदलें'),

    greeting: (part: 'morning' | 'afternoon' | 'evening') =>
      hi ? 'नमस्ते!' : `Good ${part}`,
    ownerSub: (business: string, afterClose: boolean) =>
      afterClose ? S(`${business} is closed for today.`, 'आज दुकान बंद हो गई।') : S(`See how ${business} is doing today.`, 'देखें आज दुकान कैसी चल रही है।'),
    receptionSub: S("Take care of today's customers.", 'आज के ग्राहकों का ध्यान रखें।'),
    stylistSub: S('Your work for today.', 'आज आपका काम।'),
    /** Jira GRW-251 — "21:00" → "Your work for today. Open till 9 pm." */
    stylistSubUntil: (hhmm: string) => {
      const [raw = 0, m = 0] = hhmm.split(':').map(Number);
      const h = raw % 24; // "24:00" is midnight, not noon (GRW-253 QA)
      const clock = `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
      if (!hi) return `Your work for today. Open till ${h === 0 && m === 0 ? 'midnight' : `${clock} ${h < 12 ? 'am' : 'pm'}`}.`;
      // The same 12-hour clock as the English, said the Hindi way: सुबह / दोपहर / शाम / रात.
      return `आज आपका काम। शाखा ${hindiPart(h)} ${clock} बजे तक खुली है।`;
    },
    stylistSubClosedToday: S('Your branch is closed today.', 'आज आपकी शाखा बंद है।'),
    /** Jira GRW-251 — a branch closed while they still work there. */
    branchClosed: (name: string) => (hi ? `${name} (बंद)` : `${name} (closed)`),

    today: S('Today', 'आज'),
    week: S('Week', 'हफ़्ता'),
    month: S('Month', 'महीना'),
    showMoneyFor: S('Show money for', 'पैसा दिखाएँ'),
    /** Jira GRW-338 — the Notifications tab's name when something is waiting: "Notifications, 3 unread". */
    unreadCount: (n: number) => (hi ? `${n} नई` : `${n} unread`),
    allBranches: S('All branches', 'सभी ब्रांच'),
    earningsByBranch: S('Earnings by branch', 'ब्रांच के हिसाब से कमाई'),

    moneyToday: S('Money today', 'आज का पैसा'),
    moneyWeek: S('Money this week', 'इस हफ़्ते का पैसा'),
    moneyMonth: S('Money this month', 'इस महीने का पैसा'),
    vsYesterday: S('vs yesterday', 'कल से'),
    vsLastWeek: S('vs last week', 'पिछले हफ़्ते से'),
    vsLastMonth: S('vs last month', 'पिछले महीने से'),
    bookingsWord,
    bookingWord,
    newClientWord,
    cameBack: S('came back', 'दोबारा आए'),
    howPaid: S('How they paid', 'कैसे पैसे दिए'),
    // QA 2026-11-06 — what the delivery apps billed, beside the counter's payment split so the parts add up to the day.
    fromApps: S('Apps', 'ऐप से'),
    noMoneyYet: S('No money taken yet', 'अभी तक कोई पैसा नहीं'),
    thisWeek: S('This week', 'इस हफ़्ते'),
    thisMonth: S('This month', 'इस महीने'),
    payment: {
      upi: 'UPI',
      cash: S('Cash', 'नकद'),
      card: S('Card', 'कार्ड'),
      other: S('Other', 'अन्य'),
      not_recorded: S('Not known', 'पता नहीं'),
    } as Record<string, string>,

    needsYourAttention: S('Needs your attention', 'आपके ध्यान की ज़रूरत'),
    needsAttention: S('Needs attention', 'ध्यान देने वाली बातें'),
    whatToDoLink: S('What to do', 'क्या करें'),
    allClear: S('All clear', 'सब ठीक है'),
    avgTicketLabel: S('Avg. ticket', 'औसत बिल'),
    activeNowBadge: (n: number) => S(`${n} active now`, `${n} अभी चल रहे`),
    upcomingShort: (n: number) => S(`${n} upcoming`, `${n} आने वाले`),
    doneShort: (n: number) => S(`${n} completed`, `${n} पूरे हुए`),
    checkedInShort: (n: number, of: number) => S(`${n} of ${of} checked in`, `${of} में से ${n} हाज़िर`),
    teamTodayTitle: S(`${staffWord} today`, `आज का ${staffWord}`),
    teamEmpty: S(`No active ${staffWord.toLowerCase()} added yet.`, `अभी कोई ${staffWord} नहीं जोड़ा गया।`),
    availableNow: S('Available', 'उपलब्ध'),
    notCheckedIn: S('Not marked in', 'हाज़िरी बाकी'),
    inSessionWith: (who: string) => S(`With ${who}`, `${who} के साथ`),
    workspaceModulesTitle: S('Workspace & modules', 'वर्कस्पेस और मॉड्यूल'),
    workspaceModulesSub: S('Jump straight to your catalogue, inventory, team, and reports', 'कैटलॉग, प्रोडक्ट्स, स्टाफ़ और रिपोर्ट्स पर जाएँ'),
    todaysRevenue: S("Today's revenue", 'आज की कमाई'),
    newClientsTitle: S('New clients', 'नए ग्राहक'),
    productsSoldTitle: S('Products sold', 'बिके हुए प्रोडक्ट्स'),
    topProductLabel: S('Top product', 'सबसे ज़्यादा बिका'),
    soldCount: (n: number) => S(`${n} sold`, `${n} बिके`),
    revenueWord: S('revenue', 'कमाई'),
    returningLabel: S('Returning', 'पुराने'),
    newLabel: S('New', 'नए'),
    inProgressLabel: S('In progress', 'चल रहे'),
    completedLabel: S('Completed', 'पूरे हुए'),
    upcomingLabel: S('Upcoming', 'आने वाले'),
    waitingLabel: S('Waiting', 'इंतज़ार में'),
    noShowLabel: S('No show', 'नहीं आए'),
    cancelledLabel: S('Cancelled', 'रद्द'),
    /** The Home table shows a few rows; this says how many the tab holds, so four never reads as the whole list. */
    allFilterLabel: S('All', 'सभी'),
    todaysAppointments: S("Today's appointments", 'आज की बुकिंग'),
    viewCalendar: S('View calendar', 'कैलेंडर देखें'),
    viewAllAppointments: S('View all appointments', 'सभी बुकिंग देखें'),
    colTime: S('Time', 'समय'),
    // Develop QA 2026-11-18 — the vertical's own nouns, as `colStaff` already was: a clinic's Bookings table said "Client" and
    // "Service" over a list of patients and consultations (verticals suite, spa · clinic · dental · garage).
    colClient: hi ? H(labels.customer, 'ग्राहक') : (labels.customer ?? 'Client'),
    colService: hi ? H(labels.service, 'सर्विस') : (labels.service ?? 'Service'),
    colStaff: staffWord,
    colStatus: S('Status', 'स्थिति'),
    colActions: S('Actions', 'एक्शन'),
    startBtn: S('Start', 'शुरू करें'),
    completeBtn: S('Complete', 'पूरा करें'),
    viewBtn: S('View', 'देखें'),
    staffStatusTitle: S(`${staffWord} status`, `${staffWord} स्थिति`),
    providerRoleWord: S(labels.provider ?? 'Specialist', 'स्टाफ़'),
    busyLabel: S('Busy', 'व्यस्त'),
    absentLabel: S('Absent', 'गैरहाज़िर'),
    staffInTime: (time: string) => S(`In ${time}`, `आए ${time}`),
    staffNotInYet: S('Not marked', 'दर्ज नहीं'),
    quickActionsTitle: S('Quick actions', 'त्वरित एक्शन'),
    // Every noun below comes from the vertical's labels: this Home is also the spa's, the clinic's and the garage's.
    walkInOrNewBooking: S(`Walk-in / New ${bookingWord(1)}`, 'वॉक-इन / नई बुकिंग'),
    walkInOrNewBookingSub: S('Start a visit now or book a time', 'अभी शुरू करें या समय बुक करें'),
    quickBillPos: S('Quick bill (POS)', 'क्विक बिल (POS)'),
    quickBillPosSub: S(`Bill ${(labels.services ?? copy.nav.services).toLowerCase()} & products`, 'सेवा और प्रोडक्ट का बिल बनाएँ'),
    todaysDiary: S("Today's diary", 'आज की डायरी'),
    todaysDiarySub: S(`View all ${bookingsWord}`, 'सभी बुकिंग देखें'),
    clientsSearchSub: S('Search & history', 'खोजें और पुराना रिकॉर्ड देखें'),
    todaysScheduleTitle: S("Today's schedule", 'आज का शेड्यूल'),
    openDiaryLink: S('Open diary', 'डायरी खोलें'),
    teamOnFloorTitle: S(`${staffWord} today`, `आज का ${staffWord}`),
    manageLink: S('Manage', 'संभालें'),
    freeNow: S('Free now', 'अभी खाली'),
    notInToday: S('Not in today', 'आज नहीं आए'),
    withClient: (name: string) => S(`With ${name}`, `${name} के साथ`),
    nowLaterPill: (now: number, later: number) => S(`${now} now · ${later} later`, `${now} अभी · ${later} बाद में`),
    newTodayPill: (n: number) => S(`+${n} new today`, `+${n} आज नए`),
    walkInAction: S('Walk-in', 'वॉक-इन'),
    addClientAction: S('Add client', 'ग्राहक जोड़ें'),
    sellProductAction: S('Sell product', 'प्रोडक्ट बेचें'),
    revenueTrendTitle: S('Revenue trend', 'कमाई का रुझान'),
    topServicesTitle: S('Top services', 'टॉप सर्विसेज़'),
    topProductsTitle: S('Top products', 'टॉप प्रोडक्ट्स'),
    recentBookingsTitle: S(`Recent ${bookingsWord}`, 'हाल की बुकिंग'),
    recentActivityTitle: S('Recent activity', 'हाल की गतिविधि'),
    colAmount: S('Amount', 'रकम'),
    billsLabel: S('Bills', 'बिल'),
    avgBillLabel: S('Avg bill', 'औसत बिल'),
    totalClientsLabel: S(`Total ${clientsWord.toLowerCase()}`, `कुल ${clientsWord}`),
    unitWord: (n: number) => (hi ? 'यूनिट' : n === 1 ? 'unit' : 'units'),
    noProductsSold: S('No products sold in this period.', 'इस अवधि में कोई प्रोडक्ट नहीं बिका।'),
    noServicesSold: S('No completed services in this period.', 'इस अवधि में कोई सर्विस पूरी नहीं हुई।'),
    actNewBooking: (who: string) => S(`New booking by ${who}`, `${who} की नई बुकिंग`),
    actPaymentReceived: (amt: string) => S(`Payment received ${amt}`, `${amt} भुगतान मिला`),
    actProductSold: (name: string) => S(`Product sold: ${name}`, `प्रोडक्ट बिका: ${name}`),
    actCancelled: (who: string) => S(`Booking cancelled: ${who}`, `बुकिंग रद्द: ${who}`),
    notMarkedDone: S('Not marked done yet', 'अभी पूरे नहीं हुए'),
    /** Everything came in one way: "All cash", "All UPI". A capital only where the word is an acronym. */
    allPaidBy: (label: string, mode: string) => (hi ? `सब ${label}` : `All ${mode === 'upi' ? label : label.toLowerCase()}`),
    fromToday: S('From today', 'आज के'),
    cancelledToday: S('Booking cancelled', 'बुकिंग रद्द हुई'),
    cancelledTodayShort: S('Cancelled today', 'आज रद्द हुए'),
    todayWord: S('Today', 'आज'),
    staffNotMarkedIn: S('Staff not marked in', 'स्टाफ़ की हाज़िरी बाकी'),
    /** Jira GRW-563 — self-marked days the phone could not place; the owner says yes or no. */
    attendanceToApprove: S('Attendance to approve', 'हाज़िरी मंज़ूर करनी है'),
    attendanceWord: S('Attendance', 'हाज़िरी'),
    productsAttentionTitle: S('Products needing attention', 'ध्यान देने वाले प्रोडक्ट्स'),
    bookingsAttentionChip: S(`${labels.appointments ?? 'Bookings'} & queue`, 'बुकिंग और कतार'),
    settlePill: S('Not marked done', 'पूरा नहीं हुआ'),
    waitingPill: S('Waiting', 'इंतज़ार में'),
    approvePill: S('Approve', 'मंज़ूर करें'),
    allCaughtUpToday: S('All caught up for today.', 'आज का सारा काम पूरा है।'),
    outOfStockLabel: S('Out of stock', 'स्टॉक ख़त्म'),
    lowStockLabel: S('Low stock', 'कम स्टॉक'),
    stockLeftSub: (n: number, lowAt: number) =>
      n <= 0
        ? S(`${n} in stock · restock needed`, `${n} स्टॉक में · मंगवाने की ज़रूरत`)
        : S(`${n} left (alert at ${lowAt})`, `${n} बचे हैं (अलर्ट ${lowAt} पर)`),
    allStockHealthy: S('All products are well stocked.', 'सभी प्रोडक्ट्स का स्टॉक पूरा है।'),

    quickLinks: S('Quick links', 'शॉर्टकट'),
    /** The money card's branch line (Jira GRW-312); the "Your branches" card it was named after is gone (Jira GRW-348). */
    yourBranches: S('Your branches', 'आपकी ब्रांच'),
    // Jira GRW-485 — what "+N" on the branch line does: it shows the rest of the line, it does not go anywhere.
    allBranchesOpen: (n: number) => S(`Show all branches, ${n} more`, `सभी ब्रांच दिखाएँ, ${n} और`),
    branchCount: (n: number) => S(`${n} branches`, `${n} ब्रांच`),

    /*
     * Jira GRW-351 — the laptop's "Right now" card. "In the chair" is the vertical's own place ("In the room" for a
     * clinic, "In the bay" for a garage); Hindi has no per-vertical words yet, so it says "being served".
     */
    rightNow: S('Right now', 'अभी का हाल'),
    rightNowAlerts: S('Needs you now', 'अभी ध्यान दें'),
    inTheChair: S(`In the ${(labels.resource ?? 'chair').toLowerCase()}`, 'सेवा चल रही है'),
    nextUp: S('Next up', `अगली ${bookingWord(1)}`),
    firstTomorrow: S('First tomorrow', `कल की पहली ${bookingWord(1)}`),
    walkInsWaiting: S('Walk-ins waiting', `इंतज़ार में ${clientsWord}`),
    longestWait: (min: number) => S(`longest ${min} min`, `सबसे ज़्यादा ${min} मिनट`),
    overBooked: (min: number) => S(`${min} min longer than booked`, `समय से ${min} मिनट ज़्यादा`),
    moreAlerts: (n: number) => S(`+${n} more`, `+${n} और`),
    /** Jira GRW-351 — all the alerts in one line, when the card has no room to list any: "3 things need you". */
    alertCount: (n: number) => S(`${n} ${n === 1 ? 'thing needs' : 'things need'} you`, `${n} ${n === 1 ? 'बात' : 'बातों'} पर ध्यान दें`),
    seeAll: S('See all', 'सब देखें'),
    nothingNeedsYou: S('Nothing needs you right now', 'अभी आपको कुछ नहीं करना है'),
    /** BR-12 — the queue could not be read, so the card cannot say that nobody is waiting. */
    queueUnread: S('Could not check who is waiting.', 'इंतज़ार कौन कर रहा है, यह नहीं देख पाए।'),

    clientsDoingTitle: hi ? 'आपके ग्राहक कैसे हैं' : copy.clients.segmentsTitle.replace('{noun}', nounInSentence(clientsWord)),
    clientsDoingHint: hi ? 'किसी एक पर टैप करें' : copy.clients.segmentsHint,
    neverVisited: (n: number, pct: number) =>
      hi ? `${n} (${pct}%) ग्राहक अभी तक नहीं आए, इसलिए वे किसी में नहीं हैं` : copy.clients.neverVisited(n, pct),
    segments: hi ? segmentsHi : copy.clients.segments,

    bookingsToday: S(`${labels.appointments ?? 'Bookings'} today`, 'आज की बुकिंग'),
    bookingsTomorrow: S(`Tomorrow's ${bookingsWord}`, 'कल की बुकिंग'),
    viewAll: S('View all', 'सभी देखें'),
    nothingToday: S('Nothing booked today yet.', 'आज अभी कोई बुकिंग नहीं।'),
    nothingTomorrow: S('Nothing booked for tomorrow yet.', 'कल के लिए अभी कोई बुकिंग नहीं।'),

    status: {
      completed: S('Done', 'पूरा हुआ'),
      inService: S('Getting service', 'सेवा चल रही है'),
      late: (min: number) => S(`${min} min late`, `${min} मिनट देर`),
      later: S('Coming later', 'बाद में आएँगे'),
      cancelled: S('Cancelled', 'रद्द'),
      noShow: S("Didn't come", 'नहीं आए'),
      needsAnswer: S('Not marked', 'दर्ज नहीं'),
    },

    dayClosed: (time: string) => S(`Day closed at ${time}`, `दुकान ${time} बजे बंद हुई`),
    dayClosedSub: S('Tap to see the full day summary', 'पूरा हिसाब देखने के लिए टैप करें'),
    closedToday: S('Closed today', 'आज बंद है'),
    daySummary: S('Day summary', 'दिन का हिसाब'),
    todaysSummary: S("Today's summary", 'आज का पूरा हिसाब'),
    moneyTaken: S('Money today', 'आज मिला पैसा'),
    // Owner, 2026-11-06 — the day report's line for bills that took less than their price. Plain words: not
    // "discounts" (a word for an offer the owner chose) and not "giveaway" — it says what the till did.
    // Owner, 2026-11-06 — the notes that should be in the till (CashDrawer.tsx). Plain words: "drawer" is the thing on the counter.
    cashInDrawer: S('Cash in drawer', 'गल्ले में कैश'),
    cashInDrawerSub: S('Cash taken today, less cash handed back or paid out', 'आज लिया गया कैश, घटा लौटाया या दिया गया कैश'),
    cashTaken: S('Cash taken', 'कैश लिया'),
    cashHandedBack: S('Cash handed back', 'कैश लौटाया'),
    // D23 (fix pass) — cash paid to a supplier today came out of the same drawer.
    cashPaidSuppliers: S('Cash paid to suppliers', 'सप्लायर को कैश दिया'),
    cashLeft: S('Should be in the drawer', 'गल्ले में होना चाहिए'),
    chargedBelow: S('Charged below price', 'दाम से कम लिया'),
    chargedBelowSub: S('Bills that took less than the price today', 'आज जिन बिलों में दाम से कम लिया गया'),
    billCount: (n: number) => S(n === 1 ? '1 bill' : `${n} bills`, `${n} बिल`),
    done: S('done', 'पूरे हुए'),
    notDone: S('still to do', 'बाकी हैं'),
    /*
     * Jira GRW-450 — the all-branches summary's own section. Plain words, as everywhere on this screen: the
     * owner reading it at closing time wants "what did each shop do", not "branch performance breakdown".
     */
    eachBranch: S('Each branch today', 'आज हर ब्रांच'),
    eachBranchSub: S('Tap a branch to see its full day', 'पूरा दिन देखने के लिए ब्रांच पर टैप करें'),
    backToAll: S('All branches', 'सभी ब्रांच'),
    staffToday: S('Staff today', 'आज का स्टाफ़'),
    staffTodaySub: S('Work and money for each person', 'हर व्यक्ति का काम और पैसा'),
    staffBookings: (n: number) => `${n} ${bookingWord(n)}`,
    nobodyWorked: S('No work done yet today.', 'आज अभी कोई काम नहीं हुआ।'),
    // The staff list is each person's own services; this row is what the day's bills took for products, so the rows add up.
    productsRow: S('Products sold', 'बिके हुए प्रोडक्ट्स'),
    close: S('Close', 'बंद करें'),
    // Day summary — clients (Jira GRW-222). Plain words on purpose: the owner's
    // rule is that the people reading this may not be confident readers, so
    // "First time" not "New", "Booked again" not "Booked next visit"
    // (12-conventions.md, rule 12). "Today's summary", "Served" and "Returned
    // clients" are the owner's own choice of words, kept on review.
    clientsToday: S(`${clientsWord} today`, 'आज के ग्राहक'),
    clientsTodaySub: S('Who came today', 'आज कौन आया'),
    served: S('Served', 'सेवा दी'),
    newToday: S('First time', 'पहली बार'),
    cameBackToday: S('Returned clients', 'दोबारा आए ग्राहक'),
    bookedNext: S('Booked again', 'फिर से बुक किया'),
    didntCome: S("Didn't come", 'नहीं आए'),
    walkedOut: S('Left without service', 'बिना सेवा चले गए'),
    newTodayList: S('First time today', 'आज पहली बार'),
    callThem: S("Didn't come — call them", 'नहीं आए — फ़ोन करें'),
    topClients: S('Paid the most today', 'आज सबसे ज़्यादा पैसा दिया'),
    nobodyNew: S('Nobody new today.', 'आज कोई नया नहीं।'),
    everyoneCame: S('Everyone came.', 'सभी आए।'),
    noSpendYet: S('Nobody has paid yet.', 'अभी तक किसी ने पैसा नहीं दिया।'),
    viaWhatsApp: (n: number) => S(`${n} booked on WhatsApp`, `${n} WhatsApp से बुक`),
    atCounter: (n: number) => S(`${n} booked at the shop`, `${n} दुकान पर बुक`),
    tomorrowCount: (n: number) => S(`${n} coming tomorrow`, `कल ${n} आएँगे`),
    unnamed: S('No name', 'बिना नाम'),

    // Front desk
    walkInNow: S('Walk-in — customer here now', 'ग्राहक आया है — अभी'),
    walkInShort: S('Walk-in', 'ग्राहक आया'),
    newAppointment: S('New appointment', 'नई बुकिंग'),
    newAppointmentSub: S('Book for a later time', 'बाद के समय के लिए'),
    hereNow: S('Here now', 'अभी यहाँ'),
    beingServed: (n: number) => S(`${n} being served`, `${n} की सेवा चल रही है`),
    nobodyHere: S('Nobody is in right now.', 'अभी कोई नहीं है।'),
    laterToday: S('Later today', 'आज बाद में'),
    nothingLater: S('Nothing else booked today.', 'आज और कोई बुकिंग नहीं।'),
    started: (time: string) => S(`Started ${time}`, `${time} पर शुरू`),
    booked: (time: string) => S(`Booked ${time}`, `${time} की बुकिंग`),
    comingAt: (time: string) => S(`Coming at ${time}`, `${time} पर आएँगे`),
    nextHour: (n: number) => S(`Next hour (${n})`, `अगला घंटा (${n})`),
    laterTodayTab: (n: number) => S(`Later today (${n})`, `आज बाद में (${n})`),
    notMarkedTab: (n: number) => S(`Not marked (${n})`, `दर्ज नहीं (${n})`),
    upcomingTitle: S('Coming up', 'आने वाले'),
    inMinShort: (min: number) => S(`in ${min} min`, `${min} मिनट में`),
    atTime: (time: string) => S(`at ${time}`, `${time} पर`),
    endedAt: (time: string) => S(`ended ${time}`, `${time} पर खत्म`),
    open: S('Open', 'खोलें'),
    nothingNextHour: S('Nobody is due in the next hour.', 'अगले घंटे में कोई नहीं आ रहा।'),
    nothingNotMarked: S('Every visit so far has been marked.', 'अब तक के सभी दर्ज हो गए।'),
    // Jira GRW-222 — the walk-in queue and the salon floor (the design's wording).
    waitingTab: (n: number) => S(`Waiting (${n})`, `इंतज़ार (${n})`),
    doneTodayTab: (n: number) => S(`Done today (${n})`, `आज पूरे (${n})`),
    waitingQueue: S('Waiting queue', 'इंतज़ार की लाइन'),
    /*
     * Jira GRW-481 — a raw minute count stops being a duration somewhere around
     * the hour mark. "Waiting 618 min" is ten and a half hours, and nobody reads
     * it as that; they read it as a number that is large. Past 60 minutes this
     * says hours and minutes, and past four hours the caller stops asking for a
     * duration at all and shows the time the client actually walked in, which is
     * the thing a receptionist can act on.
     */
    waitingMin: (min: number) => {
      if (min < 60) return S(`Waiting ${min} min`, `${min} मिनट इंतज़ार`);
      const h = Math.floor(min / 60);
      const m = min % 60;
      return m === 0 ? S(`Waiting ${h}h`, `${h} घंटे इंतज़ार`) : S(`Waiting ${h}h ${m}m`, `${h} घंटे ${m} मिनट इंतज़ार`);
    },
    waitingSince: (time: string) => S(`Waiting since ${time}`, `${time} से इंतज़ार`),
    /*
     * Jira GRW-541 · GRW-548 — when a token in the Waiting column arrived, on its pill: "Since 2:57 pm". No word
     * "Waiting" (the column is headed that); the stopwatch icon is drawn beside it.
     */
    sinceTime: (time: string) => S(`Since ${time}`, `${time} से`),
    waitingOver10: S('Waiting over 10 min', '10 मिनट से ज़्यादा इंतज़ार'),
    giveToStaff: S('Give to staff', 'स्टाफ़ को दें'),
    giveTitle: (name: string) => S(`Give ${name} to…`, `${name} को किसे दें…`),
    free: S('Free', 'खाली'),
    busyWith: (client: string, min: number) => S(`Busy · ${client} · ${min} min`, `व्यस्त · ${client} · ${min} मिनट`),
    theyLeft: S('Client left', 'ग्राहक चले गए'),
    // Jira GRW-284 — a token issued by name alone.
    whatHaving: S('Select services', 'सेवा चुनें'),
    // The give sheet's second step (Jira-less, owner 2026-10-05): back to the stylists, the two groups, and the one button.
    changeStylist: S('Change stylist', 'स्टाइलिस्ट बदलें'),
    packagesLabel: S('Packages', 'पैकेज'),
    servicesLabel: S('Services', 'सेवाएँ'),
    giveToName: (name: string) => S(`Give to ${name}`, `${name} को दें`),
    pickServiceFirst: S('Pick what they are having first.', 'पहले सेवा चुनें।'),
    // Jira GRW-451 — a branch with nothing on its menu. Without this the picker was simply blank, and every
    // stylist tap answered "Pick what they are having first" with nothing there to pick.
    loadingServicesHere: S('Loading…', 'लोड हो रहा है…'),
    noServicesHere: S('This branch has no services yet. Add some on the Services screen, then give this token.', 'इस ब्रांच में अभी कोई सेवा नहीं है। पहले सेवा स्क्रीन पर सेवाएँ जोड़ें, फिर यह टोकन दें।'),
    stillBusy: (stylist: string) => S(`${stylist} still busy`, `${stylist} अभी व्यस्त`),
    longerThanBooked: S('Longer than booked', 'समय से ज़्यादा'),
    nobodyWaiting: S('Nobody is waiting.', 'कोई इंतज़ार में नहीं।'),
    nothingDone: S('Nothing finished yet today.', 'आज अभी कुछ पूरा नहीं हुआ।'),
    couldNotGive: S('That did not save. Try again.', 'सेव नहीं हुआ। फिर से कोशिश करें।'),
    addCustomer: S('Add customer', 'ग्राहक जोड़ें'),
    recordPayment: S('Record payment', 'पेमेंट दर्ज करें'),
    findCustomer: S('Find customer', 'ग्राहक खोजें'),

    // Stylist
    currentCustomer: S('Current customer', 'अभी का ग्राहक'),
    nextCustomer: S('Next customer', 'अगला ग्राहक'),
    todaysWork: S("Today's work", 'आज का काम'),
    startedFor: (time: string, min: number) => S(`Started ${time} · ${min} min so far`, `${time} पर शुरू · ${min} मिनट से`),
    inMin: (time: string, min: number) => S(`${time} (in ${min} min)`, `${time} (${min} मिनट में)`),
    nobodyInChair: S('Nobody with you right now.', 'अभी आपके पास कोई नहीं।'),
    noNextCustomer: S('No one else booked today.', 'आज और कोई बुकिंग नहीं।'),
    breakTime: S('Break', 'ब्रेक'),
    viewDetails: S('View details', 'पूरा देखें'),
    view: S('View', 'देखें'),
    myAttendance: S('My attendance', 'मेरी हाज़िरी'),
    thisMonthWord: S('This month', 'इस महीने'),
    present: S('Present', 'आए'),
    leave: S('Leave', 'छुट्टी'),
    off: S('Off', 'बंद'),
    absent: S('Absent', 'नहीं आए'),
    // Vertical-neutral on purpose (no 'salon' literal): the design said 'Your salon marks this'.
    attendanceNote: S('Filled in for you, not by you', 'यह आपके लिए भरा जाता है'),
    myMoneyToday: S('My money today', 'आज मेरा पैसा'),

    retry: S('Try again', 'फिर से कोशिश करें'),

    /**
     * Jira GRW-609 — a shop's Home. The noun for an order is the vertical's (`labels.order`/`orders`) in English and the
     * generic Hindi word otherwise, like every other noun here (Jira GRW-315).
     */
    shop: {
      takings: S('Total sales', 'कुल बिक्री'),
      today: S('Today', 'आज'),
      yesterday: S('Yesterday', 'कल'),
      /** "1 order", "11 orders" — the singular and the plural are the vertical's own words. */
      orderCount: (n: number) => (hi ? `${n} ऑर्डर` : `${n} ${nounInSentence(n === 1 ? (labels.order ?? 'Order') : (labels.orders ?? 'Orders'))}`),
      /** The noun alone, for a hero that prints the number itself — `bookingWord`'s shape, for a shop. */
      orderWord: (n: number) => (hi ? 'ऑर्डर' : nounInSentence(n === 1 ? (labels.order ?? 'Order') : (labels.orders ?? 'Orders'))),
      /*
       * The end-of-day sheet, for a business with no diary. Plain words, like the rest of this screen: an owner
       * cashing up wants "where the orders came from" and "what sold", not "channel mix" and "best sellers".
       */
      whereFrom: S('Where the orders came from', 'ऑर्डर कहाँ से आए'),
      /* The hero is what was PAID; these are what was billed. Two different numbers under one heading is how
         an owner is left to work out why they do not add up. */
      whereFromSub: S('Billed, before any app’s fee', 'बिल की रकम, ऐप की फ़ीस काटने से पहले'),
      whatSold: S('What sold', 'क्या बिका'),
      whatSoldSub: S('Your five biggest today', 'आज के आपके पाँच सबसे बड़े'),
      nothingSold: S('Nothing sold today', 'आज कुछ नहीं बिका'),
      ordersTitle: S(labels.orders ?? 'Orders', 'ऑर्डर'),
      queueTitle: S('Queue', 'कतार'),
      /** Owner, 2026-11-17 — with Table orders on, the Queue holds only takeaway and delivery: Pickup, as on the till. */
      pickupTitle: S('Pickup', 'पिकअप'),
      tablesTitle: S('Tables', 'टेबल'),
      /** Emerald v2 — the laptop Home's header buttons and its new cards. */
      newOrderAction: S('New order', 'नया ऑर्डर'),
      cameInToday: S('came in today', 'आज आए'),
      /** Emerald v3 — the KPI tiles' second lines. */
      ordersNote: (done: number, waiting: number) => S(`${done} done · ${waiting} in queue`, `${done} पूरे · ${waiting} कतार में`),
      toSendNote: (n: number) => S(`${n} to send`, `${n} भेजने हैं`),
      newThisMonthNote: (n: number) => S(`${n} new this month`, `इस महीने ${n} नए`),
      salesThisWeek: S('Sales this week', 'इस हफ़्ते की बिक्री'),
      salesThisMonth: S('Sales this month', 'इस महीने की बिक्री'),
      paidToday: S('Payments today', 'आज के भुगतान'),
      /** Owner, 2026-11-26 — the salon's laptop payments card follows the Today / Week / Month switch, like the bars beside it. */
      paidThisWeek: S('Payments this week', 'इस हफ़्ते के भुगतान'),
      paidThisMonth: S('Payments this month', 'इस महीने के भुगतान'),
      salesLast7: S('Sales, last 7 days', 'बिक्री, पिछले 7 दिन'),
      paidLast7: S('Payments, last 7 days', 'भुगतान, पिछले 7 दिन'),
      waitingNow: S('waiting now', 'अभी इंतज़ार में'),
      topSellersTitle: S('Top sellers', 'सबसे ज़्यादा बिके'),
      openQueue: S('Open queue', 'कतार खोलें'),
      inQueueNow: S('in queue', 'कतार में'),
      noQueueNow: S('No orders waiting in queue', 'कतार में कोई ऑर्डर नहीं'),
      /** Owner, 2026-11-17 — the same card with Table orders on, where it holds only takeaway and delivery: Pickup. */
      openPickup: S('Open Pickup', 'पिकअप खोलें'),
      inPickupNow: S('waiting for pickup', 'पिकअप के इंतज़ार में'),
      noPickupNow: S('No orders waiting for pickup', 'पिकअप के लिए कोई ऑर्डर नहीं'),
      ordersNotePickup: (done: number, waiting: number) => S(`${done} done · ${waiting} for pickup`, `${done} पूरे · ${waiting} पिकअप के लिए`),
      completedToday: S('Completed today', 'आज पूरे हुए'),
      viewOrders: S('View all', 'सभी देखें'),
      noOrdersTitle: S('No orders yet', 'अभी कोई ऑर्डर नहीं'),
      noOrdersBody: S('Your first sale will show up here.', 'आपकी पहली बिक्री यहाँ दिखेगी।'),
      /** Nothing can be sold from a shelf nobody has counted (a count of zero cannot be sold), so the first step is the count. */
      countFirst: S('Count your stock first, then ring up your first sale.', 'पहले अपना स्टॉक गिनें, फिर पहली बिक्री करें।'),
      takeOrder: S('Take an order', 'ऑर्डर लें'),
      // Jira GRW-619 — the owner's way in for the order report downloaded from a marketplace.
      importOrders: S('Import orders', 'ऑर्डर इम्पोर्ट करें'),
      noOrdersToday: S('No orders today yet.', 'आज अभी कोई ऑर्डर नहीं।'),
      /** Jira GRW-614 — the work waiting, which opens the Orders list already filtered to it. */
      toSend: (n: number) => S(`${n} to send`, `${n} भेजने हैं`),
      notCounted: S("You haven't counted your stock yet.", 'आपने अभी स्टॉक की गिनती नहीं की है।'),
      countStock: S('Count your stock', 'स्टॉक गिनें'),
      left: (n: number) => (n <= 0 ? S('None left', 'ख़त्म') : S(`${n} left`, `${n} बचे`)),
      sizeWord: (size: string) => S(`size ${size}`, `साइज़ ${size}`),
      todaysTakings: S("Today's sales", 'आज की बिक्री'),
      yesterdaysTakings: S("Yesterday's sales", 'कल की बिक्री'),
      ordersTodayLabel: S('Orders today', 'आज के ऑर्डर'),
      waitingToSendLabel: S('Waiting to send', 'भेजने बाकी'),
      allSentSub: S('Nothing waiting to ship', 'भेजने के लिए कुछ बाकी नहीं'),
      needsDispatchSub: S('Ready to pack and send', 'पैक करके भेजने के लिए तैयार'),
      lowStockLabel: S('Low stock sizes', 'कम स्टॉक वाले साइज़'),
      sizesLowSub: (n: number) => (n === 0 ? S('All sizes well stocked', 'सभी साइज़ पर्याप्त हैं') : S(`${n} sizes running low`, `${n} साइज़ कम हो रहे हैं`)),
      whatSellsLink: S('Top sellers', 'सबसे ज़्यादा बिकने वाले'),
      channelsLink: S('Sales by channel', 'चैनल के हिसाब से बिक्री'),
      stockReportLink: S('Stock report', 'स्टॉक रिपोर्ट'),
      range7d: S('Last 7 days', 'पिछले 7 दिन'),
      rangeMonth: S('This month', 'इस महीने'),
      range90d: S('Last 3 months', 'पिछले 3 महीने'),
      rangeLabel: S('Show figures for', 'इसके आँकड़े दिखाएँ'),
      counterChannel: S('Counter', 'काउंटर'),
      flipkartChannel: S('Flipkart', 'फ़्लिपकार्ट'),
      amazonChannel: S('Amazon', 'अमेज़न'),
      swiggyChannel: S('Swiggy', 'स्विगी'),
      zomatoChannel: S('Zomato', 'ज़ोमैटो'),
      /** Owner, 2026-10-24 — a business that ships nothing (a kitchen): what its Orders card says instead of "Nothing waiting to ship". */
      ordersInPeriod: S('Orders in this period', 'इस अवधि के ऑर्डर'),
      noReturnsYet: S('Nothing has come back.', 'कुछ भी वापस नहीं आया।'),
      returnsToCheck: (n: number) => S(`${n} came back. Open Returns to see them.`, `${n} वापस आए। देखने के लिए वापसी खोलें।`),
      toSendShort: S('To send', 'भेजने हैं'),
      returnedShort: S('Returned', 'वापस आए'),
      completedShort: S('Completed', 'पूरे हुए'),
      avgBillShort: S('Avg bill', 'औसत बिल'),
      dishesSoldShort: S('Dishes sold', 'बिके पकवान'),
      todaySummaryTitle: S("Today's orders", 'आज के ऑर्डर'),
      unitsSoldTitle: S('Units sold', 'बिकी हुई यूनिट'),
      dishesSoldTitle: S('Dishes sold', 'बिके हुए पकवान'),
      acrossSizes: (revenue: string, sizes: number) => S(`${revenue} across ${sizes} sizes`, `${sizes} साइज़ में ${revenue}`),
      // The Sales card beside it already carries the money, so the units card says only how many sizes sold.
      acrossSizesOnly: (sizes: number) => S(`across ${sizes} ${sizes === 1 ? 'size' : 'sizes'}`, `${sizes} साइज़ में`),
      // Owner, 2026-10-24 — a kitchen sells dishes, not sizes.
      acrossItems: (revenue: string, items: number) => S(`${revenue} from ${items} ${items === 1 ? 'item' : 'items'}`, `${items} चीज़ों से ${revenue}`),
      acrossDishes: (revenue: string, dishes: number) => S(`${revenue} across ${dishes} ${dishes === 1 ? 'dish' : 'dishes'}`, `${dishes} पकवानों में ${revenue}`),
      topSellerLabel: S('Top seller', 'सबसे ज़्यादा बिका'),
      topDishLabel: S('Top dish', 'सबसे ज़्यादा बिका'),
      ordersInPeriodSub: S('Completed orders in period', 'इस अवधि में पूरे हुए ऑर्डर'),
      noReturnsSub: S('No returned orders in this period.', 'इस अवधि में कोई ऑर्डर वापस नहीं आया।'),
      returnsRecordedSub: (n: number) => S(`${n} ${n === 1 ? 'order was' : 'orders were'} returned in this period.`, `इस अवधि में ${n} ऑर्डर वापस आए।`),
      dailyAvgLabel: S('Daily avg', 'रोज़ का औसत'),
      peakDayLabel: S('Best day', 'सबसे अच्छा दिन'),
      liveTodayLabel: S('Live today', 'आज अब तक'),
      netBilledLabel: S('Net billed', 'कुल बिल'),
      itemsPerOrder: (n: string) => S(`${n} items / order`, `${n} सामान / ऑर्डर`),
      stockWorthTitle: S('Stock at cost price', 'लागत दाम पर स्टॉक'),
      stylesAndSizes: (styles: number, sizes: number) => S(`${styles} styles · ${sizes} sizes`, `${styles} डिज़ाइन · ${sizes} साइज़`),
      onShelfShort: S('On shelf', 'दुकान में'),
      lowStockShort: S('Low stock', 'कम स्टॉक'),
      /** Emerald v3 — a shop's dark card on the laptop Home. */
      runningOutTitle: S('Running out', 'ख़त्म हो रहा है'),
      outOfStockShort: S('None left', 'बिल्कुल नहीं बचा'),
      salesTrendTitle: S('Sales trend', 'बिक्री का रुझान'),
      noSalesInRange: S('No sales recorded in this period yet.', 'इस अवधि में अभी कोई बिक्री दर्ज नहीं हुई।'),
      avgOrderShort: (amt: string) => S(`avg ${amt}`, `औसत ${amt}`),
      quickActionsTitle: S('Quick actions', 'तुरंत काम'),
      // Restaurant QA 2026-10-24 — the shop's own word for who buys: "Add guest" at a restaurant.
      addCustomerAction: S(`Add ${nounInSentence(labels.customer ?? 'Customer')}`, 'ग्राहक जोड़ें'),
      ordersAttentionTitle: S('Orders needing attention', 'ध्यान देने वाले ऑर्डर'),
      cameBackLabel: S('Returns', 'वापसी'),
      returnsTodayLabel: S('Returns today', 'आज की वापसी'),
      // Jira GRW-785 (FR-04) — an online order took units past their date (never refused): how many, in the last 7 days.
      expiredOnlineLabel: S('Expired items sent on online orders (7 days)', 'ऑनलाइन ऑर्डर में गया एक्सपायर सामान (7 दिन)'),
      // Fix pass — and the laptop's Needs attention card says how many under it: "3 items on 2 orders".
      expiredOnlineSub: (units: number, orders: number) =>
        S(`${units === 1 ? '1 item' : `${units} items`} on ${orders === 1 ? '1 order' : `${orders} orders`}`, `${orders} ऑर्डर में ${units} सामान`),
      // Jira GRW-786 (FR-02) — dated stock going off within its warning window, and stock past its date. Plain words, never "Near expiry".
      goingOffSoonLabel: S('Going off soon', 'जल्द ख़राब होगा'),
      goingOffSoonAtCost: (amount: string) => S(`Going off soon · ${amount} at cost`, `जल्द ख़राब होगा · लागत ${amount}`),
      expiredStockLabel: S('Expired', 'एक्सपायर'),
      // The laptop's Needs attention card says the count under the title: "3 batches · ₹1,240 at cost".
      expiryBatchesSub: (n: number, amount?: string) =>
        n === 1
          ? S(`1 batch${amount ? ` · ${amount} at cost` : ''}`, `1 बैच${amount ? ` · लागत ${amount}` : ''}`)
          : S(`${n} batches${amount ? ` · ${amount} at cost` : ''}`, `${n} बैच${amount ? ` · लागत ${amount}` : ''}`),
      allOrdersDispatched: S('Every order has been packed and sent.', 'सभी ऑर्डर पैक करके भेजे जा चुके हैं।'),
      stockAttentionTitle: S('Stock needing attention', 'ध्यान देने वाला स्टॉक'),
      outOfStockChip: S('Out of stock', 'स्टॉक ख़त्म'),
      runningLowChip: S('Running low', 'कम हो रहा है'),
      soldCountPill: (n: number) => S(`${n} sold`, `${n} बिके`),
      recentOrdersTitle: S('Recent orders', 'हाल के ऑर्डर'),
      // Jira GRW-745 — how an order was eaten, on Home's Recent orders and its filter.
      dineIn: S('Dine-in', 'यहीं खाना'),
      takeaway: S('Takeaway', 'पैक करके'),
      delivery: S('Delivery', 'डिलीवरी'),
      allTypes: S('All', 'सभी'),
      recentTypeLabel: S('Show orders by how they were eaten', 'ऑर्डर कैसे खाया गया, उससे दिखाएँ'),
      /**
       * QA 2026-11-21 — a type chip with nothing in the latest orders said "Your first sale will show up here.", untrue at
       * a place already selling. It names the type instead; "All" with nothing keeps the first-sale words.
       */
      noTypeOrders: {
        dine_in: S('No dine-in orders recently.', 'हाल में यहीं खाने वाला कोई ऑर्डर नहीं।'),
        takeaway: S('No takeaway orders recently.', 'हाल में पैक करके ले जाने वाला कोई ऑर्डर नहीं।'),
        delivery: S('No delivery orders recently.', 'हाल में कोई डिलीवरी ऑर्डर नहीं।'),
      },
      /** Owner, 2026-11-13 — the phone's Customers card: who came in today, and the month's new faces. */
      customersTitle: S(clientsWord, 'ग्राहक'),
      customersTodayLabel: S('Came in today', 'आज आए'),
      newThisMonthLabel: S('New this month', 'इस महीने नए'),
      /** Owner, 2026-11-13 — the phone's Needs attention rows, one door each. */
      reorderListLabel: S('To buy', 'ख़रीदना है'),
      colWhen: S('When', 'कब'),
      colCustomer: S(labels.customer ?? 'Customer', 'ग्राहक'),
      colChannel: S('Channel', 'चैनल'),
      colItems: S('Items', 'सामान'),
      colAmount: S('Amount', 'राशि'),
      colStatus: S('Status', 'स्थिति'),
      colActions: S('Actions', 'कार्रवाई'),
      itemCountShort: (n: number) => (n === 1 ? S('1 item', '1 सामान') : S(`${n} items`, `${n} सामान`)),
      // QA 2026-11-14, F14 — an order everything on which came back.
      itemsAllBackShort: (n: number) => (n === 1 ? S('1 item · all came back', '1 सामान · सब वापस आया') : S(`${n} items · all came back`, `${n} सामान · सब वापस आया`)),
      // Owner, 2026-11-23 — a bill with nobody on it says what Orders says: no name (there is no Walk-in guest any more).
      noNameCustomer: S('No name', 'नाम नहीं'),
      stateDone: S('Done', 'पूरा हुआ'),
      stateNew: S('New', 'नया'),
      statePacked: S('Packed', 'पैक किया'),
      stateSent: S('Sent', 'भेजा गया'),
      stateDelivered: S('Delivered', 'पहुँच गया'),
      stateCancelled: S('Cancelled', 'रद्द'),
      stateReturned: S('Returned', 'वापस आया'),
      openOrderAction: S('View', 'देखें'),

      /* ---- Jira GRW-643 — the phone Home's own period filter and the figures it moves ---- */
      /** The four windows the phone offers. "This week" is the calendar week to date, Monday first — `homeWindow`'s meaning of the word. */
      periodToday: S('Today', 'आज'),
      periodYesterday: S('Yesterday', 'कल'),
      periodWeek: S('This week', 'इस हफ़्ते'),
      periodMonth: S('This month', 'इस महीने'),
      periodLabel: S('Show sales for', 'इसकी बिक्री दिखाएँ'),
      /** The comparison the API returns, drawn only when it has a period to compare against. */
      vsPrevious: S('vs. previous', 'पिछले की तुलना में'),
      /**
       * The orders in this window that came back in full, shown BESIDE the count rather than folded
       * into it. `by-channel` counts what was billed, and an order returned in full was not; the Orders
       * card below counts every order taken. Both are right, and without this line they read as two
       * answers to one question — "2 orders" above "3 Today". Said out loud, they add up.
       */
      // QA 13 Nov 2026, bug 12 — one word for one thing: the card below says "Returns" and the screen it opens is Returns.
      cameBack: (n: number) => (n === 1 ? S('1 return', '1 वापसी') : S(`${n} returns`, `${n} वापसी`)),
      /** The hero's top-seller pill once the window has one; it falls back to `whatSellsLink` before then. */
      topSellerPill: (name: string) => S(`Top: ${name}`, `सबसे ज़्यादा: ${name}`),
      noSalesYet: S('No sales in this period yet.', 'इस अवधि में अभी कोई बिक्री नहीं।'),
      /** Owner, 2026-11-28 — money given back today at the counter, whichever day the bill was from. */
      refundedToday: (amount: string) => S(`Refunded today ${amount}`, `आज वापस दिया ${amount}`),
      /** A shop's shelf holds products, not "menu items" (the kitchen's word). */
      productsLowSub: (n: number) => (n === 1 ? S('1 product is running low', '1 सामान कम हो रहा है') : S(`${n} products are running low`, `${n} सामान कम हो रहे हैं`)),
      /** The same for products with none left at all. */
      productsOutSub: (n: number) => (n === 1 ? S('1 product has none left', '1 सामान बिल्कुल नहीं बचा') : S(`${n} products have none left`, `${n} सामान बिल्कुल नहीं बचे`)),
      loadingFigures: S('Loading…', 'लोड हो रहा है…'),
      vsYesterday: S('vs. yesterday', 'कल की तुलना में'),
      /** Retail hardening 2026-11-28 — today so far against yesterday up to the same time, not the whole of yesterday. */
      vsThisTimeYesterday: S('vs. this time yesterday', 'कल इसी समय की तुलना में'),
      /** The same for a week or month still running: against the period before up to the same point. */
      vsSamePointBefore: S('vs. the same point last time', 'पिछली बार इसी समय की तुलना में'),
      whatWouldYouLikeToDo: S('What would you like to do?', 'आप क्या करना चाहेंगे?'),
      viewOrdersAction: S('View orders', 'ऑर्डर देखें'),
      manageMenuAction: S('Manage menu', 'मेन्यू संभालें'),
      // QA 13 Nov 2026, bug 14 — the business's own word: a restaurant's nav says Guests, and so does this tile.
      customersCardTitle: S(clientsWord, 'ग्राहक'),
      needsAttentionTitle: S('Needs attention', 'ध्यान दें'),
      attentionItemsBadge: (n: number) => (n === 1 ? S('1 item', '1 बात') : S(`${n} items`, `${n} बातें`)),
      menuItemsLowSub: (n: number) =>
        n === 1 ? S('1 menu item is running low', '1 मेन्यू आइटम कम हो रहा है') : S(`${n} menu items are running low`, `${n} मेन्यू आइटम कम हो रहे हैं`),
      pendingOrdersTitle: S('Pending orders', 'लंबित ऑर्डर'),
      /** An order rung up and kept in the queue, not yet paid. */
      pendingPaymentSub: (n: number) =>
        n === 1
          ? S('1 order is waiting for payment', '1 ऑर्डर का भुगतान बाकी है')
          : S(`${n} orders are waiting for payment`, `${n} ऑर्डर का भुगतान बाकी है`),
      paymentPendingState: S('Payment pending', 'भुगतान बाकी'),
      nothingNeedsYou: S('Nothing needs you right now', 'अभी आपको कुछ नहीं करना है'),
      minAgo: (n: number) => S(`${n} min ago`, `${n} मिनट पहले`),
      // Jira GRW-809 (Q13)
      hourAgo: (n: number) => S(n === 1 ? '1 hour ago' : `${n} hours ago`, `${n} घंटे पहले`),
      dayAgo: (n: number) => S(n === 1 ? '1 day ago' : `${n} days ago`, `${n} दिन पहले`),
      statePreparing: S('Preparing', 'तैयार हो रहा है'),
      kitchenSub: (name: string) => S(`Here’s how ${name} is doing today.`, `यहाँ देखें आज ${name} कैसा चल रहा है।`),
    },
    couldNotLoad: S('Could not load this. Check your connection and try again.', 'यह लोड नहीं हुआ। इंटरनेट देखें और फिर से कोशिश करें।'),

    nav: {
      home: S('Home', 'होम'),
      bookings: hi ? 'बुकिंग' : (labels.appointments ?? copy.nav.appointments),
      sales: S('Sales', 'बिक्री'),
      /** The till as a tab: sell, print the GST receipt, take a product back. "POS" is the word shop owners already say. */
      pos: S('POS', 'पीओएस'),
      /** Jira GRW-608 — the shop's two screens. The vertical's own word in English; Hindi uses the generic one (Jira GRW-315). */
      orders: hi ? 'ऑर्डर' : (labels.orders ?? 'Orders'),
      /*
       * Jira GRW-679 (UX-05) — a restaurant's shelf is its Menu, in Hindi too. The rule above (Hindi uses the generic
       * word) put "स्टॉक" on a kitchen's tab while English said "Menu": a different thing, not a different word, since
       * a kitchen keeps no count. The vertical's word is still what decides; this is its Hindi, for the one word that
       * changes the meaning.
       */
      stock: hi ? (labels.stock === 'Menu' ? 'मेन्यू' : H(labels.stock, 'स्टॉक')) : (labels.stock ?? 'Stock'),
      /** Jira GRW-741 — the kitchen's raw materials, buying, suppliers, recipes and food cost, as one section (Petpooja's word). */
      inventory: S('Inventory', 'इन्वेंटरी'),
      schedule: S('My schedule', 'मेरा काम'),
      clients: hi ? H(labels.customers, 'ग्राहक') : (labels.customers ?? copy.nav.customers),
      staff: hi ? H(labels.providers, 'स्टाफ़') : (labels.providers ?? copy.nav.staff),
      services: hi ? H(labels.services, 'सेवाएँ') : (labels.services ?? copy.nav.services),
      offers: S(copy.nav.offers, 'ऑफर'),
      /** Jira GRW-438 — several services sold as one visit. "पैकेज" is the word a salon owner already uses. */
      packages: S('Packages', 'पैकेज'),
      products: S('Products', 'सामान'),
      /** Owner, 2026-10-15 — the sidebar's groups: what is sold, and the people who work there. */
      catalogue: S('Catalogue', 'कैटलॉग'),
      team: S('Team', 'टीम'),
      attendance: S('Attendance', 'हाज़िरी'),
      notifications: S('Notifications', 'सूचनाएं'),
      // Owner, 13 Nov 2026 — the bottom bar's word: "Notifications" was cut to "Notificati…" at 344px.
      notificationsShort: S('Alerts', 'सूचनाएं'),
      reports: S(copy.reports.navLabel, 'रिपोर्ट'),
      freeTimes: S(copy.nav.availability, 'खाली समय'),
      billing: S('Billing', 'बिल'),
      whatsapp: 'WhatsApp',
      settings: S(copy.nav.settings, 'सेटिंग'),
      more: S(copy.nav.more, 'और'),
      newBooking: S('New booking', 'नई बुकिंग'),
      signOut: S(copy.nav.signOut, 'लॉग आउट'),
      /** Emerald v2 — the laptop sidebar's two section labels. */
      sectionMain: S('Main', 'मुख्य'),
      sectionGeneral: S('General', 'सामान्य'),
      demo: S(copy.whatsapp.previewPill, 'डेमो'),
    },

    role: {
      owner: S('Owner', 'मालिक'),
      manager: S('Manager', 'मैनेजर'),
      receptionist: S('Front desk', 'रिसेप्शन'),
      staff: hi ? 'स्टाफ़' : (labels.provider ?? 'Stylist'),
    } as Record<string, string>,
  };
}

export type HomeCopy = ReturnType<typeof homeCopy>;
