'use client';

import { createElement, useState } from 'react';
import { readPhoto } from '../lib/till-copy';
import { photoSeen } from '../lib/till-photos';
import type { Product } from '../lib/api-types';
import { IconProducts } from './icons';
import { LINE_ICONS } from './line-icons';
import { useAreas } from './SessionProvider';
import { hasOrderQueue } from '../lib/areas';

export type ProductGraphicKind =
  | 'shirt'
  | 'blazer'
  | 'trousers'
  | 'tie'
  | 'belt'
  | 'backpack'
  | 'handbag'
  | 'shoes'
  | 'socks'
  | 'ball'
  | 'bottle'
  // Owner, 2026-12-27 — a clothes shop's suits and sarees, a sports shop's rackets, bats, weights and board games, and a
  // plain price tag for whatever the rules do not know (it was a bottle, so a Banarasi silk suit showed a bottle).
  | 'dress'
  | 'racket'
  | 'bat'
  | 'dumbbell'
  | 'game'
  | 'gift'
  | 'tag'
  // Owner, 2026-12-27 — a product whose name says nothing the rules know: its initials on a coloured tile, never a guess.
  | 'initials'
  | 'bowl'
  | 'bread'
  | 'rice'
  | 'drink'
  | 'dessert'
  | 'skewer'
  | 'drumstick'
  | 'fish'
  | 'fries'
  | 'egg'
  | 'noodles'
  | 'handi'
  // Kitchen stock's ingredients (inventory/ingredient-graphic.ts); no product resolves to these.
  | 'milk'
  | 'leaf'
  | 'chili'
  | 'grain'
  | 'oil'
  | 'jar'
  | 'box'
  // An order's kind on the Orders list (orders/order-tile.ts): eaten here, taken away, brought on a bike.
  | 'cutlery'
  | 'bag'
  | 'scooter';

export type ProductGraphicTone = 'green' | 'blue' | 'amber' | 'purple' | 'rose';

const TONES: readonly ProductGraphicTone[] = ['green', 'blue', 'amber', 'purple', 'rose'];

/**
 * Matches a product's name and category to an illustrated inline SVG graphic and a soft colour family,
 * so a shelf or till with no uploaded photographs still looks visual and scannable at a glance.
 * Vertical-neutral: covers apparel, bags, accessories, footwear, bottles/cosmetics, food, and general retail.
 *
 * Food was added with the restaurant vertical, whose Menu screen is sixty-nine rows a kitchen reads every day: a
 * bottle beside "Aloo Gobi" is the opposite of scannable. Order matters three times over — `ice cream` is matched
 * BEFORE the bottle rule, whose `cream` means a face cream to a salon; `water` is matched AFTER it, so a uniform
 * shop's "Water Bottle" is still a bottle; and the savoury rules come after the APPAREL rule, because `chinese`,
 * `tikka` and `tea` are all words a clothes or jewellery shop uses ("Chinese Collar Shirt", a maang tikka, a tea
 * towel) and the garment is what it means there. Everything else about this function is unchanged.
 */
