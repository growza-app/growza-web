import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { initialsOf, ProductPhoto, resolveProductGraphic } from '../components/ProductPhoto';
import { ServicePhoto } from '../components/ServicePhoto';

/**
 * Owner, 2026-10-18 — "on the sell product page, where do these images come from, this is not good". A product with
 * no photo drew `/service-photos/default.jpg`, a picture of a salon's interior, on every tile of the till.
 */
describe('a product with no photo', () => {
  it('draws an empty tile with a bottle, not a stock photograph', () => {
    const html = renderToStaticMarkup(createElement(ProductPhoto, { className: 'pf-tile-photo', product: { imageUrl: null } }));
    expect(html).not.toContain('<img');
    expect(html).not.toContain('service-photos');
    expect(html).toContain('class="pf-tile-photo photo-none"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('<svg');
  });

  it('draws its own upload when it has one', () => {
    const html = renderToStaticMarkup(createElement(ProductPhoto, { className: 'prd-photo', product: { imageUrl: '/uploads/p/abc.webp' } }));
    expect(html).toContain('<img');
    expect(html).toContain('src="/uploads/p/abc.webp"');
  });

  it('is the only way a product or service picture is drawn: no screen reaches for a stock photo file', () => {
    // Every source file under app/, not a list of the ones that exist today: a new screen is covered the day it lands.
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = join(dir, e.name);
        if (e.isDirectory()) return e.name === 'node_modules' || e.name === '.next' ? [] : walk(full);
        return /\.tsx?$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [full] : [];
      });
    const offenders = walk(root).filter((f) => !f.endsWith(join('lib', 'service-photos.ts')) && !f.endsWith('ProductPhoto.tsx') && /productPhotoUrl|default\.jpg|\/service-photos\//.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    expect(existsSync(join(root, '../public/service-photos'))).toBe(false);
  });

  it('keeps the product sheet\'s header picture eager, since it is on screen when the sheet opens', () => {
    const html = renderToStaticMarkup(createElement(ProductPhoto, { className: 'prd-sheet-photo', product: { imageUrl: '/uploads/p/a.webp' }, eager: true }));
    expect(html).toContain('loading="eager"');
  });

  it('matches product names and categories to illustrated SVG graphics and soft colour tones when no photo is uploaded', () => {
    expect(resolveProductGraphic({ name: 'Belt', categoryName: 'Accessories' })).toEqual({ kind: 'belt', tone: 'amber' });
    expect(resolveProductGraphic({ name: 'Fancy Bag', categoryName: 'Bags' })).toEqual({ kind: 'handbag', tone: 'purple' });
    expect(resolveProductGraphic({ name: 'School Bag (Junior)', categoryName: 'Bags' })).toEqual({ kind: 'backpack', tone: 'blue' });
    expect(resolveProductGraphic({ name: 'School Shirt (Half Sleeve)', categoryName: 'Shirts' })).toEqual({ kind: 'shirt', tone: 'green' });
    expect(resolveProductGraphic({ name: 'School Blazer', categoryName: 'Uniforms' })).toEqual({ kind: 'blazer', tone: 'purple' });
    expect(resolveProductGraphic({ name: 'School Trousers', categoryName: 'Uniforms' })).toEqual({ kind: 'trousers', tone: 'blue' });
    expect(resolveProductGraphic({ name: 'School Skirt', categoryName: 'Uniforms' })).toEqual({ kind: 'trousers', tone: 'blue' });
    expect(resolveProductGraphic({ name: 'School Tie', categoryName: 'Accessories' })).toEqual({ kind: 'tie', tone: 'rose' });
    expect(resolveProductGraphic({ name: 'Water Bottle', categoryName: 'Accessories' })).toEqual({ kind: 'bottle', tone: 'blue' });

    const beltHtml = renderToStaticMarkup(
      createElement(ProductPhoto, {
        className: 'prd-photo',
        product: { imageUrl: null, name: 'Belt', categoryName: 'Accessories' },
      }),
    );
    expect(beltHtml).toContain('photo-tone-amber');
    expect(beltHtml).toContain('photo-kind-belt');
    expect(beltHtml).toContain('<svg');
  });
});

