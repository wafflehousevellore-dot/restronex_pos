# Live release b6e4d4d: bills for orders paid online (25 Dec 2026, 15:46 IST)

- Live: `dpl_H8GSnwNoW5gfHowYXT2neTBnKgUS`. Before: `63db035`, `dpl_EKJ9AyQCSVG69MX1ctm2rBPcvy8A`.
- Rollback: `vercel promote dpl_EKJ9AyQCSVG69MX1ctm2rBPcvy8A --yes` (the database rules can stay).
- Database: migration `background_bill_read_access` added three read-only policies, `outlet_cron_select`,
  `table_cron_select`, `tax_config_cron_select`. Undo: `DROP POLICY` for each.
- Fixes: QR, PhonePe and Razorpay-webhook payments now get an invoice, print and WhatsApp bill; the number
  typed while paying is saved; WhatsApp and print resend work under the database rules; a send refused by
  an opt-out no longer answers ok.
- Tests: 64 server scripts ran clean (63 count; `test-whatsapp-invoice` checks nothing). Browser: 34 passed,
  1 skipped (live-updates), 1 timed out at 60 s on an overloaded Mac (load 23 on 10 cores) and passed alone
  in 32 s. An earlier run on 670d9e8 found the opt-out reply fault and two outdated tests.
- Not tested: a real online payment, a real WhatsApp send, paper printing.
