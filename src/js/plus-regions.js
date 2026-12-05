// Where Frills Plus is sold: one list for the Worker's region check (worker/region.mjs) and every page that names the countries (src/plus-words.mjs, the
// talking pet editor). Polar is the Merchant of Record, so it charges the local sales tax or VAT; the list is a business choice, not a tax limit.
//
// The Philippines is never on it: the owner decided Plus is not sold there (2026), and NEVER_PLUS_COUNTRIES keeps it off even if someone sets the
// PRO_COUNTRIES override by mistake. Countries under sanctions are never added.

/** Opened 15 Nov 2026: the first markets. */
const FIRST = [
  "US", "CA", "AU", "NZ", "GB", "IE",
  // EU-27 (Ireland above) + EFTA
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  "IS", "LI", "NO", "CH",
];

/** Opened 5 Dec 2026: places Cloudflare reports with their own code although they belong to markets above, then richer markets with big TikTok LIVE audiences. */
const SECOND = [
  // US territories, UK Crown Dependencies and Gibraltar, French overseas regions (EU), European microstates, Nordic islands
  "PR", "GU", "VI", "AS", "MP",
  "JE", "GG", "IM", "GI",
  "GP", "MQ", "GF", "RE", "YT",
  "AD", "MC", "SM", "VA", "AX", "FO", "GL",
  // East Asia
  "JP", "KR", "SG", "HK", "MO", "TW",
  // Middle East
  "AE", "SA", "QA", "KW", "BH", "OM", "IL",
  // Latin America
  "MX", "CL", "UY", "CR", "PA",
];

export const NEVER_PLUS_COUNTRIES = Object.freeze(["PH"]);
export const PLUS_COUNTRIES = Object.freeze([...FIRST, ...SECOND].filter((c) => !NEVER_PLUS_COUNTRIES.includes(c)));
export const PLUS_COUNTRIES_SECOND_WAVE = Object.freeze([...SECOND]);

/** The list in words, for a sentence that starts "It is sold in …". Keep it in step with SECOND above. */
export const PLUS_REGIONS_TEXT =
  "the United States and its territories, Canada, Mexico, the United Kingdom (with Jersey, Guernsey, the Isle of Man and Gibraltar), Ireland, the European Union and EFTA countries (with their overseas regions and Europe’s microstates), Australia, New Zealand, Japan, South Korea, Singapore, Hong Kong, Macau, Taiwan, Israel, the United Arab Emirates, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman, Chile, Uruguay, Costa Rica and Panama";

/** A short form for small spaces: "75 countries and territories". */
export const PLUS_REGIONS_SHORT = `${PLUS_COUNTRIES.length} countries and territories`;