describe('a service with no photo (owner, 2026-10-18)', () => {
  it('draws an empty tile with scissors, not a stock photograph', () => {
    const html = renderToStaticMarkup(createElement(ServicePhoto, { className: 'pf-tile-photo', service: { imageUrl: null, catalogKey: null } }));
    expect(html).not.toContain('<img');
    expect(html).toContain('class="pf-tile-photo photo-none"');
    expect(html).toContain('<svg');
  });

  it('gives the empty tile the same box a sized picture takes', () => {
    const html = renderToStaticMarkup(createElement(ServicePhoto, { service: { imageUrl: null, catalogKey: null }, size: 44 }));
    expect(html).toContain('width:44px;height:44px');
  });

  it('draws the pack\'s photograph, and the owner\'s upload over it', () => {
    expect(renderToStaticMarkup(createElement(ServicePhoto, { className: 'x', service: { imageUrl: null, catalogKey: 'haircut' } }))).toContain('src="/catalog/haircut.webp"');
    expect(renderToStaticMarkup(createElement(ServicePhoto, { className: 'x', service: { imageUrl: '/uploads/a.webp', catalogKey: 'haircut' } }))).toContain('src="/uploads/a.webp"');
  });
});

/**
 * Owner, 2026-10-19 — the empty tile moves a little. It has to stay cheap and stay quiet: finite, off for reduced
 * motion, compositor-only, drawn from code (no image file, so nothing per business), and in a sheet of its own that
 * loads after the screens' photo classes.
 */
describe('the empty tile\'s animation', () => {
  const css = readFileSync(new URL('../styles/99-photo-none.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('plays a few times and stops — never infinite', () => {
    expect(css).toMatch(/animation:\s*photo-sweep\b[^;]*\s\d+;/);
    expect(css).not.toMatch(/animation:[^;]*infinite/);
  });

  it('has an answer for reduced motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.photo-none::after \{\s*animation: none;/);
  });

  it('moves only transform, so nothing is laid out again', () => {
    const frames = /@keyframes photo-sweep \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    const props = [...frames.matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1] ?? '').filter((p) => !['to', 'from'].includes(p));
    expect([...new Set(props)]).toEqual(['transform']);
  });

  it('is an inline icon, not a file: the component never names an image path', () => {
    for (const f of ['../components/ProductPhoto.tsx', '../components/ServicePhoto.tsx']) {
      expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(/\.(png|jpe?g|gif|webp|svg)['"]/);
    }
  });

  it('is loaded after every screen sheet, so its display:flex beats a photo class that says display:block', () => {
    const globals = readFileSync(new URL('../globals.css', import.meta.url), 'utf8');
    const imports = [...globals.matchAll(/@import '\.\/styles\/([^']+)';/g)].map((m) => m[1]);
    expect(imports.at(-1)).toBe('99-photo-none.css');
    expect(readFileSync(new URL('../styles/96-products.css', import.meta.url), 'utf8')).not.toContain('.photo-none');
  });
});

