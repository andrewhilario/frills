// What Frills Plus costs, in US dollars, in one place so the Plus page, the account page, the build and the admin dashboard cannot disagree. The yearly one must match the yearly product's
// price on Polar (that is where the buyer really pays it; the pages only tell them what to expect). Used by the browser, the build and the Worker.

export const PLUS_MONTHLY_USD = 5.99;
export const PLUS_YEARLY_USD = 59.99;

/** "$59.99" */
export const dollars = (amount) => `$${Number(amount).toFixed(2)}`;
