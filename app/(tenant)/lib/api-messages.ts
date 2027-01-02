/**
 * Jira GRW-365 — the server's own sentences, in Hindi.
 *
 * The API writes its refusals in English (`detail`). Changing every one of ~290
 * of them into a code first would be a backend project; this is the cheap step
 * that already helps an owner: when the page is in Hindi and the sentence is one
 * we know, show the Hindi. Anything not listed shows the English exactly as
 * before — never a blank and never a wrong sentence.
 *
 * The key is the exact English sentence. That is deliberate and it is guarded:
 * `api-messages.test.ts` fails if a key no longer appears in `src/`, so
 * rewording a server sentence cannot silently orphan its translation.
 *
 * To add one: copy the English sentence from the API source, write its Hindi, and
 * run the test.
 */
export const API_MESSAGES_HI: Record<string, string> = {
  // Jira GRW-801 (FR-7) — said by the till itself, with no internet (`offline-money.ts`).
  'This coupon needs the internet. Bill without it, or try again later.': 'इस कूपन के लिए इंटरनेट चाहिए। इसके बिना बिल करें, या बाद में कोशिश करें।',
  // Jira GRW-729 — the UPI ID a printed bill's QR pays.
  'Type a UPI ID like shopname@okicici': 'UPI ID इस तरह लिखें: shopname@okicici',
  'Keep the name to 50 letters or fewer.': 'नाम 50 अक्षरों से ज़्यादा न रखें।',
  // ---- Jira GRW-72 — roles
  'This business has no roles to set up.': 'इस बिज़नेस में सेट करने के लिए कोई रोल नहीं है।',
  'Only the owner can change roles.': 'रोल सिर्फ़ मालिक बदल सकते हैं।',
  // Jira GRW-718 — Settings › Tables.
  'Only the owner can switch Table orders on or off.': 'टेबल ऑर्डर सिर्फ़ मालिक चालू या बंद कर सकते हैं।',
  // Jira GRW-719 — setting out tables.
  'Only the owner or a manager can set up tables.': 'टेबल सिर्फ़ मालिक या मैनेजर सेट कर सकते हैं।',
  'Table orders is off at this branch. The owner can switch it on in Settings › Tables.': 'इस ब्रांच में टेबल ऑर्डर बंद है। मालिक इसे सेटिंग › टेबल में चालू कर सकते हैं।',
  'That table or area is not at this branch.': 'यह टेबल या एरिया इस ब्रांच में नहीं है।',
  // Jira GRW-721 — a table's bill.
  'A table orders dishes at the table': 'टेबल पर सिर्फ़ डिश का ऑर्डर होता है',
  'Only the owner or a manager can take dishes off a table’s bill.': 'टेबल के बिल से डिश सिर्फ़ मालिक या मैनेजर हटा सकते हैं।',
  // Jira GRW-809 — a pickup order's cancel, its kept steps, and an app's order number.
  'This order is cooked. Only the owner, a manager or counter staff can cancel it.': 'यह ऑर्डर बन चुका है। इसे सिर्फ़ मालिक, मैनेजर या काउंटर स्टाफ़ रद्द कर सकते हैं।',
  'Say whether it was already cooked.': 'बताएँ कि यह पहले ही बन चुका था या नहीं।',
  'This order was not saved. See Needs checking.': 'यह ऑर्डर सेव नहीं हुआ। “जाँच बाकी” देखें।',
  'Enter the Swiggy order number (letters and digits, up to 40).': 'Swiggy ऑर्डर नंबर डालें (अक्षर और अंक, 40 तक)।',
  'Enter the Zomato order number (letters and digits, up to 40).': 'Zomato ऑर्डर नंबर डालें (अक्षर और अंक, 40 तक)।',
  // Owner, 2026-12-12 (loophole L1) — a number typed on a paid bill by someone who is not the owner or a manager.
  'Only the owner or a manager can save a number after payment.': 'पैसे मिलने के बाद नंबर सिर्फ़ मालिक या मैनेजर सहेज सकते हैं।',
  'This bill is already paid. Take a return instead.': 'इस बिल का भुगतान हो चुका है। इसकी जगह वापसी लें।',
  'Those dishes are not on this bill.': 'ये डिश इस बिल पर नहीं हैं।',
  // Jira GRW-747 — some of a dish taken off an unpaid order.
  'Say how many to take off': 'बताएँ कितनी हटानी हैं',
  'Take at least one off': 'कम से कम एक हटाएँ',
  'Pick one dish to take some of off': 'जिसमें से हटाना है, वह एक डिश चुनें',
  'That is more than there is of it': 'उतनी तो है ही नहीं',
  'This dish changed. Look again before taking any off.': 'यह डिश बदल गई है। हटाने से पहले फिर से देखें।',
  // Jira GRW-722
  'Pick a different table.': 'कोई दूसरी टेबल चुनें।',
  'Pick the table to move to': 'वह टेबल चुनें जहाँ ले जाना है',
  'Pick the table to join': 'वह टेबल चुनें जिससे जोड़ना है',
  // Jira GRW-714 — the kitchen screen
  'This business has no kitchen screen.': 'इस बिज़नेस में किचन स्क्रीन नहीं है।',
  'That branch is not yours.': 'यह ब्रांच आपकी नहीं है।',
  'Say Ready or Undo': 'तैयार या वापस चुनें',
  'It is too late to undo. Ask the counter.': 'अब वापस नहीं हो सकता। काउंटर से कहें।',
  'Dish not found': 'डिश नहीं मिली',
  'Say whether the dish is done': 'बताएँ कि डिश बन गई या नहीं',
  'Only the owner can change this.': 'इसे सिर्फ़ मालिक बदल सकते हैं।',
  'A kitchen card can be late after 1 to 240 minutes': 'किचन कार्ड 1 से 240 मिनट बाद देर वाला माना जा सकता है',
  // Jira GRW-712 — add-ons
  'That choice is not on this item': 'यह विकल्प इस आइटम में नहीं है',
  'This business has no add-ons': 'इस बिज़नेस में ऐड-ऑन नहीं हैं',
  'This business has no add-ons.': 'इस बिज़नेस में ऐड-ऑन नहीं हैं।',
  'Too many add-ons on one line': 'एक लाइन पर बहुत ज़्यादा ऐड-ऑन हैं',
  'Give the group a name': 'ग्रुप का नाम लिखें',
  'Keep the name to 60 characters': 'नाम 60 अक्षरों तक रखें',
  'Say whether one or many can be picked': 'बताएँ कि एक चुन सकते हैं या कई',
  'Say whether a choice must be made': 'बताएँ कि चुनना ज़रूरी है या नहीं',
  'Give each choice a name': 'हर विकल्प का नाम लिखें',
  'Keep a choice to 60 characters': 'विकल्प 60 अक्षरों तक रखें',
  'Give each choice a price (0 is allowed)': 'हर विकल्प का दाम लिखें (0 भी चलेगा)',
  'A price cannot be below ₹0': 'दाम ₹0 से कम नहीं हो सकता',
  'Add at least one choice': 'कम से कम एक विकल्प जोड़ें',
  'At most 30 choices in a group': 'एक ग्रुप में ज़्यादा से ज़्यादा 30 विकल्प',
  'There is already a group with that name.': 'इस नाम का ग्रुप पहले से है।',
  'The fewest picks cannot be more than the most, or more than there are choices': 'कम से कम चुनाव, ज़्यादा से ज़्यादा से अधिक या विकल्पों की गिनती से अधिक नहीं हो सकता',
  'That group is not on your menu.': 'यह ग्रुप आपके मेन्यू में नहीं है।',
  'Only the owner or a manager can change the menu.': 'मेन्यू सिर्फ़ मालिक या मैनेजर बदल सकते हैं।',
  'Pick one of your groups': 'अपना कोई ग्रुप चुनें',
  // Jira GRW-737 — kitchen stock.
  'Only the owner or a manager can change these stock items.': 'स्टॉक का यह सामान सिर्फ़ मालिक या मैनेजर बदल सकते हैं।',
  'That item is already in your stock.': 'यह सामान आपके स्टॉक में पहले से है।',
  'That item is not in your stock.': 'यह सामान आपके स्टॉक में नहीं है।',
  'Inventory is switched off. Ask the owner to switch it on first.': 'इन्वेंटरी बंद है। पहले मालिक से इसे चालू करवाएँ।',
  'This item has stock history; make a new item instead.': 'इस सामान का स्टॉक पहले चल चुका है; इसकी जगह नया सामान बनाएँ।',
  'Its opening count is already in. Use a stock count to change it.': 'इसकी शुरुआती गिनती पहले ही दर्ज है। बदलने के लिए स्टॉक गिनती करें।',
  // Jira GRW-743 — an item someone stated an amount for takes no opening count; an item is given a price once.
  'This item already has an amount. Use a count to change it.': 'इस सामान की मात्रा पहले से दर्ज है। बदलने के लिए गिनती करें।',
  'This item already has a price. A stock in changes it.': 'इस सामान की कीमत पहले से है। स्टॉक इन से यह बदलती है।',
  'Type a price like 240': 'कीमत लिखें, जैसे 240',
  'A price is at least ₹1': 'कीमत कम से कम ₹1 होनी चाहिए',
  'That item is not on your list.': 'यह आपकी सूची में नहीं है।',
  'Pick which size this recipe is for.': 'चुनें कि यह रेसिपी किस साइज़ की है।',
  'Pick one of its sizes.': 'इसका कोई एक साइज़ चुनें।',
  'One of those items is not in your stock any more.': 'इनमें से एक सामान अब आपके स्टॉक में नहीं है।',
  'Use stock items from the same branch.': 'उसी ब्रांच का सामान इस्तेमाल करें।',
  'This business does not count what it uses.': 'यह बिज़नेस अपने इस्तेमाल का सामान नहीं गिनता।',
  // Jira GRW-739 — kitchen stock, part 3: prices are money, and a report reads up to 3 months.
  'Only the owner or a manager can see what things cost.': 'चीज़ें कितने की पड़ीं, यह सिर्फ़ मालिक या मैनेजर देख सकते हैं।',
  'Pick up to 3 months': 'ज़्यादा से ज़्यादा 3 महीने चुनें',
  // Jira GRW-738 — suppliers, stock in, wastage and counts.
  'That supplier is already on your list.': 'यह सप्लायर आपकी सूची में पहले से है।',
  'That supplier is not on your list.': 'यह सप्लायर आपकी सूची में नहीं है।',
  'That stock in is not on your list.': 'यह स्टॉक-इन आपकी सूची में नहीं है।',
  'Pick one of your suppliers.': 'अपना कोई सप्लायर चुनें।',
  'That line is not on this stock in any more. Open it again.': 'यह लाइन अब इस स्टॉक-इन में नहीं है। इसे फिर से खोलें।',
  'Pick today or an earlier date.': 'आज की या पहले की तारीख़ चुनें।',
  'This bill was entered before.': 'यह बिल पहले दर्ज हो चुका है।',
  'That count is not on your list.': 'यह गिनती आपकी सूची में नहीं है।',
  'This count was already finished.': 'यह गिनती पहले ही पूरी हो चुकी है।',
  'Type at least one count before you finish.': 'पूरा करने से पहले कम से कम एक गिनती लिखें।',
  'Only the owner or a manager can record stock in.': 'स्टॉक-इन सिर्फ़ मालिक या मैनेजर दर्ज कर सकते हैं।',
  'Only the owner or a manager can finish a count.': 'गिनती सिर्फ़ मालिक या मैनेजर पूरी कर सकते हैं।',
  'Only the owner or a manager can change how much there is.': 'कितना है, यह सिर्फ़ मालिक या मैनेजर बदल सकते हैं।',
  'Only the kitchen, the owner or a manager can do this.': 'यह सिर्फ़ किचन, मालिक या मैनेजर कर सकते हैं।',
  'A phone number has 10 digits': 'फ़ोन नंबर में 10 अंक होते हैं',
  'A GSTIN has 15 letters and numbers': 'GSTIN में 15 अक्षर और अंक होते हैं',
  "Price can't be below zero": 'दाम शून्य से कम नहीं हो सकता',
  "GST can't be below zero": 'GST शून्य से कम नहीं हो सकता',
  "Transport can't be below zero": 'भाड़ा शून्य से कम नहीं हो सकता',
  'Type the transport in rupees, or leave it blank': 'भाड़ा रुपयों में लिखें, या ख़ाली छोड़ दें',
  'Type a price like 250': '250 जैसा दाम लिखें',
  'Pick why it was wasted': 'चुनें कि यह क्यों बर्बाद हुआ',
  'Say what happened': 'बताएँ कि क्या हुआ',
  'Add at least one item': 'कम से कम एक सामान जोड़ें',
  'Keep the pack name to 30 characters': 'पैक का नाम 30 अक्षरों तक रखें',
  'Keep the bill number to 40 characters': 'बिल नंबर 40 अक्षरों तक रखें',
  'Keep the note to 200 characters': 'नोट 200 अक्षरों तक रखें',
  'Was it already cooked? Say yes or no.': 'क्या यह पहले ही बन चुका था? हाँ या नहीं बताएँ।',
  'Type a quantity like 0.25': '0.25 जैसी मात्रा लिखें',
  'At most 10 groups on one item': 'एक आइटम पर ज़्यादा से ज़्यादा 10 ग्रुप',
  'That item or group is not on your menu.': 'यह आइटम या ग्रुप आपके मेन्यू में नहीं है।',
  // Jira GRW-724 — service charge
  'Only the owner can set the service charge.': 'सर्विस चार्ज सिर्फ़ मालिक तय कर सकते हैं।',
  'Say whether the service charge is offered': 'बताएँ कि सर्विस चार्ज लेना है या नहीं',
  'The service charge is 0 to 20%': 'सर्विस चार्ज 0 से 20% तक हो सकता है',
  'Say whether to add the service charge or take it off': 'बताएँ कि सर्विस चार्ज जोड़ना है या हटाना है',
  'The counter adds the service charge. A waiter can take it off if the guest says no.': 'सर्विस चार्ज काउंटर जोड़ता है। मेहमान मना करे तो वेटर इसे हटा सकता है।',
  'This bill is already paid, so its service charge cannot change.': 'यह बिल चुकता हो चुका है, इसलिए इसका सर्विस चार्ज नहीं बदल सकता।',
  'A service charge is only for a table’s bill.': 'सर्विस चार्ज सिर्फ़ टेबल के बिल पर लगता है।',
  'This branch does not offer a service charge. The owner can switch it on in Settings › Tables.': 'यह ब्रांच सर्विस चार्ज नहीं लेती। मालिक इसे सेटिंग › टेबल में चालू कर सकते हैं।',
  // Jira GRW-723 — a waiter
  'A waiter takes a table’s orders and its payment. Ask the counter for this.': 'वेटर सिर्फ़ टेबल का ऑर्डर और उसका पेमेंट लेता है। यह काम काउंटर से करवाएँ।',
  'A waiter cannot give a discount. Ask the counter.': 'वेटर छूट नहीं दे सकता। काउंटर से कहें।',
  'The counter prints the bill first. Then take the payment.': 'पहले काउंटर बिल छापेगा। फिर पेमेंट लें।',
  'Table orders is off at this branch. Switch it on in Settings › Tables before adding a waiter here.': 'इस ब्रांच में टेबल ऑर्डर बंद है। यहाँ वेटर जोड़ने से पहले सेटिंग › टेबल में इसे चालू करें।',
  // QA 2026-11-16
  'A takeaway order is not for a table': 'पैक करके ले जाने वाला ऑर्डर टेबल पर नहीं होता',
  'A table pays when the guests ask for the bill, not with the order': 'टेबल का बिल तब चुकता होता है जब मेहमान बिल माँगें, ऑर्डर के साथ नहीं',
  'This table’s bill has moved, joined another table or been paid. Open the table again.': 'इस टेबल का बिल दूसरी टेबल पर चला गया, जुड़ गया या चुकता हो गया। टेबल फिर से खोलें।',
  'That table is not at this branch.': 'यह टेबल इस ब्रांच में नहीं है।',
  'That table is at another branch.': 'यह टेबल दूसरी ब्रांच की है।',
  // Jira GRW-732 — guests seated before they order.
  'Someone just seated guests at this table. Open the table again.': 'अभी-अभी किसी ने इस टेबल पर मेहमान बिठाए हैं। टेबल फिर से खोलें।',
  'Guests are a whole number': 'मेहमानों की गिनती पूरी संख्या में लिखें',
  'At least one guest': 'कम से कम एक मेहमान',
  'At most 99 guests': 'ज़्यादा से ज़्यादा 99 मेहमान',
  // Jira GRW-733 — kitchen stations.
  'That station is not at this branch.': 'यह स्टेशन इस ब्रांच में नहीं है।',
  'Only the owner or a manager can set up kitchen stations.': 'किचन स्टेशन सिर्फ़ मालिक या मैनेजर सेट कर सकते हैं।',
  'Give the station a name': 'स्टेशन को एक नाम दें',
  'Kitchen is the name of the default station. Pick another name.': '"किचन" पहले से तय स्टेशन का नाम है। कोई दूसरा नाम चुनें।',
  'That category or station is not at this branch.': 'यह कैटेगरी या स्टेशन इस ब्रांच में नहीं है।',
  'Pick a menu category': 'मेन्यू की कोई कैटेगरी चुनें',
  'Pick a station': 'कोई स्टेशन चुनें',
  // Jira GRW-736 — GST by order type.
  'Pick a GST rate: 0%, 5%, 12%, 18% or 28%': 'GST की दर चुनें: 0%, 5%, 12%, 18% या 28%',
  'Pick a GST rate': 'GST की दर चुनें',
  // Jira GRW-735 — the business sells no products.
  'This business does not sell products.': 'यह कारोबार सामान नहीं बेचता।',
  // Jira GRW-735 — coupons and buy-get offers.
  'That code is not valid': 'यह कोड सही नहीं है',
  'This guest has already used that code': 'यह मेहमान यह कोड पहले ही इस्तेमाल कर चुके हैं',
  'Add the guest to the bill to use this code': 'यह कोड इस्तेमाल करने के लिए बिल में मेहमान जोड़ें',
  // Review of the overnight stack — L2, L3, L7.
  'This code is counted per guest. Add the guest’s phone number to use it.': 'यह कोड हर मेहमान के हिसाब से गिना जाता है। इसे इस्तेमाल करने के लिए मेहमान का फ़ोन नंबर जोड़ें।',
  'A payment is already recorded on this bill, so a coupon cannot be added to it.': 'इस बिल पर भुगतान दर्ज हो चुका है, इसलिए इस पर कूपन नहीं लग सकता।',
  'Only the owner can make a coupon that takes the whole bill off.': 'पूरा बिल माफ़ करने वाला कूपन सिर्फ़ मालिक बना सकते हैं।',
  // QA of the overnight stack (items 5, 7, 9, L-a).
  'A dish cannot go on the bill below its price. Give a discount when the bill is paid, or ask the owner or a manager.': 'कोई डिश अपनी क़ीमत से कम पर बिल में नहीं जा सकती। बिल चुकाते समय छूट दें, या मालिक या मैनेजर से कहें।',
  'A manager can make a coupon of up to 50% off. Ask the owner for more.': 'मैनेजर ज़्यादा से ज़्यादा 50% छूट का कूपन बना सकते हैं। इससे ज़्यादा के लिए मालिक से कहें।',
  'A manager’s ₹ coupon can be at most half its minimum bill. Ask the owner for more.': 'मैनेजर का ₹ वाला कूपन उसके कम से कम बिल के आधे तक ही हो सकता है। इससे ज़्यादा के लिए मालिक से कहें।',
  'A coupon or a discount is printed only on a table’s bill that is not paid yet.': 'कूपन या छूट सिर्फ़ टेबल के उस बिल पर छपती है जो अभी चुकाया नहीं गया।',
  'Pick a date in the last year.': 'पिछले एक साल के अंदर की तारीख़ चुनें।',
  'The GST cannot be more than the bill.': 'GST बिल से ज़्यादा नहीं हो सकता।',
  'A discount is whole rupees.': 'छूट पूरे रुपयों में होती है।',
  'A discount cannot be more than the bill.': 'छूट बिल से ज़्यादा नहीं हो सकती।',
  'A coupon and the bill discount do not go together. Keep one of them.': 'कूपन और बिल की छूट एक साथ नहीं लगते। इनमें से एक रखें।',
  'Coupons are for bills of dishes and products': 'कूपन डिश और सामान के बिल पर ही लगते हैं',
  'Only the owner or a manager can set up coupons and offers.': 'कूपन और ऑफ़र सिर्फ़ मालिक या मैनेजर बना सकते हैं।',
  'That offer is not at this branch.': 'यह ऑफ़र इस ब्रांच का नहीं है।',
  'The last day is before the first day': 'आख़िरी दिन पहले दिन से पहले है',
  'Give the coupon a % or an amount off, not both': 'कूपन पर % या रकम की छूट दें, दोनों नहीं',
  'That code is already a coupon at this branch.': 'यह कोड इस ब्रांच में पहले से एक कूपन है।',
  'That dish already has a buy-get offer. Remove it first.': 'इस डिश पर पहले से एक-के-साथ-एक ऑफ़र है। पहले उसे हटाएँ।',
  'A branch can have at most 100 coupons and offers.': 'एक ब्रांच में ज़्यादा से ज़्यादा 100 कूपन और ऑफ़र हो सकते हैं।',
  'That order is not waiting for payment here.': 'यह ऑर्डर यहाँ भुगतान का इंतज़ार नहीं कर रहा।',
  'A code is 3 to 20 letters and numbers, no spaces': 'कोड 3 से 20 अक्षर और अंक का हो, बिना खाली जगह के',
  'A coupon takes 1% to 100% off': 'कूपन पर 1% से 100% तक की छूट हो सकती है',
  'Type the % with at most one decimal': '% दशमलव के बाद ज़्यादा से ज़्यादा एक अंक तक लिखें',
  'A coupon takes at least ₹1 off': 'कूपन पर कम से कम ₹1 की छूट होनी चाहिए',
  'A guest can use it 1 to 100 times': 'एक मेहमान इसे 1 से 100 बार इस्तेमाल कर सकते हैं',
  'Uses are a whole number': 'इस्तेमाल पूरी संख्या में लिखें',
  'Pick a date': 'कोई तारीख़ चुनें',
  'A name is at most 60 letters': 'नाम ज़्यादा से ज़्यादा 60 अक्षरों का हो',
  'Buy 1 to 20': '1 से 20 ख़रीदें',
  'Get 1 to 20 free': '1 से 20 मुफ़्त',
  'Buy a whole number': 'ख़रीदने की गिनती पूरी संख्या में लिखें',
  'Get a whole number': 'मुफ़्त की गिनती पूरी संख्या में लिखें',
  // Jira GRW-734 — an area's own prices.
  'Only the owner or a manager can set prices.': 'कीमतें सिर्फ़ मालिक या मैनेजर तय कर सकते हैं।',
  'That dish is not on this branch’s menu.': 'यह डिश इस ब्रांच के मेन्यू में नहीं है।',
  'Type the change with at most one decimal': 'बदलाव दशमलव के बाद ज़्यादा से ज़्यादा एक अंक तक लिखें',
  'Pick a dish': 'कोई डिश चुनें',
  'Type the price in whole rupees': 'कीमत पूरे रुपयों में लिखें',
  'A price in an area is at least ₹1': 'किसी एरिया में कीमत कम से कम ₹1 होनी चाहिए',
  'A dish has one price in an area': 'एक एरिया में एक डिश की एक ही कीमत होती है',
  // Jira GRW-720 — how an order is eaten.
  'Table orders is off at this branch.': 'इस ब्रांच में टेबल ऑर्डर बंद है।',
  'Choose Dine-in or Takeaway': 'यहीं खाना या पैक करके चुनें',
  'A delivery app’s order is a delivery': 'डिलीवरी ऐप का ऑर्डर डिलीवरी ही होता है',
  'Only the owner or a manager can change how an order is eaten.': 'ऑर्डर कैसे खाया जाए, यह सिर्फ़ मालिक या मैनेजर बदल सकते हैं।',
  'A delivery app’s order is always a delivery.': 'डिलीवरी ऐप का ऑर्डर हमेशा डिलीवरी होता है।',
  'This order is already done.': 'यह ऑर्डर पूरा हो चुका है।',
  'The bill is printed, so this order stays as it was billed.': 'बिल छप चुका है, इसलिए ऑर्डर वैसा ही रहेगा जैसा बिल हुआ।',
  'A manager needs a role. Choose one, or remove them from the team.': 'मैनेजर का कोई रोल होना ज़रूरी है। एक रोल चुनें, या उन्हें टीम से हटा दें।',
  'There is no such role.': 'ऐसा कोई रोल नहीं है।',
  'Say why it cannot be sold again': 'बताएँ कि यह दोबारा क्यों नहीं बिक सकता',
  'There is no such page.': 'ऐसा कोई पेज नहीं है।',
  'Give the role a name': 'रोल को एक नाम दें',
  'Keep the name under 60 letters': 'नाम 60 अक्षरों से कम रखें',
  'Check the role': 'रोल जाँचें',
  'Change the branch and the role one at a time.': 'शाखा और रोल एक-एक करके बदलें।',
  'You already have a role with this name.': 'इस नाम का रोल पहले से है।',
  'Some people still have this role. Give them another role first.': 'कुछ लोगों के पास अभी यह रोल है। पहले उन्हें कोई दूसरा रोल दें।',
  'Some people have this role, so what it works like cannot change.': 'कुछ लोगों के पास यह रोल है, इसलिए इसकी तरह काम करना बदला नहीं जा सकता।',
  'Choose one of your roles.': 'अपने रोल में से कोई चुनें।',
  'This role cannot be given to someone yet. Choose another.': 'यह रोल अभी किसी को दिया नहीं जा सकता। कोई दूसरा चुनें।',
  'Choose a role.': 'एक रोल चुनें।',
  'Your role does not let you do this.': 'आपका रोल आपको यह करने नहीं देता।',
  // Retail QA, 29 Dec 2026 — the customers file, asked for by a role that may not take it.
  'Your role cannot download this list. Ask the owner.': 'आपका रोल यह सूची डाउनलोड नहीं कर सकता। मालिक से कहें।',
  'Your role can open up to 366 days at a time. Choose dates closer together.': 'आपका रोल एक बार में 366 दिन तक खोल सकता है। पास-पास की तारीखें चुनें।',
  'Only the owner can give the manager role.': 'मैनेजर का रोल सिर्फ़ मालिक दे सकते हैं।',
  'The owner does not need a role.': 'मालिक को रोल की ज़रूरत नहीं।',
  'This role works differently from what this person does now. Invite them again with the new role.': 'यह रोल इस व्यक्ति के मौजूदा काम से अलग तरह से चलता है। उन्हें नए रोल के साथ फिर से न्योता भेजें।',
  // ---- Owner, 2026-10-18 — loading products from a spreadsheet
  'Upload a .xlsx or .csv file.': '.xlsx या .csv फ़ाइल अपलोड करें।',
  'That file has no rows in it.': 'उस फ़ाइल में कोई पंक्ति नहीं है।',
  'That file has column headings but nothing under them.': 'उस फ़ाइल में सिर्फ़ कॉलम के नाम हैं, उनके नीचे कुछ नहीं है।',
  'That is the older .xls format — re-save it as .xlsx or .csv and try again.': 'यह पुराना .xls फ़ॉर्मेट है — इसे .xlsx या .csv में फिर से सेव करके दोबारा कोशिश करें।',
  "That product is not on this branch's shelf": 'वह प्रोडक्ट इस ब्रांच की शेल्फ़ पर नहीं है',
  'Give the product a name': 'प्रोडक्ट को एक नाम दें',
  'Give the product a price': 'प्रोडक्ट की कीमत डालें',
  // ---- Jira GRW-478 (U-3) — sentences added by the GRW-463 fixes
  'A name must be text, 80 characters or fewer': 'नाम 80 अक्षरों तक का टेक्स्ट होना चाहिए',
  'A note must be text, 500 characters or fewer': 'नोट 500 अक्षरों तक का टेक्स्ट होना चाहिए',
  'Choose one of your current stylists.': 'अपने मौजूदा स्टाइलिस्ट में से किसी को चुनें।',
  'Nobody who does this is free at that time. Pick another.': 'उस समय यह काम करने वाला कोई खाली नहीं है। कोई दूसरा समय चुनें।',
  'That day has already gone. Pick today or a later day.': 'वह दिन बीत चुका है। आज या आगे का कोई दिन चुनें।',
  'That time was just taken. Pick another.': 'वह समय अभी-अभी भर गया। कोई दूसरा चुनें।',
  'That time is already taken. Pick another time.': 'वह समय पहले से भरा है। कोई दूसरा समय चुनें।',
  'This package costs more than its services do on their own. Check the price, or confirm it is right.': 'इस पैकेज का दाम इसकी सेवाओं के अलग-अलग दाम से ज़्यादा है। दाम जाँचें, या पक्का करें कि यह सही है।',
  'The owner cannot be removed from their own business.': 'मालिक को उनके अपने बिज़नेस से हटाया नहीं जा सकता।',
  'You cannot remove yourself. Ask the owner.': 'आप ख़ुद को नहीं हटा सकते। मालिक से कहें।',
  'This number is not part of a business any more. Ask the owner to invite you again.': 'यह नंबर अब किसी बिज़नेस से जुड़ा नहीं है। मालिक से फिर से न्योता भेजने को कहें।',
  'One of the dates in this request is not a real day.': 'इस अनुरोध की एक तारीख़ असली दिन नहीं है।',
  'The page size or position in this request is not valid.': 'इस अनुरोध में पेज का आकार या जगह सही नहीं है।',
  // ---- sign-in and passwords
  'Phone number or password is incorrect.': 'फ़ोन नंबर या पासवर्ड ग़लत है।',
  'Phone number and password are required.': 'फ़ोन नंबर और पासवर्ड ज़रूरी हैं।',
  'Too many attempts. Please wait a few minutes and try again.': 'बहुत ज़्यादा कोशिशें हुईं। कृपया कुछ मिनट रुककर फिर कोशिश करें।',
  'Too many requests. Please wait a moment and try again.': 'बहुत ज़्यादा अनुरोध हुए। कृपया थोड़ी देर रुककर फिर कोशिश करें।',
  'Too many sign-in attempts. Please wait a few minutes and try again.': 'साइन इन की बहुत ज़्यादा कोशिशें हुईं। कृपया कुछ मिनट रुककर फिर कोशिश करें।',
  'That is not your current password.': 'यह आपका मौजूदा पासवर्ड नहीं है।',
  'That is your current password. Choose a different one.': 'यह आपका मौजूदा पासवर्ड ही है। कोई दूसरा चुनें।',
  'Choose a password of at least 8 characters.': 'कम से कम 8 अक्षर का पासवर्ड चुनें।',
  'That password does not meet the requirements.': 'यह पासवर्ड ज़रूरी शर्तें पूरी नहीं करता।',
  'That password was refused. Try a longer one.': 'यह पासवर्ड मंज़ूर नहीं हुआ। थोड़ा लंबा आज़माएँ।',
  'That password was refused. Try a longer one, with a mix of letters, numbers and symbols.': 'यह पासवर्ड मंज़ूर नहीं हुआ। अक्षर, अंक और चिह्नों के मेल वाला थोड़ा लंबा पासवर्ड आज़माएँ।',
  'That temporary password is not valid. Ask Growza for a new one.': 'वह अस्थायी पासवर्ड सही नहीं है। Growza से नया माँगें।',
  'This is a one-time password. Choose your own to finish signing in.': 'यह एक बार वाला पासवर्ड है। साइन इन पूरा करने के लिए अपना पासवर्ड चुनें।',
  'Sign in with your phone number to change your password.': 'पासवर्ड बदलने के लिए अपने फ़ोन नंबर से साइन इन करें।',
  'This account has no password on file to replace. Ask for it to be reset instead.': 'इस अकाउंट में बदलने के लिए कोई पासवर्ड दर्ज नहीं है। इसके बजाय रीसेट करवाएँ।',
  'Could not reach the sign-in service, so your password was not changed. Try again shortly.': 'साइन इन सेवा तक नहीं पहुंच सके, इसलिए आपका पासवर्ड नहीं बदला। थोड़ी देर में फिर कोशिश करें।',
  'Phone number, the temporary password and a new password are all required.': 'फ़ोन नंबर, अस्थायी पासवर्ड और नया पासवर्ड, तीनों ज़रूरी हैं।',
  'Your current password and a new one are both required.': 'आपका मौजूदा पासवर्ड और नया पासवर्ड, दोनों ज़रूरी हैं।',
  // ---- team and invites
  'This invite is no longer valid.': 'यह निमंत्रण अब मान्य नहीं है।',
  'You are already on this team.': 'आप पहले से इस टीम में हैं।',
  'This number already has a Growza account. Sign in with your existing password to join this team.': 'इस नंबर पर पहले से Growza अकाउंट है। इस टीम से जुड़ने के लिए अपने मौजूदा पासवर्ड से साइन इन करें।',
  'Choose which stylist this login is for.': 'चुनें कि यह लॉगिन किस स्टाइलिस्ट के लिए है।',
  'Choose which branch this receptionist works at.': 'इस रिसेप्शनिस्ट की ब्रांच चुनें।',
  'Enter their name.': 'उनका नाम डालें।',
  'Only a receptionist has a branch of their own. A stylist works where their calendar is.': 'सिर्फ़ रिसेप्शनिस्ट की अपनी ब्रांच होती है। स्टाइलिस्ट वहीं काम करता है जहाँ उसका कैलेंडर है।',
  // ---- branches
  'Choose one of your branches.': 'अपनी किसी एक ब्रांच को चुनें।',
  'Choose one supplier.': 'एक सप्लायर चुनें।',
  'Pick one of your open branches.': 'अपनी किसी खुली ब्रांच को चुनें।',
  'That stylist works at another branch.': 'वह स्टाइलिस्ट दूसरी ब्रांच में हैं।',
  'You work at another branch.': 'आप दूसरी ब्रांच में काम करते हैं।',
  // ---- forms
  'A reason is required for this action.': 'इस काम के लिए कारण बताना ज़रूरी है।',
  'Enter a 10-digit mobile number': '10 अंक का मोबाइल नंबर लिखें',
  // Owner, 2026-12-26 — Settings › Profile, the WhatsApp thank-you's pages and note.
  'Enter your Instagram page link, or your @name': 'अपने Instagram पेज का लिंक या @name लिखें',
  'Enter your Facebook page link': 'अपने Facebook पेज का लिंक लिखें',
  'Thank-you note must be 200 characters or fewer': 'धन्यवाद संदेश 200 अक्षर तक का हो सकता है',
  'Nothing to change': 'बदलने के लिए कुछ नहीं',
  'Choose who did this': 'चुनें कि यह किसने किया',
  'Choose who will take them': 'चुनें कि उन्हें कौन लेगा',
  'Pick what they are having': 'चुनें कि वे क्या करवा रहे हैं',
  'Pick what they are having first': 'पहले चुनें कि वे क्या करवा रहे हैं',
  'A name is needed, even a first name': 'नाम चाहिए, पहला नाम भी चलेगा',
  'Add at least one service before saving': 'सेव करने से पहले कम से कम एक सेवा जोड़ें',
  // Owner, 2026-11-14 (returns QA, loophole 1) — a manager takes returns at their own branch only.
  'You can take returns only at your own branch.': 'आप सिर्फ़ अपनी शाखा पर ही वापसी ले सकते हैं।',
  'That request was not valid.': 'वह अनुरोध सही नहीं था।',
  'Something went wrong handling this request.': 'इस अनुरोध को संभालते समय कुछ गड़बड़ हो गई।',
  // ---- bookings, visits and clients
  'That slot was just taken': 'वह स्लॉट अभी-अभी भर गया',
  'That service is not available': 'वह सेवा उपलब्ध नहीं है',
  'That staff member is not available': 'वह स्टाफ़ सदस्य उपलब्ध नहीं है',
  // Owner, 2026-10-14 — the till sells products.
  'Pick at least one service or product': 'कम से कम एक सेवा या सामान चुनें',
  // QA 2026-10-23 — a booking's own refusals, in plain words rather than the validator's.
  'Pick at least one service': 'कम से कम एक सेवा चुनें',
  'That is too many services for one booking': 'एक बुकिंग के लिए इतनी सेवाएँ बहुत ज़्यादा हैं',
  'Pick a day and time for the booking': 'बुकिंग के लिए दिन और समय चुनें',
  'Say how they paid': 'बताएँ कि पैसे कैसे दिए',
  // QA 2026-11-06 — the till's refusals of an amount, reworded from JSON keys into what is wrong with it.
  'Enter the amount as a number': 'रकम अंकों में लिखें',
  'Enter the amount in whole paise, with no fraction': 'रकम पूरे पैसों में लिखें, पैसे का हिस्सा नहीं',
  'The amount cannot be less than ₹0': 'रकम ₹0 से कम नहीं हो सकती',
  'Enter the package price as a number': 'पैकेज की कीमत अंकों में लिखें',
  'Enter the bill amount as a number, ₹0 or more': 'बिल की रकम अंकों में लिखें, ₹0 या उससे ज़्यादा',
  'That item is not for sale here': 'यह चीज़ यहाँ बिक्री के लिए नहीं है',
  // Jira GRW-607 — a business that takes no bookings, or sells no services (a shop).
  'This business does not take bookings.': 'यह बिज़नेस बुकिंग नहीं लेता।',
  'This business does not sell services.': 'यह बिज़नेस सेवाएँ नहीं बेचता।',
  'That product is sold at another branch': 'वह सामान दूसरी ब्रांच में बिकता है',
  'Something by that name is already on your list': 'इस नाम की चीज़ आपकी सूची में पहले से है',
  'This plan does not sell products over the counter.': 'इस प्लान में काउंटर पर सामान बेचना शामिल नहीं है।',
  'The sales register is not open to your role': 'बिक्री का रजिस्टर आपकी भूमिका के लिए खुला नहीं है',
  'There is not enough stock at this branch to move that many': 'इस ब्रांच में इतना स्टॉक नहीं है कि इतना भेजा जा सके',
  'That is more than a shelf can hold here (10,00,000). Check the number.': 'यह शेल्फ़ की सीमा (10,00,000) से ज़्यादा है। संख्या जाँचें।',
  // Owner, 2026-11-29 — barcodes made and prices changed many at a time.
  'Some prices changed since you opened this list. Open it again and check them.': 'सूची खोलने के बाद कुछ कीमतें बदलीं। इसे फिर से खोलकर जाँचें।',
  'A product or size in the list is not at this branch': 'सूची का कोई सामान या साइज़ इस ब्रांच में नहीं है',
  'That price change is not at this branch': 'कीमत का वह बदलाव इस ब्रांच का नहीं है',
  'That price change was already put back': 'कीमत का वह बदलाव पहले ही वापस हो चुका है',
  'Give each item a price': 'हर सामान की कीमत डालें',
  'Give each item a price in whole paise': 'हर सामान की कीमत पूरे पैसों में डालें',
  'That price is too high': 'यह कीमत बहुत ज़्यादा है',
  'Choose at least one price to change': 'बदलने के लिए कम से कम एक कीमत चुनें',
  'Change 2000 prices or fewer at a time': 'एक बार में 2000 या कम कीमतें बदलें',
  'The same item is in the list twice': 'एक ही सामान सूची में दो बार है',
  // Retail hardening 2026-11-28 — a stock write sent twice, and a delivery file that names sizes.
  'That request id is not valid': 'यह अनुरोध पहचान सही नहीं है',
  'This is still being saved. Wait a moment, then look at the count.': 'यह अभी सेव हो रहा है। थोड़ा रुकें, फिर गिनती देखें।',
  'This was already saved. Look at the count before you send it again.': 'यह पहले ही सेव हो चुका है। दोबारा भेजने से पहले गिनती देखें।',
  'This product has sizes, so the row must say which size. Add a Size column': 'इस प्रोडक्ट के साइज़ हैं, इसलिए पंक्ति में साइज़ लिखें। साइज़ का कॉलम जोड़ें',
  'This product has no sizes, so leave the size empty': 'इस प्रोडक्ट के साइज़ नहीं हैं, इसलिए साइज़ खाली छोड़ें',
  'A row with a size can only add stock to that size': 'साइज़ वाली पंक्ति सिर्फ़ उसी साइज़ का स्टॉक जोड़ सकती है',
  'A new product gets its sizes on the Stock screen, not from a file': 'नए प्रोडक्ट के साइज़ स्टॉक स्क्रीन पर जोड़ें, फ़ाइल से नहीं',
  'Say which size': 'कौन सा साइज़, बताएँ',
  'That size is too long': 'यह साइज़ बहुत लंबा है',
  // QA, 2026-10-17 — what the product routes answer with a 400 or 404.
  'Product not found': 'सामान नहीं मिला',
  'Category not found': 'श्रेणी नहीं मिली',
  // Code review, 29 Dec 2026 — a category deleted with its products, when it holds other products than the question named (409).
  'This category has changed. Look again before you delete.': 'यह श्रेणी बदल गई है। मिटाने से पहले दोबारा देखें।',
  // QA judge, 29 Dec 2026 — one product, when it holds another count than the question showed (409).
  'This product has changed. Look again before you delete.': 'यह सामान बदल गया है। मिटाने से पहले दोबारा देखें।',
  'These products have changed. Look again before you delete.': 'ये सामान बदल गए हैं। मिटाने से पहले दोबारा देखें।',
  'Send how many pieces were shown': 'कितने पीस दिखाए गए थे, यह भेजें',
  'No such category at this branch': 'इस ब्रांच में ऐसी कोई श्रेणी नहीं है',
  'Send the branch’s categories in the order you want them': 'ब्रांच की श्रेणियाँ उसी क्रम में भेजें जिसमें आप उन्हें चाहते हैं',
  'That is not this branch’s list of categories': 'यह इस ब्रांच की श्रेणियों की सूची नहीं है',
  // Release review, 2026-10-17 — sentences the product, transfer and till routes can send.
  'Choose a branch': 'एक ब्रांच चुनें',
  // Jira GRW-621 — a marketplace's seller keys.
  'Paste the keys': 'चाबियाँ चिपकाएँ',
  'Saving keys is not set up on this server yet.': 'इस सर्वर पर चाबियाँ सहेजना अभी सेट नहीं है।',
  'A count goes with a recount only': 'गिनती सिर्फ़ दोबारा गिनने के साथ दी जा सकती है',
  'That amount is too large': 'यह रकम बहुत बड़ी है',
  'Description must be text': 'विवरण लिखा हुआ होना चाहिए',
  'Description must be 200 characters or fewer': 'विवरण ज़्यादा से ज़्यादा 200 अक्षर का हो सकता है',
  'Name the package on the request or on its lines, not both': 'पैकेज का नाम पूरे बिल पर लिखें या उसकी लाइनों पर, दोनों पर नहीं',
  // Jira GRW-574 — a product's SKU, barcode (0119), GST rate and HSN (0120).
  'Another product at this branch has that SKU': 'इस ब्रांच में किसी दूसरे सामान का यही SKU है',
  'Another product at this branch has that barcode': 'इस ब्रांच में किसी दूसरे सामान का यही बारकोड है',
  'Type the barcode as it is printed, with no spaces': 'बारकोड वैसे ही लिखें जैसा छपा है, बीच में जगह न छोड़ें',
  'A SKU is 40 characters at most': 'SKU ज़्यादा से ज़्यादा 40 अक्षर का हो सकता है',
  'A barcode is 64 characters at most': 'बारकोड ज़्यादा से ज़्यादा 64 अक्षर का हो सकता है',
  'GST rate must be between 0% and 28%': 'GST दर 0% से 28% के बीच होनी चाहिए',
  'An HSN code is 4 to 8 digits': 'HSN कोड 4 से 8 अंकों का होना चाहिए',
  'A SAC code is 4 to 8 digits': 'SAC कोड 4 से 8 अंकों का होना चाहिए',
  'Choose another branch': 'कोई दूसरी ब्रांच चुनें',
  'No such branch': 'ऐसी कोई ब्रांच नहीं है',
  'Say how many': 'बताएँ कितने',
  'That count is too large': 'वह गिनती बहुत बड़ी है',
  'That note is too long': 'वह नोट बहुत लंबा है',
  'Only the owner can move stock between branches.': 'ब्रांचों के बीच स्टॉक सिर्फ़ मालिक भेज सकता है।',
  'Only the owner can count stock.': 'स्टॉक की गिनती सिर्फ़ मालिक कर सकता है।',
  'Say what the count is': 'बताएँ गिनती क्या है',
  'That count is too small': 'वह गिनती बहुत छोटी है',
  'Count at least one product': 'कम से कम एक सामान की गिनती करें',
  'Too many products to count at once': 'एक बार में इतने सामान की गिनती नहीं हो सकती',
  'Each product can be counted once': 'हर सामान की गिनती एक ही बार हो सकती है',
  'One of those services does not exist.': 'उनमें से एक सेवा मौजूद नहीं है।',
  'Appointment not found': 'बुकिंग नहीं मिली',
  'No such booking': 'ऐसी कोई बुकिंग नहीं',
  /*
   * Jira GRW-612 — an order's state. The refusal that names the state and the moves it has is built from
   * `moveRefusal` in @growza-app/shared and arrives as one sentence; the words inside it ("Delivered", "Came back")
   * are the state names, whose Hindi is in `messages/*.json` under `orders.states` for the screens to use.
   */
  'There is no such order.': 'ऐसा कोई ऑर्डर नहीं है।',
  'This order was not placed on a marketplace.': 'यह ऑर्डर किसी मार्केटप्लेस पर नहीं आया था।',
  'This order belongs to another branch.': 'यह ऑर्डर दूसरी ब्रांच का है।',
  'A counter sale is rung up with its client and keeps it.': 'काउंटर पर बिक्री अपने ग्राहक के नाम बनती है और उसी के नाम रहती है।',
  'This business does not sell over a counter.': 'यह कारोबार काउंटर पर बिक्री नहीं करता।',
  // Jira GRW-613 — a marketplace buyer who is not in the client list, and attaching a client the owner recognises.
  'This order already has a client.': 'इस ऑर्डर में पहले से ग्राहक जुड़ा है।',
  'That client is not available.': 'वह ग्राहक उपलब्ध नहीं है।',
  'That is not a client.': 'यह कोई ग्राहक नहीं है।',
  'There is no such branch.': 'ऐसी कोई ब्रांच नहीं है।',
  // Jira GRW-617 — swapping a size on a bill.
  'A size can only be swapped for another size of the same product.': 'साइज़ सिर्फ़ उसी प्रोडक्ट के दूसरे साइज़ से बदला जा सकता है।',
  'Only a size can be swapped. For a different product, take the return and sell the new one.': 'सिर्फ़ साइज़ बदला जा सकता है। दूसरे प्रोडक्ट के लिए वापसी लें और नया बेचें।',
  'Request id is missing.': 'रिक्वेस्ट आईडी नहीं मिली।',
  'That is the size already on the bill. Choose a different size.': 'यही साइज़ बिल पर पहले से है। कोई दूसरा साइज़ चुनें।',
  'That line is not on this order': 'यह आइटम इस ऑर्डर में नहीं है',
  // Owner, 4 Nov 2026 — handing an order over the counter, now a fact the whole shop shares rather than one phone's.
  'Say whether it has been handed over.': 'बताएँ कि ऑर्डर दे दिया गया है या नहीं।',
  'Take payment for this order before handing it over.': 'ऑर्डर देने से पहले उसका पैसा ले लें।',
  'The price changed. Check the new amount.': 'कीमत बदल गई है। नई रकम देखें।',
  // Jira GRW-618 — a marketplace's own codes for the shop's sizes.
  'That product is not valid': 'यह प्रोडक्ट सही नहीं है',
  'There is no such code.': 'ऐसा कोई कोड नहीं है।',
  'Search must be one piece of text.': 'खोज एक ही टेक्स्ट होनी चाहिए।',
  'That is too many styles for one file. Pick a branch or a category and try again.': 'एक फ़ाइल के लिए स्टाइल बहुत ज़्यादा हैं। कोई ब्रांच या श्रेणी चुनें और फिर कोशिश करें।',
  'This business has no sales reports for a shop.': 'इस कारोबार के लिए दुकान की बिक्री रिपोर्ट नहीं है।',
  'Choose a branch to see its categories.': 'श्रेणियाँ देखने के लिए कोई ब्रांच चुनें।',
  'This business has no reorder list.': 'इस कारोबार में दोबारा मँगाने की सूची नहीं है।',
  'Give both the lead time and the days to cover, or neither.': 'मँगाने में लगने वाले दिन और कितने दिन का माल चाहिए, दोनों दें या कोई नहीं।',
  'Lead time is a whole number of days from 0 to 365.': 'मँगाने में लगने वाले दिन 0 से 365 के बीच की पूरी संख्या होने चाहिए।',
  'Days to cover is a whole number from 1 to 365.': 'कितने दिन का माल चाहिए, यह 1 से 365 के बीच की पूरी संख्या होनी चाहिए।',
  'Those are not the days of an order.': 'ये किसी ऑर्डर के दिन नहीं हैं।',
  'Order a whole number from 0 to 1,000,000.': '0 से 1,000,000 के बीच की पूरी संख्या मँगाएँ।',
  'That is too many sizes for one file. Pick a branch or a category and try again.': 'एक फ़ाइल के लिए साइज़ बहुत ज़्यादा हैं। कोई ब्रांच या श्रेणी चुनें और फिर कोशिश करें।',
  'Choose a size': 'कोई साइज़ चुनें',
  'Choose the days of the order': 'ऑर्डर के दिन चुनें',
  'Order a whole number': 'पूरी संख्या मँगाएँ',
  'Choose a category': 'कोई श्रेणी चुनें',
  'Lead time is a whole number of days': 'मँगाने में लगने वाले दिन पूरी संख्या होने चाहिए',
  'Days to cover is a whole number': 'कितने दिन का माल चाहिए, यह पूरी संख्या होनी चाहिए',
  'Check the numbers': 'संख्याएँ जाँचें',
  'Check the number': 'संख्या जाँचें',
  'This business has no sales by channel.': 'इस कारोबार में चैनल के हिसाब से बिक्री नहीं है।',
  'Fees kept by a marketplace or a delivery app are not taken off these numbers. This is what was billed, not what you were paid.': 'मार्केटप्लेस या डिलीवरी ऐप की फ़ीस इन संख्याओं में से नहीं घटाई गई है। यह बिल की रकम है, आपको मिली रकम नहीं।',
  'An order from a delivery app is returned and refunded by the app, not here.': 'डिलीवरी ऐप का ऑर्डर ऐप ही वापस लेता है और पैसे लौटाता है, यहाँ नहीं।',
  'An order number goes with a delivery app': 'ऑर्डर नंबर सिर्फ़ डिलीवरी ऐप के ऑर्डर के साथ दिया जाता है',
  'This business does not sell on marketplaces.': 'यह बिज़नेस मार्केटप्लेस पर नहीं बेचता।',
  'Choose a channel from the list.': 'सूची में से कोई चैनल चुनें।',
  'That order is not one the shop has': 'यह ऑर्डर दुकान के पास नहीं है',
  'This business has no returns report.': 'इस कारोबार में वापसी की रिपोर्ट नहीं है।',
  'Say whether the customer sent it back or the parcel came back undelivered': 'बताएँ कि ग्राहक ने भेजा या पार्सल बिना पहुँचे लौट आया',
  'Choose one of the reasons': 'कारणों में से कोई एक चुनें',
  'Say what the reason was': 'बताएँ कि कारण क्या था',
  'A counter sale has no marketplace return': 'काउंटर की बिक्री की कोई मार्केटप्लेस वापसी नहीं होती',
  'A counter sale has no parcel that can come back undelivered': 'काउंटर की बिक्री का कोई पार्सल बिना पहुँचे नहीं लौट सकता',
  'That marketplace return was already recorded against another order': 'यह मार्केटप्लेस वापसी पहले ही किसी और ऑर्डर के नाम दर्ज है',
  'Keep the reason to 240 characters': 'कारण 240 अक्षरों तक रखें',
  'The marketplace return id is empty': 'मार्केटप्लेस वापसी की आईडी खाली है',
  'The marketplace return id is too long': 'मार्केटप्लेस वापसी की आईडी बहुत लंबी है',
  'The marketplace return id must be 1 to 120 characters': 'मार्केटप्लेस वापसी की आईडी 1 से 120 अक्षर की होनी चाहिए',
  'This business has no online orders to record refunds on.': 'इस कारोबार में रिफ़ंड दर्ज करने के लिए ऑनलाइन ऑर्डर नहीं हैं।',
  'This business has no refunds report.': 'इस कारोबार में रिफ़ंड की रिपोर्ट नहीं है।',
  'A refund is an amount above zero': 'रिफ़ंड शून्य से ज़्यादा की रकम होता है',
  'Choose the line that came back': 'वह लाइन चुनें जो वापस आई',
  'Say who made the refund: the marketplace or the shop': 'बताएँ कि रिफ़ंड किसने किया: मार्केटप्लेस ने या दुकान ने',
  'The marketplace reference is needed': 'मार्केटप्लेस का रेफ़रेंस चाहिए',
  'The marketplace reference must be 1 to 120 characters': 'मार्केटप्लेस रेफ़रेंस 1 से 120 अक्षर का होना चाहिए',
  'Give the date the refund was made': 'रिफ़ंड की तारीख़ दें',
  'Check the refund': 'रिफ़ंड जाँचें',
  'Order not found': 'ऑर्डर नहीं मिला',
  // Owner, 9 Nov 2026 — the Queue's Cancel and Add items, refused on an order that is no longer waiting for payment.
  'This order is already paid. Take a return instead.': 'इस ऑर्डर का पेमेंट हो चुका है। इसकी जगह रिटर्न करें।',
  'This order is already paid. Start a new order for anything more.': 'इस ऑर्डर का पेमेंट हो चुका है। और कुछ के लिए नया ऑर्डर शुरू करें।',
  'This order was cancelled. Start a new order instead.': 'यह ऑर्डर रद्द हो चुका है। इसकी जगह नया ऑर्डर शुरू करें।',
  'Pick at least one product': 'कम से कम एक प्रोडक्ट चुनें',
  'A refund needs the line that came back': 'रिफ़ंड के लिए वापस आई लाइन चाहिए',
  'A counter sale is refunded when the product is returned, not recorded here': 'काउंटर की बिक्री का रिफ़ंड प्रोडक्ट लौटाने पर ही होता है, यहाँ दर्ज नहीं होता',
  'A refund cannot be dated in the future': 'रिफ़ंड की तारीख़ आगे की नहीं हो सकती',
  'A refund cannot be dated before the order': 'रिफ़ंड की तारीख़ ऑर्डर से पहले की नहीं हो सकती',
  'That marketplace reference was already recorded against another order': 'यह मार्केटप्लेस रेफ़रेंस पहले ही किसी और ऑर्डर के नाम दर्ज है',
  'A refund follows a return, and nothing has been returned on that line yet': 'रिफ़ंड वापसी के बाद होता है, और उस लाइन पर अभी कुछ वापस नहीं आया',
  'That is too many refunds for one file. Pick a channel or a shorter period and try again.': 'एक फ़ाइल के लिए रिफ़ंड बहुत ज़्यादा हैं। कोई चैनल या छोटी अवधि चुनें और फिर कोशिश करें।',
  'There is no such category.': 'ऐसी कोई श्रेणी नहीं है।',
  'This business has no stock report.': 'इस कारोबार में स्टॉक रिपोर्ट नहीं है।',
  'This business has no marketplace codes.': 'इस कारोबार में मार्केटप्लेस कोड नहीं हैं।',
  // Jira GRW-614 — the Orders list.
  'This business has no Orders screen.': 'इस कारोबार में ऑर्डर वाली स्क्रीन नहीं है।',
  'Page must be a whole number from 1.': 'पेज 1 से शुरू होने वाली पूरी संख्या होना चाहिए।',
  'The keys were turned down. Replace them first.': 'चाबियाँ मना कर दी गई हैं। पहले उन्हें बदलें।',
  'Page size must be a whole number from 1 to 100.': 'पेज का आकार 1 से 100 के बीच की पूरी संख्या होना चाहिए।',
  'Search with some text.': 'खोजने के लिए कुछ लिखें।',
  'No such client': 'ऐसा कोई ग्राहक नहीं',
  'That client record is not available': 'वह ग्राहक रिकॉर्ड उपलब्ध नहीं है',
  'That client asked to be deleted': 'उस ग्राहक ने हटाने को कहा था',
  'That number belongs to a client who was deleted. Restore them first, or use a different number.': 'यह नंबर एक हटाए गए ग्राहक का है। पहले उन्हें वापस लाएँ, या दूसरा नंबर इस्तेमाल करें।',
  // Security, 2026-12-29 — the same refusal for a login that may not restore: not that somebody was deleted.
  'This number cannot be used now. Ask the owner.': 'यह नंबर अभी इस्तेमाल नहीं हो सकता। मालिक से पूछें।',
  'This visit has already been recorded': 'यह विज़िट पहले ही दर्ज हो चुकी है',
  'This walk-in is no longer waiting': 'यह वॉक-इन अब इंतज़ार में नहीं है',
  'This token has already been given to a stylist or paid': 'यह टोकन पहले ही स्टाइलिस्ट को दिया जा चुका है या इसका भुगतान हो चुका है',
  // Jira GRW-405 — "Arrived" on a booking.
  'That booking is not for today': 'यह बुकिंग आज की नहीं है',
  'That booking is not open any more. It was cancelled, missed or is already done': 'यह बुकिंग अब खुली नहीं है। यह रद्द हो गई, ग्राहक नहीं आए, या पूरी हो चुकी है',
  'That visit was not booked ahead': 'यह विज़िट पहले से बुक नहीं थी',
  'Booking not found': 'बुकिंग नहीं मिली',
  'Choose a booking': 'कोई बुकिंग चुनें',
  'Could not add that service — the provider is busy right now': 'वह सेवा जोड़ी नहीं जा सकी — स्टाफ़ अभी व्यस्त हैं',
  'That stylist works at another branch. Choose someone at the branch this client is waiting at.': 'वह स्टाइलिस्ट दूसरी ब्रांच में हैं। उस ब्रांच का कोई चुनें जहाँ यह ग्राहक इंतज़ार कर रहा है।',
  'This visit already has a stylist, was never recorded without one, or does not exist': 'इस विज़िट में पहले से स्टाइलिस्ट है, या यह बिना स्टाइलिस्ट के कभी दर्ज नहीं हुई, या मौजूद नहीं है',
  'That visit was not today — only an owner can put a stylist on it now': 'वह विज़िट आज की नहीं थी — अब सिर्फ़ मालिक ही उसमें स्टाइलिस्ट जोड़ सकता है',
  'This stylist is not shown their own takings': 'इस स्टाइलिस्ट को अपनी कमाई नहीं दिखती',
  // ---- payment
  'Online payment is not set up yet. Please call Growza support to pay.': 'ऑनलाइन भुगतान अभी शुरू नहीं हुआ है। भुगतान के लिए कृपया Growza सपोर्ट को कॉल करें।',
  'Automatic payment is not set up yet. Please call Growza support.': 'ऑटोमैटिक भुगतान अभी शुरू नहीं हुआ है। कृपया Growza सपोर्ट को कॉल करें।',
  'We could not reach the payment service just now. Please try again in a few minutes.': 'अभी भुगतान सेवा तक नहीं पहुंच सके। कृपया कुछ मिनट में फिर कोशिश करें।',
  'We could not start the payment just now. Please try again in a few minutes, or call Growza support to pay.': 'अभी भुगतान शुरू नहीं हो सका। कृपया कुछ मिनट में फिर कोशिश करें, या भुगतान के लिए Growza सपोर्ट को कॉल करें।',
  'AutoPay is already set up.': 'ऑटोपे पहले से चालू है।',
  'There is nothing to pay right now.': 'अभी चुकाने के लिए कुछ नहीं है।',
  'There is no active plan on this account.': 'इस अकाउंट पर कोई चालू प्लान नहीं है।',
  'Online payment is not available for this account.': 'इस अकाउंट के लिए ऑनलाइन भुगतान उपलब्ध नहीं है।',
  'Automatic payment is not available for this account.': 'इस अकाउंट के लिए ऑटोमैटिक भुगतान उपलब्ध नहीं है।',
  // ---- review, 2026-10-11 — every other sentence a salon screen can show. The thirty below were the whole
  // remainder: scanned out of the tenant routes and the modules behind them, they are what an owner reading
  // Hindi still met in English. The admin portal is English by decision and is not here; neither are the
  // billing notes nobody outside Growza reads, nor the chat replies, which are not the dashboard.
  // ---- phone check-in (Jira GRW-563)
  'That time has not happened yet': 'वह समय अभी आया नहीं है',
  'Mark yourself in first.': 'पहले अपनी हाज़िरी लगाएँ।',
  'You are already marked in today.': 'आज आपकी हाज़िरी पहले ही लग चुकी है।',
  'You are already marked out today.': 'आज आपका जाना पहले ही दर्ज हो चुका है।',
  'Only a staff member marks their own day.': 'अपना दिन सिर्फ़ स्टाफ़ सदस्य ही दर्ज करता है।',
  'Your branch has not set up phone check-in yet.': 'आपकी ब्रांच में अभी फ़ोन से हाज़िरी शुरू नहीं हुई है।',
  'The owner decides attendance at this branch.': 'इस ब्रांच में हाज़िरी का फ़ैसला मालिक करते हैं।',
  'The owner has already decided today. Ask them to correct it.': 'मालिक आज का फ़ैसला कर चुके हैं। उनसे ठीक करवाने को कहें।',
  'This day has already been decided.': 'इस दिन का फ़ैसला हो चुका है।',
  // ---- bookings and the till
  'A phone number is needed so they can be reminded': 'रिमाइंडर भेजने के लिए फ़ोन नंबर चाहिए',
  'Say which chair is being taken over': 'बताएँ कि कौन सी कुर्सी ली जा रही है',
  'Say whether somebody is taking this, or nobody is': 'बताएँ कि इसे कोई ले रहा है या कोई नहीं',
  'Those services are sold at different branches. Book them separately.': 'ये सेवाएँ अलग-अलग ब्रांच में दी जाती हैं। इन्हें अलग-अलग बुक करें।',
  'This booking is already closed, so it can\'t be changed.': 'यह बुकिंग बंद हो चुकी है, इसलिए इसे बदला नहीं जा सकता।',
  // QA, 2026-12-29 — the old words, which an API a deploy behind still sends, and the new.
  'This visit is already against a client': 'यह विज़िट पहले से किसी ग्राहक के नाम है',
  'The system is busy. Wait a moment and try again.': 'सिस्टम अभी व्यस्त है। थोड़ी देर बाद फिर से कोशिश करें।',
  'This bill was already saved, and then cancelled or returned. Look for it in Orders. For a new customer, start a new bill.': 'यह बिल पहले ही सेव हो चुका था, और बाद में रद्द या वापस किया गया। इसे ऑर्डर में देखें। नए ग्राहक के लिए नया बिल शुरू करें।',
  'Someone else just took payment for this order.': 'इस ऑर्डर का भुगतान अभी किसी और ने ले लिया है।',
  'Payment for this order was already taken, the way you first sent it. What you changed since was not saved. Open the bill to see how it was paid.': 'इस ऑर्डर का भुगतान पहले ही लिया जा चुका है, जैसा आपने पहली बार भेजा था। बाद में जो बदला, वह सेव नहीं हुआ। भुगतान कैसे हुआ, यह बिल में देखें।',
  "This bill was already sent before you changed it. Look for it in today's bills. Then clear this bill and reload the page. If it was there, correct it there, or ring up only what you added. If it was not, ring it up again.": 'यह बिल बदलने से पहले भेजा जा चुका था। इसे आज के बिलों में देखें। फिर यह बिल हटाएँ और पेज फिर से खोलें। बिल वहाँ था, तो उसे वहीं ठीक करें, या सिर्फ़ वही बिल करें जो बाद में जोड़ा था। नहीं था, तो फिर से बिल करें।',
  "This visit was already saved before you changed it, but not paid. Look for it in today's bookings. Then clear this bill and reload the page. If it was there, change it and take the payment there. If it was not, ring it up again.": 'यह विज़िट बदलने से पहले सेव हो चुकी थी, पर भुगतान नहीं हुआ था। इसे आज की बुकिंग में देखें। फिर यह बिल हटाएँ और पेज फिर से खोलें। विज़िट वहाँ थी, तो उसे वहीं बदलें और भुगतान लें। नहीं थी, तो फिर से बिल करें।',
  "This order was already sent before you changed it. Open the table's bill. Then clear this order and reload the page. If it was there, send only what you added. If it was not, send it again.": 'यह ऑर्डर बदलने से पहले भेजा जा चुका था। टेबल का बिल खोलें। फिर यह ऑर्डर हटाएँ और पेज फिर से खोलें। ऑर्डर वहाँ था, तो सिर्फ़ वही भेजें जो बाद में जोड़ा था। नहीं था, तो फिर से भेजें।',
  "This visit was already saved before you changed it. Close this and look in today's bookings. If it is there, change it there. If it is not, add it again.": 'यह विज़िट बदलने से पहले सेव हो चुकी थी। इसे बंद करें और आज की बुकिंग में देखें। वहाँ हो, तो वहीं बदलें। न हो, तो फिर से जोड़ें।',
  'A customer is already on this bill. Reload to see who.': 'इस बिल पर पहले से एक ग्राहक है। कौन है, यह देखने के लिए पेज फिर से खोलें।',
  'That request key was already used for another visit. Try again.': 'यह अनुरोध किसी दूसरी विज़िट के लिए पहले ही इस्तेमाल हो चुका है। फिर कोशिश करें।',
  'That amount is far more than this visit usually costs. Check it, or confirm it is right.': 'यह रकम इस विज़िट की आम कीमत से कहीं ज़्यादा है। इसे देख लें, या सही होने की पुष्टि करें।',
  'Only a finished booking can be corrected': 'सिर्फ़ पूरी हो चुकी बुकिंग ही ठीक की जा सकती है',
  'Only the owner can change a finished booking': 'पूरी हो चुकी बुकिंग सिर्फ़ मालिक बदल सकते हैं',
  'A service in a package cannot be swapped — fix its amount, or take the package off and add the service': 'पैकेज की सेवा बदली नहीं जा सकती — उसकी रकम ठीक करें, या पैकेज हटाकर सेवा जोड़ें',
  // ---- clients, menu and branches
  'A name must be 80 characters or fewer': 'नाम 80 अक्षरों से ज़्यादा का नहीं हो सकता',
  'A name must be text': 'नाम टेक्स्ट होना चाहिए',
  'That client belongs to another branch. Search for them here, or add them as a client of this branch.': 'वह ग्राहक दूसरी ब्रांच का है। उन्हें यहाँ खोजें, या इस ब्रांच के ग्राहक के तौर पर जोड़ें।',
  'That category belongs to another branch': 'वह श्रेणी दूसरी ब्रांच की है',
  'Could not find a location in that link.': 'उस लिंक में कोई जगह नहीं मिली।',
  // ---- receipts and GST invoices (Jira GRW-582)
  'That bill was not found': 'वह बिल नहीं मिला',
  'That document was not found': 'वह दस्तावेज़ नहीं मिला',
  'There is nothing on this bill to put on a document': 'इस बिल में दस्तावेज़ पर डालने के लिए कुछ नहीं है',
  'Add the client to this bill first': 'पहले इस बिल में ग्राहक जोड़ें',
  'This bill has not been paid yet. Take payment first, then make the document.': 'इस बिल का भुगतान अभी नहीं हुआ है। पहले भुगतान लें, फिर दस्तावेज़ बनाएँ।',
  'This document was cancelled, so it cannot be sent': 'यह दस्तावेज़ रद्द हो चुका है, इसलिए भेजा नहीं जा सकता',
  'A PDF cannot be made on this server yet. Open the document and use Print to save it.': 'इस सर्वर पर अभी PDF नहीं बन सकता। दस्तावेज़ खोलें और प्रिंट से सेव करें।',
  // ---- team, invites and the session
  'That number is already on this team.': 'यह नंबर पहले से इस टीम में है।',
  'This business cannot add people right now. Ask whoever invited you to contact Growza support.': 'यह बिज़नेस अभी लोग नहीं जोड़ सकता। जिसने आपको बुलाया है, उनसे Growza सपोर्ट से बात करने को कहें।',
  'This number already belongs to another business on Growza, and one account cannot be in two businesses yet. Ask whoever invited you to send an invite to a different number.': 'यह नंबर Growza पर पहले से किसी दूसरे बिज़नेस का है, और एक अकाउंट अभी दो बिज़नेस में नहीं रह सकता। जिसने आपको बुलाया है, उनसे किसी दूसरे नंबर पर न्योता भेजने को कहें।',
  'Could not reach the sign-in service. This is not a problem with your details — please try again shortly.': 'साइन इन सेवा तक नहीं पहुंच सके। यह आपकी जानकारी की गड़बड़ी नहीं है — कृपया थोड़ी देर में फिर कोशिश करें।',
  'Could not reach the sign-in service. This is not a problem with your session — please try again shortly.': 'साइन इन सेवा तक नहीं पहुंच सके। यह आपके सेशन की गड़बड़ी नहीं है — कृपया थोड़ी देर में फिर कोशिश करें।',
  'This is an impersonated support session. It can view this account but not change it.': 'यह सपोर्ट का देखने वाला सेशन है। यह इस अकाउंट को देख सकता है, बदल नहीं सकता।',
  'This is not an impersonated session.': 'यह सपोर्ट का सेशन नहीं है।',
  // ---- product returns against a sale (0127)
  'Bill not found': 'बिल नहीं मिला',
  'That product is not on this bill': 'वह सामान इस बिल में नहीं है',
  'Each product may only be listed once per return': 'एक वापसी में हर सामान एक ही बार चुना जा सकता है',
  'Pick at least one product to return': 'वापस करने के लिए कम से कम एक सामान चुनें',
  'Keep the note to 240 characters': 'नोट 240 अक्षरों तक रखें',
  'That request id was already used for a different bill': 'यह रिक्वेस्ट आईडी पहले किसी दूसरे बिल के लिए इस्तेमाल हो चुकी है',
  'Say how the refund was paid': 'बताएँ कि रिफ़ंड कैसे दिया गया',
  'Request id is too short': 'रिक्वेस्ट आईडी बहुत छोटी है',
  'Request id is too long': 'रिक्वेस्ट आईडी बहुत लंबी है',
  'Products can only be returned on the day of sale': 'सामान सिर्फ़ बिक्री के दिन ही वापस किया जा सकता है',
  // ---- Jira GRW-595 — a product's sizes (0130). The sentences that name a size travel with a `combination` field instead.
  'Set up the sizes for this product first': 'पहले इस सामान के साइज़ तय करें',
  'Name this option': 'इस विकल्प का नाम लिखें',
  'A value cannot be blank': 'कोई भी मान खाली नहीं हो सकता',
  'Add at least one value': 'कम से कम एक मान जोड़ें',
  'That is too many values': 'मान बहुत ज़्यादा हैं',
  'Send the options as a list': 'विकल्प सूची के रूप में भेजें',
  'A product can have two options at most, such as size and colour': 'एक सामान में ज़्यादा से ज़्यादा दो विकल्प हो सकते हैं, जैसे साइज़ और रंग',
  'The two options need different names': 'दोनों विकल्पों के नाम अलग-अलग होने चाहिए',
  'Each value can be listed once': 'हर मान सिर्फ़ एक बार लिखा जा सकता है',
  'Choose a value': 'एक मान चुनें',
  "That is not one of this product's values": 'यह इस सामान का मान नहीं है',
  'This product has no second option': 'इस सामान में दूसरा विकल्प नहीं है',
  'Size not found': 'साइज़ नहीं मिला',
  // Jira GRW-598 — the sizes grid, and the switch that hides it.
  'Sizes are not switched on for this business.': 'इस बिज़नेस के लिए साइज़ चालू नहीं हैं।',
  'The sizes were changed while you were editing': 'आपके बदलाव करते समय साइज़ किसी और ने बदल दिए',
  'The count of a size changed while you were editing': 'आपके बदलाव करते समय एक साइज़ की गिनती बदल गई',
  'Add at least one size': 'कम से कम एक साइज़ जोड़ें',
  'Send the sizes as a list': 'साइज़ सूची के रूप में भेजें',
  'That is too many sizes for one product': 'एक सामान के लिए साइज़ बहुत ज़्यादा हैं',
  'That size was not valid.': 'वह साइज़ सही नहीं है।',
  'That size is in the grid twice': 'यह साइज़ ग्रिड में दो बार है',
  'Stock cannot be negative': 'स्टॉक शून्य से कम नहीं हो सकता',
  // Jira GRW-597 (0132) — the count of a size.
  'Choose a size for this product': 'इस सामान का साइज़ चुनें',
  'That size is sold out or no longer on sale': 'वह साइज़ ख़त्म हो गया है या अब बिक्री में नहीं है',
  'This product has sizes, so count each size instead': 'इस सामान के साइज़ हैं, इसलिए हर साइज़ की गिनती करें',
  'Set the stock of this product to 0 first, then count each size': 'पहले इस सामान का स्टॉक 0 करें, फिर हर साइज़ की गिनती करें',
  // Jira GRW-601 — moving sizes between branches.
  'This product has sizes, so choose which sizes to move': 'इस सामान के साइज़ हैं, इसलिए चुनें कि कौन से साइज़ भेजने हैं',
  'This product has no sizes, so say how many to move': 'इस सामान के साइज़ नहीं हैं, इसलिए बताएँ कितने भेजने हैं',
  'That size is not on this product': 'यह साइज़ इस सामान का नहीं है',
  'There is not enough of that size at this branch to move that many': 'इस ब्रांच में उस साइज़ के इतने नहीं हैं कि भेजे जा सकें',
  'The other branch already has this product with different sizes. Make them match first': 'दूसरी ब्रांच में यह सामान पहले से अलग साइज़ के साथ है। पहले उन्हें एक जैसा करें',
  // Jira GRW-596 (0131) — a size's SKU and barcode.
  'Another size at this branch has that SKU': 'इस ब्रांच में किसी दूसरे साइज़ का यही SKU है',
  'Another size at this branch has that barcode': 'इस ब्रांच में किसी दूसरे साइज़ का यही बारकोड है',
  'That name is too long': 'वह नाम बहुत लंबा है',
  'That value is too long': 'वह मान बहुत लंबा है',
  'Price cannot be negative': 'क़ीमत शून्य से कम नहीं हो सकती',
  'That price is too large': 'वह क़ीमत बहुत ज़्यादा है',
  // ---- Jira GRW-658 — what Swiggy and Zomato should pay, and the commission each takes
  'Enter a percentage between 0 and 50': '0 से 50 के बीच का प्रतिशत लिखें',
  'This business takes no orders from delivery apps.': 'यह बिज़नेस डिलीवरी ऐप से ऑर्डर नहीं लेता।',
  'This business takes no orders from that app.': 'यह बिज़नेस उस ऐप से ऑर्डर नहीं लेता।',
  // ---- A bill left waiting in the POS queue for its payment. Untranslated since it was added; found once the
  // GRW-658 three above stopped masking it.
  // Jira GRW-716 — billing offline.
  'Only a paid counter order of products can be taken offline': 'बिना इंटरनेट के सिर्फ़ काउंटर का पैसे लिया हुआ सामान का ऑर्डर लिया जा सकता है',
  // Jira GRW-715 — a file that is not a menu.
  'We could not read a menu from that file. It needs a column for the dish name and one for the price.':
    'हम उस फ़ाइल से मेन्यू नहीं पढ़ पाए। उसमें डिश के नाम और दाम का कॉलम होना चाहिए।',
  'This branch already has 702 tills that bill offline.': 'इस ब्रांच में पहले से 702 काउंटर बिना इंटरनेट बिल बनाते हैं।',
  'This till was not set up for billing offline at this branch. Connect to the internet and open the till again.':
    'यह काउंटर इस ब्रांच में बिना इंटरनेट बिल के लिए तैयार नहीं था। इंटरनेट से जुड़ें और काउंटर फिर से खोलें।',
  'Only a counter product order can wait in the queue for payment':
    'कतार में पेमेंट के लिए सिर्फ़ काउंटर का प्रोडक्ट ऑर्डर रुक सकता है',
  // ---- Jira GRW-676 · GRW-678 — the 2026-11-05 functional test's fixes.
  'A package needs a price above ₹0': 'पैकेज की कीमत ₹0 से ज़्यादा होनी चाहिए',
  'Somebody has already taken payment for this booking.': 'इस बुकिंग का पेमेंट कोई पहले ही ले चुका है।',
  'This booking was cancelled, so it cannot be paid for.': 'यह बुकिंग रद्द हो चुकी है, इसलिए इसका पेमेंट नहीं लिया जा सकता।',
  'This booking was marked as not come, so it cannot be paid for.': 'इस बुकिंग पर "नहीं आए" लिखा है, इसलिए इसका पेमेंट नहीं लिया जा सकता।',
  'This booking is already closed, so it cannot be paid for.': 'यह बुकिंग पहले ही बंद हो चुकी है, इसलिए इसका पेमेंट नहीं लिया जा सकता।',
  'That product was sold in sizes. Say which size is coming back': 'यह सामान साइज़ में बिका था। बताएँ कौन सा साइज़ वापस आ रहा है',
  // ---- Jira GRW-725 — a bill taken to ₹0 is the owner's, with a reason.
  'Only the owner can give the whole bill free. Give a smaller discount, or ask the owner.':
    'पूरा बिल मुफ़्त सिर्फ़ मालिक कर सकते हैं। कम छूट दें, या मालिक से कहें।',
  'Type why the whole bill is free, in 3 to 200 letters.': 'पूरा बिल मुफ़्त क्यों है, 3 से 200 अक्षरों में लिखें।',
  // ---- Jira GRW-775 — a shop's supplier list and a product's usual supplier.
  'Only the owner or a manager can change suppliers.': 'सप्लायर सिर्फ़ मालिक या मैनेजर बदल सकते हैं।',
  "Write the supplier's name (up to 60 letters)": 'सप्लायर का नाम लिखें (60 अक्षर तक)',
  'Choose a page': 'एक पेज चुनें',
  'Search for up to 60 letters': '60 अक्षरों तक खोजें',
  // ---- Jira GRW-776 — a shop's deliveries (Stock came in).
  'Write how many came (1 or more)': 'कितने आए, लिखें (1 या ज़्यादा)',
  'The price can be ₹0 to ₹10,00,000 a piece': 'एक पीस की कीमत ₹0 से ₹10,00,000 तक हो सकती है',
  'Write the GST like 806.40': 'GST ऐसे लिखें: 806.40',
  'That line is not on this delivery any more. Open it again.': 'यह लाइन अब इस माल में नहीं है। इसे फिर से खोलें।',
  'Pick one of your products': 'अपना कोई सामान चुनें',
  'Pick a size': 'एक साइज़ चुनें',
  'Up to 200 items in one delivery': 'एक बार के माल में 200 चीज़ों तक',
  'Search for up to 40 letters': '40 अक्षरों तक खोजें',
  'That delivery is not on your list.': 'यह माल आपकी सूची में नहीं है।',
  'One of those products is not on this shelf.': 'इनमें से एक सामान इस दुकान में नहीं है।',
  "The date can't be after today": 'तारीख़ आज के बाद की नहीं हो सकती',
  'You entered this bill before.': 'यह बिल आप पहले डाल चुके हैं।',
  'Only the owner or a manager can record a delivery.': 'माल आने की एंट्री सिर्फ़ मालिक या मैनेजर कर सकते हैं।',
  'This business does not keep a stock count.': 'यह बिज़नेस स्टॉक की गिनती नहीं रखता।',
  // Jira GRW-778 — a shop's orders to its suppliers.
  'That order is not on your list.': 'यह ऑर्डर आपकी सूची में नहीं है।',
  'Who do you buy this from? Pick a supplier for each item.': 'यह किससे ख़रीदते हैं? हर चीज़ के लिए सप्लायर चुनें।',
  'That line is not on this order any more. Open it again.': 'यह लाइन अब इस ऑर्डर में नहीं है। इसे फिर से खोलें।',
  'One item is on the list twice.': 'एक चीज़ सूची में दो बार है।',
  'This order is closed. It cannot be changed or sent.': 'यह ऑर्डर बंद है। इसे बदला या भेजा नहीं जा सकता।',
  'Some of this already came — close it instead': 'इसमें से कुछ माल आ चुका है — इसके बजाय इसे बंद करें',
  'Only the owner or a manager can order from suppliers.': 'सप्लायर से ऑर्डर सिर्फ़ मालिक या मैनेजर कर सकते हैं।',
  'Choose what to show': 'क्या दिखाना है, चुनें',
  // Jira GRW-779 — receiving against an order.
  'This order was cancelled': 'यह ऑर्डर रद्द हो चुका है',
  // QA round 3 (#20) — a batch dated today never was expired.
  'This batch is still in date': 'यह बैच अभी तारीख़ के अंदर है',
  // QA round 3 — a NUL character anywhere (platform-wide), and Find a batch's own limit (30 pages a minute; the file too).
  'That has a hidden character in it. Type it again.': 'इसमें एक छिपा हुआ अक्षर है। इसे फिर से टाइप करें।',
  'Wait a minute, then search again.': 'एक मिनट रुकें, फिर से खोजें।',
  'This order is done. Open it again to add what came.': 'यह ऑर्डर पूरा हो चुका है। आया माल जोड़ने के लिए इसे फिर से खोलें।',
  'Keep the order’s supplier.': 'ऑर्डर वाला सप्लायर ही रखें।',
  'Some of this order came in on another phone. Check what is still to come, then save again.': 'इस ऑर्डर का कुछ माल दूसरे फ़ोन पर दर्ज हो चुका है। जो आना बाकी है उसे जाँचें, फिर से सेव करें।',
  'Nothing came? Close the order or go back': 'कुछ नहीं आया? ऑर्डर बंद करें या वापस जाएं',
  'Nothing has come on this order yet — cancel it instead': 'इस ऑर्डर पर अभी कुछ नहीं आया — इसके बजाय इसे रद्द करें',
  'This order is still open.': 'यह ऑर्डर अभी खुला है।',
  'This order was opened again once already. Make a new order for the rest.': 'यह ऑर्डर एक बार फिर से खोला जा चुका है। बाकी के लिए नया ऑर्डर बनाएं।',
  'Only the owner can open a done order again.': 'पूरा हुआ ऑर्डर सिर्फ़ मालिक फिर से खोल सकते हैं।',
  'Open the order again.': 'ऑर्डर फिर से खोलें।',
  // Jira GRW-781 — goods go back to the supplier.
  'A send-back can only be undone on the day it was made.': 'वापसी सिर्फ़ उसी दिन रद्द हो सकती है जिस दिन की गई थी।',
  'Choose what goes back': 'चुनें कि क्या वापस जाएगा',
  'Choose why it goes back': 'चुनें कि यह क्यों वापस जा रहा है',
  'Only the owner can undo a send-back.': 'वापसी सिर्फ़ मालिक रद्द कर सकते हैं।',
  'Only the owner or a manager can send goods back.': 'माल सिर्फ़ मालिक या मैनेजर वापस भेज सकते हैं।',
  'That product is no longer on this shelf.': 'यह सामान अब इस शेल्फ़ पर नहीं है।',
  'That send-back is not on this delivery any more. Open it again.': 'यह वापसी अब इस डिलीवरी पर नहीं है। पेज फिर से खोलें।',
  'This delivery has no supplier to send it back to. Mark it damaged instead.': 'इस डिलीवरी का कोई सप्लायर नहीं है जिसे वापस भेजें। इसे खराब में लिखें।',
  'Write a few words': 'कुछ शब्द लिखें',
  'Write how many go back (1 or more)': 'कितने वापस जाएंगे, लिखें (1 या ज़्यादा)',
  // Jira GRW-782 — a product's expiry dates and batches.
  'Only the owner or a manager can change expiry dates.': 'एक्सपायरी तारीख सिर्फ़ मालिक या मैनेजर बदल सकते हैं।',
  // Jira GRW-773 · GRW-774 fix pass 2 — QA hunt #1, #2, #3, #6, #8.
  'Only the owner or a manager can switch expiry dates off.': 'एक्सपायरी तारीख सिर्फ़ मालिक या मैनेजर बंद कर सकते हैं।',
  'Some of this order already came. Close it, or add the rest as a new order.': 'इस ऑर्डर का कुछ सामान आ चुका है। इसे बंद करें, या बाकी के लिए नया ऑर्डर बनाएँ।',
  'One payment can be ₹10 crore at most. Choose Part paid or Not paid, then pay the rest from What I owe.':
    'एक भुगतान ज़्यादा से ज़्यादा ₹10 करोड़ का हो सकता है। "कुछ दिए" या "नहीं दिए" चुनें, फिर बाकी "मुझे कितना देना है" से चुकाएँ।',
  'That date is more than 10 years away. Check the year.': 'यह तारीख 10 साल से ज़्यादा आगे की है। साल जाँच लें।',
  // Jira GRW-786 — expiring soon: the filter and the warning window.
  'Choose Expired, This week or Soon': 'एक्सपायर, इस हफ़्ते या जल्द में से चुनें',
  'Choose 1 to 365 days': '1 से 365 दिन चुनें',
  'Only the owner can change when expiry warnings start.': 'एक्सपायरी की चेतावनी कब शुरू हो, यह सिर्फ़ मालिक बदल सकते हैं।',
  'Switch on "Has an expiry date" first.': 'पहले "एक्सपायरी तारीख है" चालू करें।',
  'That size is no longer on this product. Open it again.': 'यह साइज़ अब इस प्रोडक्ट में नहीं है। इसे फिर से खोलें।',
  'That is not a real date': 'यह असली तारीख नहीं है',
  'A batch number is 40 letters at most': 'बैच नंबर ज़्यादा से ज़्यादा 40 अक्षर का होता है',
  'Everything of this from this delivery already went back': 'इस डिलीवरी का यह सारा माल पहले ही वापस जा चुका है',
  'Up to 200 items at once': 'एक बार में 200 चीज़ों तक',
  // Jira GRW-788 — find a batch, and hold it.
  'Only the owner or a manager can find or hold a batch.': 'बैच सिर्फ़ मालिक या मैनेजर ढूँढ या रोक सकते हैं।',
  'Only the owner can download the customers who got a batch.': 'बैच पाने वाले ग्राहकों की लिस्ट सिर्फ़ मालिक डाउनलोड कर सकते हैं।',
  'That batch is not on your shelf any more. Search again.': 'यह बैच अब आपकी शेल्फ़ पर नहीं है। फिर से ढूँढें।',
  'That product was deleted, so there is nothing on the shelf to hold.': 'यह प्रोडक्ट हटा दिया गया है, इसलिए शेल्फ़ पर रोकने को कुछ नहीं है।',
  'Type at least 2 letters': 'कम से कम 2 अक्षर लिखें',
  'Wait a minute, then download again.': 'एक मिनट रुकें, फिर से डाउनलोड करें।',
  // Fix pass (review-api-expiry #5) — the "Date not known" batch is never held; a held batch thrown away says why.
  'Stock with no date or batch number cannot be held. Give it its date first, then hold that batch.': 'बिना तारीख या बैच नंबर वाला स्टॉक होल्ड नहीं हो सकता। पहले उसकी तारीख डालें, फिर उस बैच को होल्ड करें।',
  'Choose why: recalled or damaged': 'वजह चुनें: वापस मँगाया या ख़राब',
  // Jira GRW-780 — What I owe.
  'Only the owner can undo a payment.': 'भुगतान सिर्फ़ मालिक वापस ले सकते हैं।',
  'Only the owner or a manager can pay suppliers.': 'सप्लायर को पैसे सिर्फ़ मालिक या मैनेजर दे सकते हैं।',
  'Pick a due date within a year of the delivery': 'माल आने के एक साल के अंदर की तारीख चुनें',
  'That payment is not on this supplier’s list. Open the page again.': 'यह भुगतान इस सप्लायर की सूची में नहीं है। पेज फिर से खोलें।',
  'The due date can’t be before the delivery date': 'देने की तारीख माल आने की तारीख से पहले नहीं हो सकती',
  'This payment was recorded on another day. Say why you are undoing it.': 'यह भुगतान दूसरे दिन लिखा गया था। वापस लेने की वजह लिखें।',
  'Pays in 0 to 365 days': '0 से 365 दिन लिखें',
  'Choose cash, UPI, bank or cheque': 'नकद, UPI, बैंक या चेक चुनें',
  'Choose Paid in full, Part paid or Not paid': 'पूरे दिए, कुछ दिए या नहीं दिए — चुनें',
  'Write how much you paid, like 2000': 'कितने दिए, लिखें — जैसे 2000',
  'Pick a due date': 'देने की तारीख चुनें',
  'Keep the reason to 200 characters': 'वजह 200 अक्षरों तक रखें',
  // Jira GRW-789 — Expenses.
  'An expense cannot be on a future date.': 'खर्च आज के बाद की तारीख़ का नहीं हो सकता।',
  'Only a salary has a month.': 'महीना सिर्फ़ तनख़्वाह का होता है।',
  'Only a salary is paid to someone.': 'किसी व्यक्ति को सिर्फ़ तनख़्वाह दी जाती है।',
  'Only the owner or a manager can do this.': 'यह सिर्फ़ मालिक या मैनेजर कर सकते हैं।',
  'Pick a start date.': 'शुरू की तारीख़ चुनें।',
  'Pick an end date.': 'आख़िरी तारीख़ चुनें।',
  'Pick at most one year.': 'ज़्यादा से ज़्यादा एक साल चुनें।',
  'Pick someone from this branch.': 'इस शाखा का कोई व्यक्ति चुनें।',
  'Pick the month this salary is for.': 'चुनें कि यह तनख़्वाह किस महीने की है।',
  'Pick this month or an earlier one.': 'यह महीना या इससे पहले का चुनें।',
  'Pick who was paid.': 'चुनें कि किसे दिया।',
  'That branch is not here.': 'यह शाखा यहाँ नहीं है।',
  'That expense is not here.': 'यह खर्च यहाँ नहीं है।',
  'The desk cannot add a salary. Ask the owner or a manager.': 'काउंटर तनख़्वाह नहीं जोड़ सकता। मालिक या मैनेजर से कहें।',
  'The desk cannot add expenses. Ask the owner or a manager.': 'काउंटर खर्च नहीं जोड़ सकता। मालिक या मैनेजर से कहें।',
  'The end date is before the start date.': 'आख़िरी तारीख़ शुरू की तारीख़ से पहले है।',
  'Type the name of who was paid.': 'जिसे दिया उसका नाम लिखें।',
  // Jira GRW-794 — the payout check's refusals.
  'Attach the payout file (.xlsx or .csv).': 'पेआउट फ़ाइल लगाएँ (.xlsx या .csv)।',
  'Choose Swiggy, Zomato or both.': 'Swiggy, Zomato या दोनों चुनें।',
  'Choose a start day before the end day.': 'शुरू का दिन आख़िरी दिन से पहले चुनें।',
  'Choose the branch this file is for.': 'चुनें कि यह फ़ाइल किस ब्रांच की है।',
  'No file has named that outlet yet.': 'अभी तक किसी फ़ाइल में यह आउटलेट नहीं आया।',
  'Only the owner can do this.': 'यह सिर्फ़ मालिक कर सकते हैं।',
  'That file is over 10 MB. Download one week at a time.': 'यह फ़ाइल 10 MB से बड़ी है। एक बार में एक हफ़्ते की फ़ाइल डाउनलोड करें।',
  'Unknown group.': 'यह समूह नहीं पहचाना।',
  // Owner, 2026-12-26 — a paid bill edited (`modules/booking/bill-edit.ts`).
  'Only the owner or a manager can change a paid bill': 'पैसे लिए जा चुके बिल को केवल मालिक या मैनेजर बदल सकते हैं',
  'A bill can only be changed on the day it was made': 'बिल उसी दिन बदला जा सकता है जिस दिन वह बना था',
  'Type the discount in rupees, like 200': 'छूट रुपयों में लिखें, जैसे 200',
  'Say how the discount went back to the customer': 'बताएँ कि छूट के पैसे ग्राहक को कैसे लौटाए गए',
  'Choose how the bill was paid': 'चुनें कि बिल के पैसे कैसे दिए गए',
  'Add a discount or change how it was paid': 'छूट जोड़ें या पैसे देने का तरीका बदलें',
  'That request id was already used for something else': 'यह अनुरोध पहले किसी और काम के लिए भेजा जा चुका है',
  'That request id was already used for a different change': 'यह अनुरोध पहले किसी दूसरे बदलाव के लिए भेजा जा चुका है',
  'This bill has nothing on it to change': 'इस बिल में बदलने के लिए कुछ नहीं है',
  'Only the owner can change how a bill was paid': 'पैसे देने का तरीका केवल मालिक बदल सकते हैं',
  'This bill was paid in parts, so how it was paid cannot be changed here': 'इस बिल के पैसे कई तरीकों से दिए गए थे, इसलिए यहाँ तरीका नहीं बदला जा सकता',
  'Only the owner can make a bill free': 'बिल मुफ़्त केवल मालिक कर सकते हैं',
  'Say why the bill is free': 'बताएँ कि बिल मुफ़्त क्यों है',
  'Nothing to change: it already says that': 'बदलने को कुछ नहीं: बिल में पहले से यही लिखा है',
  'An order from a delivery app or marketplace is changed by the app, not here': 'डिलीवरी ऐप या मार्केटप्लेस का ऑर्डर उसी ऐप में बदला जाता है, यहाँ नहीं',
  'This bill is not paid yet: change it on the bill itself': 'इस बिल के पैसे अभी नहीं मिले हैं: इसे बिल पर ही बदलें',
  'This visit was cancelled': 'यह विज़िट रद्द हो चुकी है',
  'This visit is not finished yet: change it at the till': 'यह विज़िट अभी पूरी नहीं हुई है: इसे बिलिंग पर बदलें',
  'Keep the reason under 240 letters': 'कारण 240 अक्षरों से कम रखें',
  'You can change bills only at your own branch.': 'आप केवल अपनी शाखा के बिल बदल सकते हैं।',
  'You can change a paid bill only at your own branch.': 'आप पैसे लिए जा चुके बिल केवल अपनी शाखा में बदल सकते हैं।',
  'Say why the discount is given': 'बताएँ कि छूट क्यों दी गई',
};