describe('a kitchen reads sixty-nine rows a day, so a dish gets a dish', () => {
  const kindOf = (name: string, categoryName?: string) => resolveProductGraphic({ name, categoryName }).kind;

  it('matches each course to its own graphic', () => {
    expect(kindOf('Dal Makhani (Full)', 'Main course')).toBe('handi');
    expect(kindOf('Butter Naan', 'Breads')).toBe('bread');
    expect(kindOf('Masala Dosa', 'South Indian')).toBe('bread');
    expect(kindOf('Chicken Biryani', 'Rice & biryani')).toBe('rice');
    expect(kindOf('Veg Hakka Noodles', 'Chinese')).toBe('noodles');
    expect(kindOf('Masala Chai', 'Beverages')).toBe('drink');
    expect(kindOf('Gulab Jamun (2 pc)', 'Desserts')).toBe('dessert');
    expect(kindOf('Vanilla Ice Cream', 'Desserts')).toBe('dessert');
    expect(kindOf('Paneer Tikka', 'Starters')).toBe('skewer');
  });

  // Owner, 2026-11-20 ("go with B") — the dish's own drawing, read from its name, not its section.
  it('a dish named in Hindi gets its drawing too, even in an English section (owner, 2026-11-21)', () => {
    expect(kindOf('पनीर टिक्का', 'Starters')).toBe('skewer');
    expect(kindOf('दाल मखनी', 'Main course')).toBe('handi');
    expect(kindOf('चिकन बिरयानी', 'Rice & biryani')).toBe('rice');
    expect(kindOf('मसाला चाय', 'Beverages')).toBe('drink');
    expect(kindOf('बटर नान', 'Breads')).toBe('bread');
    expect(kindOf('गुलाब जामुन', 'Desserts')).toBe('dessert');
    expect(kindOf('मछली फ्राई', 'Starters')).toBe('fish');
    expect(kindOf('पापड़ मसाला', 'Starters')).not.toBe('handi');
  });

  it("a kitchen's dish the rules do not know is a bowl; a shop's product shows its initials", () => {
    expect(resolveProductGraphic({ name: "Chef's Special", categoryName: 'Specials' }, { kitchen: true }).kind).toBe('bowl');
    expect(resolveProductGraphic({ name: 'Family Combo' }, { kitchen: true }).kind).toBe('bowl');
    // Owner, 2026-12-27 — a bottle on anything unknown put a bottle on a silk suit; initials claim nothing.
    expect(resolveProductGraphic({ name: 'Mystery Box', categoryName: 'Misc' }).kind).toBe('initials');
    expect(initialsOf('Mystery Box')).toBe('MB');
    expect(initialsOf('chai')).toBe('C');
    expect(initialsOf('  (Combo) offer pack ')).toBe('CO');
    expect(initialsOf('गुड़ की डली')).toBe('गुकी');
  });

  it('a clothes shop and a sports shop get their own drawings, never the bottle (owner, 2026-12-27)', () => {
    expect(kindOf('Banarasi Silk Suit', 'Ladies suits')).toBe('dress');
    expect(kindOf('Kanjivaram Saree', 'Sarees')).toBe('dress');
    expect(kindOf('Bridal Lehenga', 'Ethnic wear')).toBe('dress');
    expect(kindOf('Chikankari Dupatta', 'Ethnic wear')).toBe('dress');
    expect(kindOf("Men's 3 Piece Suit", 'Formal')).toBe('blazer');
    expect(kindOf('Wedding Sherwani', 'Ethnic wear')).toBe('blazer');
    expect(kindOf('Palazzo', 'Clothing')).toBe('shirt');
    expect(kindOf('Badminton Racket', 'Racket sports')).toBe('racket');
    expect(kindOf('English Willow Cricket Bat', 'Cricket')).toBe('bat');
    expect(kindOf('Batting Pads', 'Cricket')).not.toBe('bat');
    expect(kindOf('Dumbbell Pair', 'Fitness')).toBe('dumbbell');
    expect(kindOf('Chess Set', 'Indoor games')).toBe('game');
    expect(kindOf('Gift Voucher', '')).toBe('gift');
    expect(kindOf('Carrom Board', 'Indoor games')).toBe('game');
    expect(kindOf('Ball Hand Pump', 'Accessories')).not.toBe('ball');
    expect(kindOf('Football', 'Football')).toBe('ball');
    for (const [name, category] of [['Banarasi Silk Suit', ''], ['Cricket Helmet', 'Cricket'], ['Carrom Board', '']] as const) {
      expect(kindOf(name, category), name).not.toBe('bottle');
    }
  });

  it('a starter is drawn as what it is, and a curry made from a tikka is still a curry', () => {
    expect(kindOf('Chicken Tikka', 'Starters')).toBe('skewer');
    expect(kindOf('Hara Bhara Kabab', 'Starters')).toBe('skewer');
    expect(kindOf('Malai Kofta', 'Main course')).toBe('handi');
    expect(kindOf('Chicken Tikka Masala', 'Main course')).toBe('handi');
    expect(kindOf('Butter Chicken (Full)', 'Main course')).toBe('handi');
    expect(kindOf('Papad Masala', 'Starters')).toBe('bowl');
    expect(kindOf('Chilli Paneer (Dry)', 'Starters')).toBe('bowl');
    expect(kindOf('Tandoori Chicken (Half)', 'Starters')).toBe('drumstick');
    expect(kindOf('Fish Fry', 'Starters')).toBe('fish');
    expect(kindOf('French Fries', 'Starters')).toBe('fries');
    expect(kindOf('Egg Curry', 'Main course')).toBe('egg');
    expect(kindOf('Veg Chowmein', 'Chinese')).toBe('noodles');
    expect(kindOf('Veg Manchurian (Dry)', 'Chinese')).toBe('bowl');
    expect(kindOf('Jeera Rice', 'Rice & biryani')).toBe('rice');
  });

  /*
   * A sample of the shipped starter menu, one per course and the awkward ones. Named here rather than read from
   * `restaurant.v1.json`, which lives in the OTHER repo: a test that reaches across the two-repo split passes on one
   * machine and fails in CI.
   */
  it('every course of the shipped starter menu gets something better than the fallback', () => {
    const menu: Array<[string, string]> = [
      ['Paneer Tikka', 'Starters'],
      ['French Fries', 'Starters'],
      ['Malai Kofta', 'Main course'],
      ['Mutton Rogan Josh', 'Main course'],
      ['Veg Pulao', 'Rice & biryani'],
      ['Curd Rice', 'Rice & biryani'],
      ['Lachha Paratha', 'Breads'],
      ['Idli Sambar', 'South Indian'],
      ['Veg Fried Rice', 'Chinese'],
      ['Gajar Halwa', 'Desserts'],
      ['Brownie with Ice Cream', 'Desserts'],
      ['Sweet Lassi', 'Beverages'],
      ['Fresh Lime Soda', 'Beverages'],
      ['Mineral Water (1 L)', 'Beverages'],
      ['Soft Drink (300 ml)', 'Beverages'],
    ];
    const plain = menu.filter(([name, category]) => ['bottle', 'initials'].includes(resolveProductGraphic({ name, categoryName: category }).kind));
    expect(plain.map(([name]) => name), 'dishes still drawn with a bottle').toEqual([]);
  });

  it('a shop is untouched: the words that mean one thing to a kitchen and another to a shop still mean the shop\'s', () => {
    // `cream` is a face cream to a salon, and `water` is a water bottle to a uniform shop.
    expect(kindOf('Argan Oil', 'Hair')).toBe('bottle');
    expect(kindOf('Night Cream', 'Skin')).toBe('bottle');
    expect(kindOf('Water Bottle', 'Stationery')).toBe('bottle');
    expect(kindOf('School Shirt (Half Sleeve)', 'School uniforms')).toBe('shirt');
    expect(kindOf('School Bag (Junior)', 'School bags')).toBe('backpack');
    expect(kindOf('School Shoes', 'Shoes')).toBe('shoes');
    // (A belt, not a tie — the category is read too and `belt` is matched first. Unchanged by any of this.)
    expect(kindOf('School Tie', 'Belts, ties & socks')).toBe('belt');
  });

  it('a sports shop: a ball is a ball, by its name — its category neighbours are not', () => {
    // Sports-shop QA, 13 Nov 2026: a football and a tube of shuttlecocks were drawn as bottles on the till.
    expect(kindOf('Football', 'Football')).toBe('ball');
    expect(kindOf('Leather Cricket Ball', 'Cricket')).toBe('ball');
    expect(kindOf('Feather Shuttlecocks (tube of 10)', 'Racket sports')).toBe('ball');
    expect(kindOf('Tennis Balls (can of 3)', 'Racket sports')).toBe('ball');
    // The Football category's other things keep their own drawing, or none — never a ball.
    expect(kindOf('Football Boots', 'Football')).toBe('shoes');
    expect(kindOf('Shin Guards', 'Football')).not.toBe('ball');
    expect(kindOf('Training Cones (set of 10)', 'Football')).not.toBe('ball');
  });
});
