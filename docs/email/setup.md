# KAPTAN customer emails

Supabase Authentication → Emails currently uses the default sender (verified 6 December 2026). Configure a verified custom SMTP sender named KAPTAN before editing templates. Keep SMTP credentials in Supabase; never commit them.

For Confirm sign up, use subject `KAPTAN — E-Mail bestätigen / Confirm your email` and the adjacent confirm-signup.html. Keep the Supabase ConfirmationURL token: it securely verifies the address before redirecting to the store. A Supabase verification URL is expected even with KAPTAN branding. The store already requests its /auth page as the return destination.

Issued invoice emails go through the existing durable invoice queue and Resend worker. The customer is the To recipient; kaptangrp@gmail.com receives a private copy. Identical buyer/merchant addresses receive only one copy. Credit notes retain their own subject. Provider idempotency and queue leases remain unchanged. Successful provider acceptance is tracked; it does not guarantee inbox delivery. Verify the deployed worker, Resend sender-domain verification and delivery logs before claiming email delivery is operational.

Checkout, provider return and confirmation routes are exempt from the 60-second inactivity logout. Other routes retain the existing inactivity rule. The confirmation page does not navigate away automatically. Explicit logout still works.
