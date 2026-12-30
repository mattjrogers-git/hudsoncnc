// Tax-exempt orders (Matt, 2026-12-30): the customer ticks a box in the cart, says why, and adds their New York form. The tax comes
// off at checkout, and the shop looks the form over before cutting (worker/exempt.js). The cart and the server both read this list.
// Forms: tax.ny.gov, Tax Bulletin ST-240, checked 2026-12-30. Other states' certificates don't count for New York tax.
const PDF = 'https://www.tax.ny.gov/pdf/current_forms/st/';
export const REASONS = {
  resale: { label: 'Resale: I’ll resell these parts', form: 'Form ST-120, Resale Certificate', url: `${PDF}st120_fill_in.pdf`, blanket: true },
  nonprofit: { label: 'Nonprofit, religious, or educational group', form: 'Form ST-119.1, Exempt Purchase Certificate', help: 'Your organization gets it from the New York Tax Department, 518-485-2889.' },
  government: { label: 'Government agency', form: 'your government purchase order or signed contract', help: 'New York State, its local governments and public schools, or the federal government.' },
  farm: { label: 'Farm production', form: 'Form ST-125, Farmer’s Exemption Certificate', url: `${PDF}st125.pdf`, blanket: true },
  other: { label: 'Another New York exemption', form: 'the New York form for your exemption, usually ST-121', url: `${PDF}st121_fill_in.pdf`, blanket: true },
};
export const ON_FILE = 'onfile';   // "you already have my certificate": the shop saved it from an earlier order
export const SELLER = 'Clean Air Yurts and Woodworks LLC, dba Hudson Valley CNC, 30 Crispell Lane, New Paltz, NY 12561';
export const CERT = { max: 10 * 1024 * 1024, accept: '.pdf,.jpg,.jpeg,.png,.heic,application/pdf,image/jpeg,image/png,image/heic' };
