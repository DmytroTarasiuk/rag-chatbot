# Troubleshooting

## My client didn't receive the invoice email
First ask the client to check their spam or junk folder. Then open the invoice and check the Activity panel: it shows whether the email was delivered, opened, or bounced. If it bounced, correct the client's email address and resend. You can always share the invoice with the Copy link button instead.

## Stripe connection failed
Make sure you are logged in to the correct Stripe account and that it has completed Stripe's verification. Disconnect and reconnect in Settings > Payments. If the Pay now button is still missing, check that the invoice currency is supported by your Stripe account.

## Xero or QuickBooks sync is not working
Open Settings > Integrations to see the last sync time and any errors. The most common cause is an expired connection; click Reconnect. Sync runs every 15 minutes, so new invoices can take up to 15 minutes to appear.

## The invoice PDF looks wrong
Check that your logo is under 2 MB and that very long line item descriptions are split into several lines. Custom templates (Pro and Business) can be previewed in Settings > Templates before sending.
