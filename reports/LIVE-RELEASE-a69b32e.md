# Live release a69b32e (25 Dec 2026, 18:46 IST)

- Change: the "Send my bill to WhatsApp after I pay" box on the QR order page starts empty.
- Deployment: `dpl_GUnct97L2FVitXjEHv7Y8jHRzVCr` (dub1). No database change.
- Approved by the owner ("Yes, go live").
- Tests: QR page 2 passed; 64 server scripts clean (one checks nothing); POS 21 passed, 1 skipped;
  setup/payments/printing/phone 18 passed on a rerun (first run: 14 could not start, Clerk dev 100-user limit).
- Live checks: both domains on the new version, pages 200, private APIs 401, app pages 307,
  unsigned webhooks refused (Razorpay 401, PhonePe 401, WhatsApp 403).
- Not tested: real WhatsApp message, real online payment.
- Undo: `vercel promote dpl_H8GSnwNoW5gfHowYXT2neTBnKgUS --yes` (b6e4d4d).