export function resolveProductGraphic(
  product: {
    name?: string | null;
    categoryName?: string | null;
  },
  /** A kitchen's dish (a business whose orders go to a queue): an unknown name falls back to a bowl, not a bottle. */
  opts: { kitchen?: boolean } = {},
): { kind: ProductGraphicKind; tone: ProductGraphicTone } {
  const hay = `${product.name ?? ''} ${product.categoryName ?? ''}`.toLowerCase();

  if (/\b(belt|strap|buckle)s?\b/.test(hay)) return { kind: 'belt', tone: 'amber' };
  if (/\b(tie|necktie|cravat|lanyard|ribbon)s?\b/.test(hay)) return { kind: 'tie', tone: 'rose' };
  if (/\b(fancy\s*bag|hand\s*bag|tote|purse|pouch|clutch|duffel)s?\b/.test(hay)) return { kind: 'handbag', tone: 'purple' };
  if (/\b(bag|backpack|rucksack|satchel|kitbag)s?\b/.test(hay)) return { kind: 'backpack', tone: 'blue' };
  // A man's suit or a sherwani is a jacket; any other suit in an Indian shop is a salwar suit, drawn as the dress below.
  if (/\b(sherwani|blazer|coat|jacket|sweater|cardigan|hoodie|vest|waistcoat)s?\b/.test(hay) || (/\bsuits?\b/.test(hay) && /\b(men'?s?|gents|formal|[23][\s-]?piece|tuxedo)\b/.test(hay))) {
    return { kind: 'blazer', tone: 'purple' };
  }
  if (/\b(suit|saree|sari|lehenga|lehnga|ghagra|choli|dupatta|salwar|anarkali|gown|dress|frock|kaftan|nighty|nightie)s?\b/.test(hay)) return { kind: 'dress', tone: 'rose' };
  if (/\b(trouser|pant|jean|short|skirt|chino|legging|bottom|lower|trackpant)s?\b/.test(hay)) return { kind: 'trousers', tone: 'blue' };
  if (/\b(shoe|sneaker|boot|sandal|loafer|footwear|slipper|canvas)(es|s)?\b/.test(hay)) return { kind: 'shoes', tone: 'amber' };
  if (/\b(sock|stocking|anklet|cap|hat|badge|crest|glove|scarf|scarves)s?\b/.test(hay)) return { kind: 'socks', tone: 'rose' };
  // A ball, by the product's NAME only: a sports shop's "Football" category also holds its shin guards and cones, and
  // they are not balls. Before the bottle fallback, which drew a football and a tube of shuttlecocks as bottles.
  const named = (product.name ?? '').toLowerCase();
  // Not a ball's pump, needle or net: "Ball Hand Pump" drew a football.
  if (/\b(ball|football|shuttlecock|shuttle)s?\b/.test(named) && !/\b(pump|needle|net|holder|stand|bag)s?\b/.test(named)) return { kind: 'ball', tone: 'green' };
  // A sports shop's own shapes, by the NAME (a "Cricket" category also holds the helmet and the pads).
  if (/\b(racket|racquet)s?\b/.test(named)) return { kind: 'racket', tone: 'blue' };
  if (/\bbats?\b/.test(named)) return { kind: 'bat', tone: 'amber' };
  if (/\b(dumbbell|kettlebell|barbell|weight plate|weights)s?\b/.test(named)) return { kind: 'dumbbell', tone: 'purple' };
  if (/\b(gift|voucher|hamper)s?\b/.test(named)) return { kind: 'gift', tone: 'rose' };
  if (/\b(chess|carrom|ludo|board game|scrabble|monopoly|jenga|puzzle|playing cards)s?\b/.test(named)) return { kind: 'game', tone: 'green' };
  /*
   * Owner, 2026-11-21 — a dish named in Hindi gets its drawing too (it fell through to the bottle). Matched on the NAME,
   * before the English rules, since its section is often still English ("पनीर टिक्का" in "Starters"). No `\b`: a word
   * boundary is ASCII-only, so Devanagari words are matched as they are.
   */
  const hiName = product.name ?? '';
  const hi = (re: RegExp) => re.test(hiName);
  if (hi(/आइसक्रीम|आइस क्रीम|कुल्फी|हलवा|जामुन|रसमलाई|रसगुल्ला|खीर|फिरनी|फालूदा|केक|मिठाई|लड्डू|बर्फी|जलेबी/)) return { kind: 'dessert', tone: 'rose' };
  if (hi(/चाय|कॉफ़ी|कॉफी|लस्सी|छाछ|जूस|शरबत|पानी|शेक|सोडा/)) return { kind: 'drink', tone: 'amber' };
  if (hi(/रोटी|नान|पराठा|परांठा|कुलचा|पूरी|भटूरा|डोसा|उत्तपम|इडली|वड़ा|वडा|सैंडविच|बर्गर|पिज़्ज़ा|पिज्जा/)) return { kind: 'bread', tone: 'amber' };
  if (hi(/मछली|झींगा|फ़िश|फिश/)) return { kind: 'fish', tone: 'blue' };
  if (hi(/तंदूरी चिकन|लॉलीपॉप|विंग्स/)) return { kind: 'drumstick', tone: 'amber' };
  if (hi(/फ्राइज़|फ्राइज/)) return { kind: 'fries', tone: 'amber' };
  if (hi(/अंडा|अंडे|ऑमलेट|आमलेट|भुर्जी/)) return { kind: 'egg', tone: 'amber' };
  if (hi(/टिक्का|कबाब|सीख/) && !hi(/मसाला|मखनी|करी|बटर/)) return { kind: 'skewer', tone: 'amber' };
  if (hi(/नूडल्स|चाउमीन|चाऊमीन|पास्ता|मैगी/)) return { kind: 'noodles', tone: 'green' };
  if (hi(/दाल|करी|कोरमा|कोफ़्ता|कोफ्ता|छोले|राजमा|सब्ज़ी|सब्जी|आलू|गोभी|पालक|भिंडी|मखनी|मसाला|कढ़ाई|कड़ाही/) && !hi(/पापड़/)) return { kind: 'handi', tone: 'amber' };
  if (hi(/चावल|बिरयानी|पुलाव|खिचड़ी/)) return { kind: 'rice', tone: 'green' };
  if (hi(/पनीर|सूप|सलाद|थाली|मोमो|रोल|मंचूरियन|चिली/)) return { kind: 'bowl', tone: 'green' };

  // Before the bottle rule: `cream` there means a face cream, and an ice cream is not one.
  if (/\b(ice\s*cream|kulfi|halwa|jamun|rasmalai|rasgulla|brownie|pastry|cake|falooda|phirni|kheer|dessert|sundae)s?\b/.test(hay)) {
    return { kind: 'dessert', tone: 'rose' };
  }
  if (/\b(bottle|flask|sipper|shampoo|conditioner|serum|oil|cream|lotion|wash|gel|spray|toner|mask)s?\b/.test(hay)) {
    return { kind: 'bottle', tone: 'blue' };
  }
  if (/\b(shirt|t-shirt|tee|top|kurta|kurti|blouse|tunic|polo|jersey|uniform)s?\b/.test(hay)) return { kind: 'shirt', tone: 'green' };
  // A clothes shop's own section names: what the rules above did not place is still a garment, not a bottle.
  if (/\b(clothing|clothes|apparel|garments?|fashion|ethnic|textiles?|fabrics?|menswear|womenswear|kidswear)\b/.test(hay)) return { kind: 'shirt', tone: 'green' };
  // After it, so a uniform shop's "Water Bottle" stays a bottle while a kitchen's "Mineral Water" is a drink.
  if (/\b(chai|tea|coffee|latte|lassi|juice|soda|shake|smoothie|chaas|buttermilk|cola|drink|mocktail|water|beverage)s?\b/.test(hay)) {
    return { kind: 'drink', tone: 'amber' };
  }
  if (/\b(naan|roti|paratha|kulcha|bread|chapati|poori|puri|bhatura|dosa|uttapam|idli|vada|sandwich|burger|pizza|toast)s?\b/.test(hay)) {
    return { kind: 'bread', tone: 'amber' };
  }
  /*
   * Owner, 2026-11-20 ("go with B") — a dish's own drawing, so sixty-nine starters and curries are not one bowl. Read
   * from the dish's NAME only: its section ("Starters", "Chinese") says nothing about what is on the plate. A curry
   * made from a tikka is a curry, so the skewer gives way to masala, butter, gravy and makhani.
   */
  const dish = (product.name ?? '').toLowerCase();
  if (/\b(fish|prawns?|jhinga|pomfret|surmai|seafood|crab)\b/.test(dish)) return { kind: 'fish', tone: 'blue' };
  if (/\b(tandoori chicken|lollipop|wings?|drumsticks?|leg piece|fried chicken|chicken 65)\b/.test(dish)) {
    return { kind: 'drumstick', tone: 'amber' };
  }
  if (/\b(fries|chips|wedges|finger chips)\b/.test(dish)) return { kind: 'fries', tone: 'amber' };
  if (/\b(eggs?|anda|omelett?e|bhurji)\b/.test(dish)) return { kind: 'egg', tone: 'amber' };
  if (/\b(tikka|kaa?bab|kebab|seekh|shashlik|tangdi)\b/.test(dish) && !/\b(masala|butter|gravy|makhani|curry|lababdar)\b/.test(dish)) {
    return { kind: 'skewer', tone: 'amber' };
  }
  if (/\b(noodles?|chow\s*mein|hakka|pasta|ramen|maggi)\b/.test(dish)) return { kind: 'noodles', tone: 'green' };
  // A curry in its pot, so a main course does not wear the starter's bowl. Not "Papad Masala", which is a starter.
  if (/\b(curry|dal|daal|makhani|korma|kofta|kadh?ai|chole|rajma|gravy|lababdar|butter chicken|masala|sabzi|sabji|aloo|gobi|palak|bhindi)\b/.test(dish) && !/\bpapad\b/.test(dish)) {
    return { kind: 'handi', tone: 'amber' };
  }
  if (/\b(rice|biryani|pulao|pulav|khichdi|noodle|pasta|hakka)s?\b/.test(hay)) {
    return { kind: 'rice', tone: 'green' };
  }
  if (/\b(curry|masala|dal|daal|gravy|soup|kofta|chole|chana|sabzi|sabji|korma|rogan|josh|paneer|tikka|kabab|kebab|manchurian|thali|platter|starter|main\s*course|chinese|fries|roll|momo|wrap|salad)s?\b/.test(hay)) {
    return { kind: 'bowl', tone: 'green' };
  }

  // Owner, 2026-11-21 — a kitchen's dish the rules do not know ("Chef's Special", "Family Combo") is a bowl, not a bottle.
  if (opts.kitchen) return { kind: 'bowl', tone: 'green' };

  // Deterministic colour fallback from the product's name so unphotographed items stay distinct
  let hash = 0;
  for (let i = 0; i < hay.length; i += 1) {
    hash = (hash * 31 + hay.charCodeAt(i)) >>> 0;
  }
  const tone = hay.trim().length > 0 ? TONES[hash % TONES.length]! : 'green';
  return { kind: 'initials', tone };
}

/** Up to two letters for a product with no photo and no known shape: "Mystery Box" → "MB", "Chai" → "C", "गुड़" → "गु". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  // A whole letter, with its vowel sign: "गु", not a bare "ग" and a stray mark.
  const first = (w: string) => (w.match(/^[^\p{L}\p{N}]*([\p{L}\p{N}][\p{M}]*)/u)?.[1] ?? '').toLocaleUpperCase();
  return words.slice(0, 2).map(first).join('') || '?';
}

/** The drawing alone, for a tile that is not a product's (Inventory's ingredient tile). */
export function GraphicSvg({ kind }: { kind: ProductGraphicKind }) {
  const base = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  // Owner, 2026-12-27 — the modern line set (line-icons.ts); the drawings below are the shapes it has no icon for.
  const line = (LINE_ICONS as Record<string, ReadonlyArray<readonly [string, Readonly<Record<string, string | number>>]>>)[kind];
  if (line) return <svg {...base}>{line.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}</svg>;

  switch (kind) {
    case 'trousers':
      return (
        <svg {...base}>
          <path d="M7 4h10l1 16h-4.2L12 10.5 10.2 20H6L7 4Z" />
          <line x1="7" y1="7" x2="17" y2="7" />
          <line x1="12" y1="4" x2="12" y2="7" />
        </svg>
      );
    case 'tie':
      return (
        <svg {...base}>
          <path d="M9.5 4h5l-1 3.5h-3L9.5 4Z" />
          <path d="M10.5 7.5h3L15 17l-3 3.5L9 17l1.5-9.5Z" />
          <line x1="10.2" y1="12" x2="13.8" y2="10.5" />
          <line x1="9.8" y1="15.5" x2="14.2" y2="14" />
        </svg>
      );
    case 'belt':
      return (
        <svg {...base}>
          <rect x="2" y="9" width="20" height="6" rx="1.5" />
          <rect x="7.5" y="7.5" width="6" height="9" rx="1.5" />
          <line x1="10.5" y1="12" x2="13.5" y2="12" />
          <circle cx="16.8" cy="12" r="0.7" fill="currentColor" />
          <circle cx="19" cy="12" r="0.7" fill="currentColor" />
        </svg>
      );
    case 'socks':
      return (
        <svg {...base}>
          <path d="M10 4h5v8.5c0 2-1.2 3.2-3 4.2l-2.5 1.3a2.5 2.5 0 0 1-3.5-2.2c0-1 .6-1.9 1.5-2.3L10 12V4Z" />
          <line x1="10" y1="7" x2="15" y2="7" />
        </svg>
      );
    case 'skewer':
      return (
        <svg {...base}>
          <line x1="3.5" y1="20.5" x2="20.5" y2="3.5" />
          <rect x="5.4" y="13.4" width="5.2" height="5.2" rx="1.5" transform="rotate(45 8 16)" />
          <rect x="9.4" y="9.4" width="5.2" height="5.2" rx="1.5" transform="rotate(45 12 12)" />
          <rect x="13.4" y="5.4" width="5.2" height="5.2" rx="1.5" transform="rotate(45 16 8)" />
        </svg>
      );
    case 'fries':
      return (
        <svg {...base}>
          <path d="M8 10V5" />
          <path d="M10.7 10V3.5" />
          <path d="M13.3 10V4.5" />
          <path d="M16 10V6" />
          <path d="M5.5 10h13l-1.6 10.5H7.1Z" />
        </svg>
      );
    case 'noodles':
      return (
        <svg {...base}>
          <path d="M3.5 12h17a8.5 8.5 0 0 1-17 0Z" />
          <path d="M7.5 12c0-1.6 1.4-1.8 1.4-3.4" />
          <path d="M11 12c0-1.6 1.4-1.8 1.4-3.4" />
          <path d="M14 9.5 20.5 3" />
          <path d="M15.8 10.6 21.5 5" />
        </svg>
      );
    case 'rice':
      return (
        <svg {...base}>
          <path d="M4.5 12.5h15a7.5 7.5 0 0 1-7.5 7 7.5 7.5 0 0 1-7.5-7Z" />
          <path d="M6.5 12.5c1-3.6 3-5.4 5.5-5.4s4.5 1.8 5.5 5.4" />
          <line x1="9.5" y1="9.5" x2="9.5" y2="10.6" />
          <line x1="12" y1="8.8" x2="12" y2="10" />
          <line x1="14.5" y1="9.5" x2="14.5" y2="10.6" />
        </svg>
      );
    case 'dress':
      // A dress on its straps, in the line set's hand: a suit, a saree, a lehenga.
      return (
        <svg {...base}>
          <path d="M9 2v3M15 2v3" />
          <path d="M9 5c1.2 1 4.8 1 6 0l1.5 4-1.5 1.5L19 21H5l4-10.5L7.5 9Z" />
          <path d="M9 10.5h6" />
        </svg>
      );
    case 'racket':
      return (
        <svg {...base}>
          <ellipse cx="14.6" cy="9.4" rx="4.8" ry="6" transform="rotate(45 14.6 9.4)" />
          <path d="M11.2 12.8 4 20" />
          <path d="M12.4 7.2l4.4 4.4M14.6 5.6l3.8 3.8M10.8 9.4l3.8 3.8" />
        </svg>
      );
    case 'bat':
      return (
        <svg {...base}>
          <path d="M17.2 3.6l3.2 3.2-9.6 9.6-3.2-3.2Z" />
          <path d="M9.2 14.8 4 20" />
          <path d="M15.5 6.8l1.7 1.7" />
        </svg>
      );
    case 'bottle':
    default:
      return <IconProducts />;
  }
}

/**
 * Owner, 2026-10-18 — a product's picture: its own upload, or a plain tile with a drawing on it (a price tag when
 * nothing in its name is known, since 2026-12-27).
 *
 * It used to fall back to `/service-photos/default.jpg`, a photograph of a salon's interior, so a shelf of twenty
 * products that nobody had photographed showed the same room twenty times, on the till and in production. A
 * product has no pack and no category photo to fall back on; an honest empty tile says "no picture yet".
 *
 * Owner, 2026-10-22 — when no photo is uploaded and the product has a name or category, `resolveProductGraphic`
 * picks an illustrated inline SVG graphic and a soft colour backdrop so the shelf and POS grid stay scannable.
 *
 * `className` is the screen's own photo class (it carries the size and the radius), so the empty tile and the
 * picture take exactly the same room. Lists and tiles load their pictures lazily; a header that is on screen the
 * moment its sheet opens passes `eager`.
 */
export function ProductPhoto({
  product,
  className,
  eager = false,
}: {
  product: Pick<Product, 'imageUrl'> & { id?: string; name?: string | null; categoryName?: string | null };
  className: string;
  eager?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  // A kitchen (a business whose orders go to a queue) draws an unknown dish as a bowl, wherever the photo is shown.
  const kitchen = hasOrderQueue(useAreas());
  // The API hands back a URL the browser can load as it is; a photo that fails to load falls back to the drawing.
  const src = product.imageUrl?.trim() || null;
  /** Jira GRW-800 (FR-8) — it did not load: the small copy this till keeps, if it does. */
  const [kept, setKept] = useState<{ of: string; photo: string } | null>(null);
  const { id } = product;
  const lost = async () => {
    const photo = id && src && kept?.of !== src ? await readPhoto(id, src) : null;
    if (src && photo) setKept({ of: src, photo });
    else setFailedUrl(src);
  };
  if (src && failedUrl !== src) {
    const shown = kept?.of === src ? kept.photo : src;
    return <img className={className} src={shown} alt="" loading={eager ? 'eager' : 'lazy'} onLoad={() => id && shown === src && photoSeen(id, src)} onError={() => void lost()} />;
  }
  const { kind, tone } = resolveProductGraphic(product, { kitchen });
  const hasName = Boolean(product.name?.trim() || product.categoryName?.trim());
  const toneClass = hasName ? ` photo-tone-${tone} photo-kind-${kind}` : '';
  return (
    <span className={`${className} photo-none${toneClass}`} aria-hidden="true">
      {kind === 'initials' && product.name?.trim() ? <span className="photo-initials">{initialsOf(product.name)}</span> : <GraphicSvg kind={kind} />}
    </span>
  );
}
