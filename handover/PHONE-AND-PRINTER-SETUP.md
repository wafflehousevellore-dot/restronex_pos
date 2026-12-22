# Phone and printer setup

## Install RestroNex on a phone
**Not live yet.** This needs the phone-app release. It has been tested only in simulated phones, not on a real one.

### Android (Chrome)
1. Open **www.restronexpos.com** in Chrome.
2. Tap **Install App**, then confirm.
3. Open RestroNex from the home screen and sign in.

If nothing happens, open Chrome's menu and tap **Install app** or **Add to Home screen**.

### iPhone (Safari)
1. Open **www.restronexpos.com** in Safari and tap **Share**.
2. Scroll down and tap **Add to Home Screen**.
3. Open RestroNex from the home screen and sign in there. It does not share held bills with Safari.

### Updates and lost connection
- When **Update & Reload** appears, **hold the current bill first**. A bill that is not held is lost.
- With no internet, no payment goes through and no sale is recorded. The bill stays on screen. Check **Orders** before entering it again.
- Opening the app with no internet shows the browser's error page. Reconnect and open it again.
- Held bills stay on the phone after signing out. On a shared phone, finish them first.

## Set up a printer
**The EC58B has never been tested with RestroNex.** Try a test receipt before relying on it.

| Printer | Use |
|---|---|
| EC58B and other classic Bluetooth printers | The RestroNex Android app, version 1.2.1 or later. This version is not published yet. |
| Bluetooth LE or USB printer | Chrome on Windows, Mac or Android |
| Network printer (LAN) | A device or bridge on the restaurant's own network |
| Any printer the computer already uses | The browser's normal Print window |

### EC58B
1. Switch the printer on. Disconnect it from other phones.
2. In the app open **More → Printers → Allow Bluetooth access → Scan nearby**.
3. Choose **THERMAL PRINTER → Pair**. The PIN is on the printer's self-test slip: hold the feed button while switching it on.
4. Tap **Use**, then **Print test receipt**. Choose 58 mm paper.
5. Check that all text is readable, nothing is cut off on the right, and any Tamil text is correct.

### If it does not print
| Message | Do this |
|---|---|
| Not listed | Switch it off and on, forget it on other phones, stay within 2 m |
| OFFLINE | Check the paper door and the battery, then print again |
| FAILED | Check the paper |
| Sent, not confirmed | Look at the paper before printing again |

### Barcode scanner
Not tested with a real scanner. Record the result in [Client acceptance](CLIENT-ACCEPTANCE.md).
