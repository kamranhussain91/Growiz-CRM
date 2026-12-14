// Countries, time zones and date formats for client local settings (shared by the server, the legacy forms and React).
export const COUNTRIES = [
  ['PK', 'Pakistan', 'Asia/Karachi', 'PKR', 'DD/MM/YYYY'],
  ['AE', 'United Arab Emirates', 'Asia/Dubai', 'AED', 'DD/MM/YYYY'],
  ['SA', 'Saudi Arabia', 'Asia/Riyadh', 'SAR', 'DD/MM/YYYY'],
  ['QA', 'Qatar', 'Asia/Qatar', 'USD', 'DD/MM/YYYY'],
  ['KW', 'Kuwait', 'Asia/Kuwait', 'USD', 'DD/MM/YYYY'],
  ['OM', 'Oman', 'Asia/Muscat', 'USD', 'DD/MM/YYYY'],
  ['BH', 'Bahrain', 'Asia/Bahrain', 'USD', 'DD/MM/YYYY'],
  ['GB', 'United Kingdom', 'Europe/London', 'GBP', 'DD/MM/YYYY'],
  ['IE', 'Ireland', 'Europe/Dublin', 'EUR', 'DD/MM/YYYY'],
  ['DE', 'Germany', 'Europe/Berlin', 'EUR', 'DD/MM/YYYY'],
  ['FR', 'France', 'Europe/Paris', 'EUR', 'DD/MM/YYYY'],
  ['NL', 'Netherlands', 'Europe/Amsterdam', 'EUR', 'DD/MM/YYYY'],
  ['ES', 'Spain', 'Europe/Madrid', 'EUR', 'DD/MM/YYYY'],
  ['IT', 'Italy', 'Europe/Rome', 'EUR', 'DD/MM/YYYY'],
  ['TR', 'Türkiye', 'Europe/Istanbul', 'USD', 'DD/MM/YYYY'],
  ['US', 'United States', 'America/New_York', 'USD', 'MM/DD/YYYY'],
  ['CA', 'Canada', 'America/Toronto', 'CAD', 'YYYY-MM-DD'],
  ['AU', 'Australia', 'Australia/Sydney', 'AUD', 'DD/MM/YYYY'],
  ['NZ', 'New Zealand', 'Pacific/Auckland', 'USD', 'DD/MM/YYYY'],
  ['IN', 'India', 'Asia/Kolkata', 'USD', 'DD/MM/YYYY'],
  ['BD', 'Bangladesh', 'Asia/Dhaka', 'USD', 'DD/MM/YYYY'],
  ['MY', 'Malaysia', 'Asia/Kuala_Lumpur', 'USD', 'DD/MM/YYYY'],
  ['SG', 'Singapore', 'Asia/Singapore', 'USD', 'DD/MM/YYYY'],
  ['ZA', 'South Africa', 'Africa/Johannesburg', 'USD', 'YYYY-MM-DD'],
  ['EG', 'Egypt', 'Africa/Cairo', 'USD', 'DD/MM/YYYY'],
].map(([code, name, timezone, currency, dateFormat]) => ({ code, name, timezone, currency, dateFormat }))

export const TIMEZONES = [
  ['Asia/Karachi', 'Pakistan (Karachi)'], ['Asia/Dubai', 'UAE (Dubai)'], ['Asia/Riyadh', 'Saudi Arabia (Riyadh)'], ['Asia/Qatar', 'Qatar (Doha)'],
  ['Asia/Kuwait', 'Kuwait'], ['Asia/Muscat', 'Oman (Muscat)'], ['Asia/Bahrain', 'Bahrain'], ['Europe/London', 'UK (London)'],
  ['Europe/Dublin', 'Ireland (Dublin)'], ['Europe/Berlin', 'Central Europe (Berlin)'], ['Europe/Paris', 'Central Europe (Paris)'],
  ['Europe/Amsterdam', 'Central Europe (Amsterdam)'], ['Europe/Madrid', 'Central Europe (Madrid)'], ['Europe/Rome', 'Central Europe (Rome)'],
  ['Europe/Istanbul', 'Türkiye (Istanbul)'], ['America/New_York', 'US Eastern (New York)'], ['America/Chicago', 'US Central (Chicago)'],
  ['America/Denver', 'US Mountain (Denver)'], ['America/Los_Angeles', 'US Pacific (Los Angeles)'], ['America/Toronto', 'Canada Eastern (Toronto)'],
  ['America/Vancouver', 'Canada Pacific (Vancouver)'], ['Australia/Sydney', 'Australia Eastern (Sydney)'], ['Australia/Melbourne', 'Australia (Melbourne)'],
  ['Australia/Brisbane', 'Australia (Brisbane)'], ['Australia/Perth', 'Australia Western (Perth)'], ['Pacific/Auckland', 'New Zealand (Auckland)'],
  ['Asia/Kolkata', 'India (Kolkata)'], ['Asia/Dhaka', 'Bangladesh (Dhaka)'], ['Asia/Kuala_Lumpur', 'Malaysia (Kuala Lumpur)'],
  ['Asia/Singapore', 'Singapore'], ['Africa/Johannesburg', 'South Africa (Johannesburg)'], ['Africa/Cairo', 'Egypt (Cairo)'],
].map(([id, label]) => ({ id, label }))

/** Date format → the English locale whose order matches it. */
export const DATE_FORMATS = [
  { id: 'DD/MM/YYYY', label: '31/12/2026 (day first)', locale: 'en-GB' },
  { id: 'MM/DD/YYYY', label: '12/31/2026 (month first)', locale: 'en-US' },
  { id: 'YYYY-MM-DD', label: '2026-12-31 (year first)', locale: 'en-CA' },
]

export const CLIENT_CURRENCIES = ['PKR', 'USD', 'AED', 'SAR', 'GBP', 'EUR', 'AUD', 'CAD']

export const countryByCode = (code) => COUNTRIES.find((country) => country.code === String(code || '').toUpperCase())
export const timezoneLabel = (id) => TIMEZONES.find((zone) => zone.id === id)?.label || String(id || '').replace(/_/g, ' ')