/**
 * Jira GRW-678 (RET-01) — the two sentences that carry a number and a name, so cannot be looked up whole.
 *
 * "Only 3 left of White Shirt" and "White Shirt is out of stock". The name is the shop's own word for the thing and
 * stays exactly as the shop wrote it; only the sentence around it changes language. Anchored at both ends, and the
 * name may contain anything, so a product called "Only 2 left of everything" is still read from the outside in.
 */
function localiseStockMessage(message: string): string | null {
  const few = /^Only (\d+) left of (.+)$/s.exec(message);
  if (few) return `${few[2]}: सिर्फ़ ${few[1]} बचे हैं`;
  const none = /^(.+) is out of stock$/s.exec(message);
  if (none) return `${none[1]}: स्टॉक ख़त्म है`;
  return null;
}

/** The sentence in the visitor's language when it is known; otherwise exactly what the server said. */
/**
 * Jira GRW-718 · GRW-719 — the table sentences that name a table, an area or a count. Each is one fixed shape with the
 * name or number in it, so it is matched as a shape and the name is kept as typed.
 */
const TABLE_MESSAGES: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  // QA, 2026-12-29 — a return of a piece another screen returned first.
  [/^(.+) has already been returned in full$/s, (m) => `${m[1]} पूरा वापस हो चुका है`],
  [/^Only (\d+) of (.+) can still be returned on this bill$/s, (m) => `इस बिल पर ${m[2]} में से अब सिर्फ़ ${m[1]} वापस हो सकता है`],
  // Retail hardening 2026-11-28 — one size of a product on two rows of a delivery file.
  // Jira GRW-775 FR-04 — a Supplier column that would make too many new suppliers.
  // Jira GRW-776 — a delivery line refused by name, and a delivery whose stock was already sold.
  [/^(.+) is not on sale\. Put it back on sale first, then add it\.$/s, (m) => `${m[1]} बिक्री पर नहीं है। पहले उसे फिर से बिक्री पर लगाएँ, फिर जोड़ें।`],
  [/^Pick a size of (.+)\.$/s, (m) => `${m[1]} का साइज़ चुनें।`],
  [/^(.+) is no longer sold in that size\. Take that line off\.$/s, (m) => `${m[1]} अब उस साइज़ में नहीं बिकता। वह लाइन हटा दें।`],
  [/^(\d+) of these are already sold — change the count instead$/s, (m) => `इनमें से ${m[1]} पहले ही बिक चुके हैं — इसके बजाय गिनती बदलें`],
  // QA round 3 (#20) — the API's newer sentence: the pieces may have been thrown away, not sold.
  [/^(\d+) of these are already sold or thrown away — change the count instead$/s, (m) => `इनमें से ${m[1]} पहले ही बिक चुके हैं या फेंके जा चुके हैं — इसके बजाय गिनती बदलें`],
  [/^That file would add (\d+) new suppliers — check which column is the Supplier\.$/s, (m) => `इस फ़ाइल से ${m[1]} नए सप्लायर बन जाएँगे — देखें कि सप्लायर वाला कॉलम कौन-सा है।`],
  // Fix pass (GRW-783) — dates sent for a line that came in before its product kept dates.
  [/^(.+) came in before dates were switched on, so dates can't be added to it here\. Leave its dates empty, or split them on the product\.$/s, (m) => `${m[1] === 'This line' ? 'यह लाइन' : m[1]} तारीखें चालू होने से पहले आया था, इसलिए यहाँ इसमें तारीखें नहीं जुड़ सकतीं। इसकी तारीखें खाली छोड़ें, या प्रोडक्ट पर उन्हें बाँटें।`],
  // Jira GRW-778 — one product on two lines of an order.
  [/^(.+) is on the order twice\.$/s, (m) => `${m[1]} ऑर्डर में दो बार है।`],
  // Jira GRW-779 — a delivery against an order comes from the order's supplier.
  [/^This order is to (.+)\. Keep that supplier\.$/s, (m) => `यह ऑर्डर ${m[1]} को है। वही सप्लायर रखें।`],
  [/^"(.+)" size (.+) is in the file twice$/s, (m) => `"${m[1]}" का साइज़ ${m[2]} फ़ाइल में दो बार है`],
  // Retail QA 2026-12-29 (blind QA) — a file's row that names its product: `पंक्ति 1: "Hockey Stick 6" is already on this branch's shelf`.
  [/^"(.+)" is in the file twice$/s, (m) => `"${m[1]}" फ़ाइल में दो बार है`],
  [/^"(.+)" is already on this branch's shelf$/s, (m) => `"${m[1]}" इस ब्रांच की शेल्फ़ पर पहले से है`],
  [/^"(.+)" is already on this branch's menu$/s, (m) => `"${m[1]}" इस ब्रांच के मेन्यू में पहले से है`],
  // Jira GRW-734 — a dish with sizes takes an area's % change.
  [/^(.+) has sizes\. It takes the area’s % change, not one price\.$/s, (m) => `${m[1]} के साइज़ हैं। इस पर एरिया का % बदलाव लगता है, एक कीमत नहीं।`],
  // Jira GRW-735 — a coupon that is not good on this bill. The date and the amount stay as the server wrote them.
  [/^That code ended on (.+)$/s, (m) => `यह कोड ${m[1]} को ख़त्म हो गया`],
  [/^That code starts on (.+)$/s, (m) => `यह कोड ${m[1]} से शुरू होगा`],
  [/^This code needs a bill of (.+)$/s, (m) => `इस कोड के लिए बिल कम से कम ${m[1]} का होना चाहिए`],
  [/^(.+) has an open bill\. Settle it first\.$/s, (m) => `${m[1]} का बिल अभी खुला है। पहले उसे निपटाएँ।`],
  // Jira GRW-733 — kitchen stations.
  [/^A station name is at most (\d+) letters$/s, (m) => `स्टेशन का नाम ज़्यादा से ज़्यादा ${m[1]} अक्षरों का हो`],
  [/^(.+) is already a station at this branch\.$/s, (m) => `${m[1]} इस ब्रांच में पहले से एक स्टेशन है।`],
  [/^A branch can have at most (\d+) stations\.$/s, (m) => `एक ब्रांच में ज़्यादा से ज़्यादा ${m[1]} स्टेशन हो सकते हैं।`],
  // Jira GRW-732 — a Seated table (guests sat, no order yet).
  [/^(.+) has guests seated\. Free it first\.$/s, (m) => `${m[1]} पर मेहमान बैठे हैं। पहले उसे खाली करें।`],
  [/^(.+) has guests seated\. Pick a free table\.$/s, (m) => `${m[1]} पर मेहमान बैठे हैं। कोई खाली टेबल चुनें।`],
  [/^(.+) was just taken\. Pick another table\.$/s, (m) => `${m[1]} अभी-अभी किसी और ने ले ली। दूसरी टेबल चुनें।`],
  [/^(.+) has an order\. Open its bill instead\.$/s, (m) => `${m[1]} पर ऑर्डर हो चुका है। उसका बिल खोलें।`],
  [/^(.+) is already used at this branch\.$/s, (m) => `${m[1]} इस ब्रांच में पहले से है।`],
  [/^(.+) still has (\d+) tables?\. Move or remove them first\.$/s, (m) => `${m[1]} में अभी ${m[2]} टेबल हैं। पहले उन्हें हटाएँ या दूसरे एरिया में ले जाएँ।`],
  [/^(\d+) tables? still ha(?:s|ve) (?:an )?open bills?\. Settle them before switching Table orders off\.$/s, (m) => `${m[1]} टेबल का बिल अभी खुला है। टेबल ऑर्डर बंद करने से पहले उन्हें निपटाएँ।`],
  // Review of the overnight stack — L4 (Seated tables block switching Table orders off) and L5 (a move into an area with other prices).
  [/^(\d+) tables? ha(?:s|ve) guests seated\. Free (?:it|them) before switching Table orders off\.$/s, (m) => `${m[1]} टेबल पर मेहमान बैठे हैं। टेबल ऑर्डर बंद करने से पहले उन्हें खाली करें।`],
  [/^Ask the manager to move this table to (.+), its prices are different\.$/s, (m) => `इस टेबल को ${m[1]} में ले जाने के लिए मैनेजर से कहें, वहाँ के दाम अलग हैं।`],
  [/^A branch can have at most (\d+) tables\.$/s, (m) => `एक ब्रांच में ज़्यादा से ज़्यादा ${m[1]} टेबल हो सकती हैं।`],
  // Jira GRW-712 — a choice group's own words ("Pick one Spice").
  [/^Pick one (.+)$/s, (m) => `${m[1]} में से एक चुनें`],
  [/^Pick at most (\d+) in (.+)$/s, (m) => `${m[2]} में से ज़्यादा से ज़्यादा ${m[1]} चुनें`],
  [/^Pick at least (\d+) in (.+)$/s, (m) => `${m[2]} में से कम से कम ${m[1]} चुनें`],
  // Jira GRW-722 — moving a party and joining two tables.
  [/^(.+) has no open bill\.$/s, (m) => `${m[1]} पर कोई खुला बिल नहीं है।`],
  [/^(.+) already has guests\. Join the two tables instead\.$/s, (m) => `${m[1]} पर पहले से मेहमान हैं। दोनों टेबल जोड़ दें।`],
  [/^(.+) has no open bill\. Move the guests there instead\.$/s, (m) => `${m[1]} पर कोई खुला बिल नहीं है। मेहमानों को वहाँ ले जाएँ।`],
  [/^(.+) has a payment — settle it first\.$/s, (m) => `${m[1]} पर पैसे लिए जा चुके हैं — पहले बिल पूरा करें।`],
  // QA, 2026-12-29 — a name given to a number that is already a customer with no name. The word is the business's own.
  [/^(\+91 \d{5} \d{5}) is already a (.+) with no name\. Add the name on the \2’s own page\.$/s, (m) => {
    const who = { guest: 'मेहमान', patient: 'मरीज़', buyer: 'ख़रीदार' }[m[2]!] ?? 'ग्राहक';
    return `${m[1]} पहले से ${who} है, बिना नाम के। नाम उस ${who} के अपने पेज पर जोड़ें।`;
  }],
  // QA, 2026-12-29 — a deleted customer's number, in the business's own word, and what this login can do about it.
  [/^That number belongs to an? (.+) who was deleted\. (Restore them first, or use|Use) a different number\.$/s, (m) => {
    const who = { guest: 'मेहमान', patient: 'मरीज़', buyer: 'ख़रीदार' }[m[1]!] ?? 'ग्राहक';
    const next = { R: 'पहले उन्हें वापस लाएँ, या दूसरा नंबर इस्तेमाल करें।', U: 'दूसरा नंबर इस्तेमाल करें।' }[m[2]![0] as 'R' | 'U'];
    return `यह नंबर एक हटाए गए ${who} का है। ${next}`;
  }],
  // Owner, 2026-12-26 — a paid bill edited: the two refusals that carry a number.
  [/^A bill can be changed for (\d+) days after it was made$/s, (m) => `बिल बनने के ${m[1]} दिन तक ही बदला जा सकता है`],
  [/^The discount can be at most what is left of the bill, (₹[\d,.]+)$/s, (m) => `छूट बिल की बची रकम से ज़्यादा नहीं हो सकती, ${m[1]}`],
  // QA 2026-12-29 — a booking's payment changed and sent again, in the business's own word for a booking.
  [/^Payment for this (.+) was already taken, the way you first sent it\. What you changed since was not saved\. Open the \1 to see how it was paid\.$/s, () => 'यह भुगतान पहले ही लिया जा चुका है, जैसा आपने पहली बार भेजा था। बाद में जो बदला, वह सेव नहीं हुआ। भुगतान कैसे हुआ, यह बुकिंग में देखें।'],
];

function localiseTableMessage(message: string): string | null {
  for (const [shape, say] of TABLE_MESSAGES) {
    const m = shape.exec(message);
    if (m) return say(m);
  }
  return null;
}

export function localiseApiMessage(message: string, lang: string): string {
  if (lang !== 'hi') return message;
  const known = API_MESSAGES_HI[message];
  if (known) return known;
  const stock = localiseStockMessage(message);
  if (stock) return stock;
  const table = localiseTableMessage(message);
  if (table) return table;
  // "Row 12: An HSN code is 4 to 8 digits" — a spreadsheet import names the row, then says why. The "why" is one of the
  // sentences above, so it is translated on its own and the row keeps its number.
  const row = /^Row (\d+): (.+)$/s.exec(message);
  // A reason with the row's own name in it ("Gel" is in the file twice) is one of the shapes, not one of the sentences.
  return row ? `पंक्ति ${row[1]}: ${API_MESSAGES_HI[row[2]!] ?? localiseTableMessage(row[2]!) ?? row[2]}` : message;
}

/**
 * Jira GRW-478 — the guard's bare refusals, which carry a code and no sentence (BR-03: it does not say why a token
 * failed). A screen showed the code itself — "forbidden", "unauthorized". These are the dashboard's own words for
 * them, not server sentences, so they live apart from `API_MESSAGES_HI` and its "key must exist in src/" guard.
 */
const BARE_REFUSALS: Record<string, { en: string; hi: string }> = {
  forbidden: { en: 'You do not have access to this.', hi: 'आपको इसकी अनुमति नहीं है।' },
  unauthorized: { en: 'You have been signed out. Please sign in again.', hi: 'आप साइन आउट हो गए हैं। कृपया फिर से साइन इन करें।' },
  // The browser's own (`NOT_RENEWED`, session-renewal.ts): the sign-in could not be renewed just now, so nothing was done.
  session_not_renewed: { en: 'Your sign-in could not be checked just now, so nothing was saved. Try again in a moment.', hi: 'अभी आपका साइन इन जाँचा नहीं जा सका, इसलिए कुछ सेव नहीं हुआ। थोड़ी देर में फिर से कोशिश करें।' },
};

export function bareRefusalMessage(code: string, lang: string): string | null {
  const words = BARE_REFUSALS[code];
  return words ? (lang === 'hi' ? words.hi : words.en) : null;
}

/**
 * What an owner is told when a request failed and the response carried no sentence at all — a proxy's 502, a
 * dropped connection's empty body. It used to be the request path and status (`/api/v1/… failed: 502`), which is
 * for a developer and was shown in the owner's own sheet. The status stays on `ApiError.status` for whoever
 * needs to branch on it.
 */
export function genericFailureMessage(lang: string): string {
  return lang === 'hi' ? 'कुछ गड़बड़ हो गई। कृपया फिर से कोशिश करें।' : 'Something went wrong. Please try again.';
}
