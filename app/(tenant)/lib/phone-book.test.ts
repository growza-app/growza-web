import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Owner, 2026-12-12 (option A) — sell to somebody in the phone book. One contact at a time; a guest already on the list
 * is chosen by their number, never added twice; anything that needs a look goes to the add form with the contact in it.
 */
const customers = vi.fn();
const createCustomer = vi.fn();
vi.mock('./api', async () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string,
    ) {
      super(message);
    }
  }
  return { ApiError, api: { customers: (...a: unknown[]) => customers(...a), createCustomer: (...a: unknown[]) => createCustomer(...a) } };
});
vi.mock('./offline-till', () => ({ neverArrived: (e: unknown) => e instanceof TypeError }));

const { contactToPick, guestFromPhoneBook, hasPhoneBook, pickFromPhoneBook, settlePhoneBookPick } = await import('./phone-book');
const { ApiError } = await import('./api');

const BRANCH = 'b1';
const row = (id: string, name: string, waPhone: string) => ({ id, name, waPhone, totalBookings: 0 });

beforeEach(() => {
  customers.mockReset();
  createCustomer.mockReset();
});

describe('hasPhoneBook', () => {
  it('is true only where the browser has the Contact Picker', () => {
    expect(hasPhoneBook({ contacts: { select: async () => [] } } as unknown as Navigator)).toBe(true);
    expect(hasPhoneBook({} as Navigator)).toBe(false);
    expect(hasPhoneBook(undefined)).toBe(false);
  });
});

describe('contactToPick', () => {
  it('takes +91 off a saved number and keeps the name', () => {
    expect(contactToPick({ name: ['Ramesh Kumar'], tel: ['+91 98765 43210'] })).toEqual({ name: 'Ramesh Kumar', digits: '9876543210' });
  });

  it('takes a leading 0 off too', () => {
    expect(contactToPick({ name: ['Sunita'], tel: ['09876543210'] })).toEqual({ name: 'Sunita', digits: '9876543210' });
  });

  it('skips a landline to the mobile behind it', () => {
    expect(contactToPick({ name: ['Gupta Sweets'], tel: ['0581 2550123', '+919812345678'] })).toEqual({ name: 'Gupta Sweets', digits: '9812345678' });
  });

  it('gives back the only number even when it is not a mobile, for the field to say why', () => {
    expect(contactToPick({ name: ['Office'], tel: ['0581 255 0123'] })?.digits).toBe('5812550123');
  });

  it('skips empty names and trims the first real one', () => {
    expect(contactToPick({ name: ['  ', '  Arjun  '], tel: ['9876543210'] })?.name).toBe('Arjun');
  });

  it('keeps no more than 80 characters of a name', () => {
    expect(contactToPick({ name: ['A'.repeat(120)], tel: ['9876543210'] })?.name).toHaveLength(80);
  });

  it('is nothing for a contact with neither name nor number', () => {
    expect(contactToPick({ name: [], tel: [] })).toBeNull();
    expect(contactToPick(undefined)).toBeNull();
  });
});

describe('pickFromPhoneBook', () => {
  it('asks for one contact, name and number only', async () => {
    const select = vi.fn().mockResolvedValue([{ name: ['Priya'], tel: ['9876543210'] }]);
    const pick = await pickFromPhoneBook({ contacts: { select } } as unknown as Navigator);
    expect(select).toHaveBeenCalledWith(['name', 'tel'], { multiple: false });
    expect(pick).toEqual({ name: 'Priya', digits: '9876543210' });
  });

  it('is null when the owner closes the phone book without picking', async () => {
    expect(await pickFromPhoneBook({ contacts: { select: async () => [] } } as unknown as Navigator)).toBeNull();
  });

  it('is null when the phone refuses', async () => {
    const select = vi.fn().mockRejectedValue(new Error('InvalidStateError'));
    expect(await pickFromPhoneBook({ contacts: { select } } as unknown as Navigator)).toBeNull();
  });

  it('is null where there is no phone book', async () => {
    expect(await pickFromPhoneBook({} as Navigator)).toBeNull();
  });
});

