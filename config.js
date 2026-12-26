// Sanka Golf (phone) – where the data lives. Fill in the two values and deploy.
// As long as either of them is a placeholder the app runs in demo mode with sample data.
//
// Both values are safe to publish: the publishable key only lets a logged-in user
// read what row level security allows. Never put the secret key or the service role key here.

// Project URL, e.g. https://abcdefghijklmnopqrst.supabase.co  (no slash at the end)
export const SUPABASE_URL = 'https://YOUR-PROJECT-REF.supabase.co';

// Publishable key (sb_publishable_…). The older "anon" key works too.
export const SUPABASE_PUBLISHABLE_KEY = 'YOUR-PUBLISHABLE-KEY';

// false: only an account that already exists in Supabase Auth can get a login code.
// true: the first login with a new address creates the account.
export const ALLOW_SIGNUP = false;
