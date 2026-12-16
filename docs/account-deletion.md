# Handling Charcuterie Hub account deletion requests

The app now has an in-app deletion flow at Account → Delete account. It calls the `delete-account` Supabase Edge Function, which verifies the signed-in user and deletes that auth user with the service role. Deploy the function and confirm `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are available to Edge Functions before relying on it. Test the flow with a disposable account before release.

The public deletion page remains as a fallback and sends requests to the project inbox. Verify ownership by sending a confirmation request to the account email and waiting for the account holder to reply. For requests from a different address, verify ownership through the existing account address or an authenticated support process before acting. Never ask for a password or any integration credentials.

1. In Supabase Authentication, look up the exact account email and record its user UUID. Confirm the project and user UUID before making any changes.
2. Verify the live schema's foreign keys and deletion rules for all tables referencing `auth.users`. The app's original cuts, weight logs and chambers tables predate the migrations in this repository. Check those tables explicitly.
3. If any associated data does not cascade, delete only the verified account's rows and their dependent data, in foreign-key order. Check cuts, logs, chambers, recipe data, batches, pairing records, connection credentials, sensor readings and assignment history. Prefer one transaction for related manual database cleanup.
4. Delete the verified account in Supabase Authentication. Confirm the user is gone and query the relevant tables by user or owner UUID to verify deletion. Confirm completion to the requester after verifying the result.

On 14 December 2026, a live Supabase test created and deleted a disposable auth user, chamber, cut and weigh-in in one transaction. Explicit checks confirmed that all four records were gone and the Google Play reviewer account and its cut count were intact. The foreign-key audit also confirmed cascading deletion for the app's original cuts, chambers and weigh-ins tables. Verify any additional data associated with each real request before confirming completion.