describe('settlePhoneBookPick', () => {
  it('chooses the guest already on the list by their exact number, and adds nobody', async () => {
    customers.mockResolvedValue({ rows: [row('c9', 'Ramesh K', '+919876543211'), row('c1', 'Ramesh Kumar', '+919876543210')] });
    const out = await settlePhoneBookPick({ name: 'Ramesh (milk)', digits: '9876543210' }, BRANCH);
    expect(out).toEqual({ picked: { id: 'c1', name: 'Ramesh Kumar', waPhone: '+919876543210' } });
    expect(customers).toHaveBeenCalledWith({ search: '9876543210', location: BRANCH, limit: 6 });
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it('adds a new guest at this branch under the contact name', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockResolvedValue({ id: 'n1', name: 'Neha Verma', waPhone: '+919811122233' });
    const out = await settlePhoneBookPick({ name: 'Neha Verma', digits: '9811122233' }, BRANCH);
    expect(createCustomer).toHaveBeenCalledWith({ phone: '+919811122233', name: 'Neha Verma', locationId: BRANCH });
    expect(out).toEqual({ picked: { id: 'n1', name: 'Neha Verma', waPhone: '+919811122233' } });
  });

  it('sends no branch when there is none to send', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockResolvedValue({ id: 'n1', name: 'Neha', waPhone: '+919811122233' });
    await settlePhoneBookPick({ name: 'Neha', digits: '9811122233' }, null);
    expect(createCustomer).toHaveBeenCalledWith({ phone: '+919811122233', name: 'Neha' });
  });

  it('opens the form for a number that is not a mobile, and asks the server nothing', async () => {
    const out = await settlePhoneBookPick({ name: 'Office', digits: '5812550123' }, BRANCH);
    expect(out).toEqual({ check: { name: 'Office', digits: '5812550123', error: null } });
    expect(customers).not.toHaveBeenCalled();
  });

  it('opens the form for a new number with no name', async () => {
    customers.mockResolvedValue({ rows: [] });
    const out = await settlePhoneBookPick({ name: null, digits: '9811122233' }, BRANCH);
    expect(out).toEqual({ check: { name: null, digits: '9811122233', error: null } });
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it('still chooses a guest on file when the contact has no name', async () => {
    customers.mockResolvedValue({ rows: [row('c1', 'Ramesh Kumar', '+919876543210')] });
    expect(await settlePhoneBookPick({ name: null, digits: '9876543210' }, BRANCH)).toEqual({ picked: { id: 'c1', name: 'Ramesh Kumar', waPhone: '+919876543210' } });
  });

  it('opens the form with the server\'s reason when adding is refused', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockRejectedValue(new ApiError(409, 'That number is already saved for Ramesh Kumar.'));
    const out = await settlePhoneBookPick({ name: 'Ramesh', digits: '9876543210' }, BRANCH);
    expect(out).toEqual({ check: { name: 'Ramesh', digits: '9876543210', error: 'That number is already saved for Ramesh Kumar.' } });
  });

  it('chooses the guest when the save is refused because the number was saved a moment ago', async () => {
    customers.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [row('c9', 'Neha Joshi', '+919811122233')] });
    createCustomer.mockRejectedValue(new ApiError(409, 'That number is already saved for Neha Joshi.', 'already_a_client'));
    expect(await settlePhoneBookPick({ name: 'Neha', digits: '9811122233' }, BRANCH)).toEqual({ picked: { id: 'c9', name: 'Neha Joshi', waPhone: '+919811122233' } });
  });

  it('still opens the form when the refusal is for another reason', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockRejectedValue(new ApiError(400, 'Name is too long.', 'invalid'));
    expect(await settlePhoneBookPick({ name: 'Neha', digits: '9811122233' }, BRANCH)).toEqual({ check: { name: 'Neha', digits: '9811122233', error: 'Name is too long.' } });
    expect(customers).toHaveBeenCalledTimes(1);
  });

  it('goes on by name and number when the internet is down', async () => {
    customers.mockRejectedValue(new TypeError('Failed to fetch'));
    const out = await settlePhoneBookPick({ name: 'Neha', digits: '9811122233' }, BRANCH);
    expect(out).toEqual({ picked: { id: null, name: 'Neha', waPhone: '+919811122233' } });
    expect(createCustomer).not.toHaveBeenCalled();
  });
});

describe('guestFromPhoneBook', () => {
  const book = (contacts: Array<{ name?: string[]; tel?: string[] }>) => {
    const select = vi.fn(() => new Promise<typeof contacts>((r) => setTimeout(() => r(contacts), 5)));
    return { select, nav: { contacts: { select } } as unknown as Navigator };
  };

  it('opens the phone book once on a double tap, and saves once', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockResolvedValue({ id: 'c1', name: 'Neha', waPhone: '+919811122233' });
    const { select, nav } = book([{ name: ['Neha'], tel: ['9811122233'] }]);
    const [a, b] = await Promise.all([guestFromPhoneBook(BRANCH, undefined, nav), guestFromPhoneBook(BRANCH, undefined, nav)]);
    expect(select).toHaveBeenCalledTimes(1);
    expect(createCustomer).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ picked: { id: 'c1', name: 'Neha', waPhone: '+919811122233' } });
    expect(b).toBeNull();
  });

  it('opens again once the first pick is settled', async () => {
    const { select, nav } = book([]);
    expect(await guestFromPhoneBook(BRANCH, undefined, nav)).toBeNull();
    expect(await guestFromPhoneBook(BRANCH, undefined, nav)).toBeNull();
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('says it is busy only after a contact is chosen', async () => {
    customers.mockResolvedValue({ rows: [row('c1', 'Neha', '+919811122233')] });
    const onPicked = vi.fn();
    await guestFromPhoneBook(BRANCH, onPicked, book([]).nav);
    expect(onPicked).not.toHaveBeenCalled();
    await guestFromPhoneBook(BRANCH, onPicked, book([{ name: ['Neha'], tel: ['9811122233'] }]).nav);
    expect(onPicked).toHaveBeenCalledTimes(1);
  });
});

// QA, 2026-12-29 — a contact kept as "Walk-in" has no name, and a login that can save only the number is told so by the sheet.
describe('a contact with no real name, and a login that may not add one', () => {
  it('asks for the name instead of saving "Walk-in" as one', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockClear();
    expect(await settlePhoneBookPick({ name: 'Walk-in', digits: '9811122244' }, BRANCH)).toEqual({ check: { name: null, digits: '9811122244', error: null } });
    expect(createCustomer).not.toHaveBeenCalled();
  });

  // Review, 2026-12-29 — that login may not READ the list either, so it is the look-up that is refused, before any save.
  it('marks it when the look-up itself is refused, and not for a contact with no name', async () => {
    customers.mockRejectedValue(new ApiError(403, 'Your role does not let you do this.', 'capability_denied'));
    createCustomer.mockClear();
    expect(await settlePhoneBookPick({ name: 'Neha', digits: '9811122266' }, BRANCH)).toMatchObject({ check: { name: 'Neha', digits: '9811122266', nameRefused: true } });
    expect(await settlePhoneBookPick({ name: null, digits: '9811122267' }, BRANCH)).toEqual({ check: { name: null, digits: '9811122267', error: null } });
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it('marks the refusal of the name', async () => {
    customers.mockResolvedValue({ rows: [] });
    createCustomer.mockRejectedValue(new ApiError(403, 'Your role does not let you do this.', 'capability_denied'));
    expect(await settlePhoneBookPick({ name: 'Neha', digits: '9811122255' }, BRANCH)).toMatchObject({ check: { name: 'Neha', digits: '9811122255', nameRefused: true } });
  });
});
