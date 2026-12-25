# `0d8078a`: GST rate choice in setup step 4. Built, NOT live yet

- Contains the live version `eef75d9`. No database or settings change.
- Built on the live project as `dpl_2G42BXTpjCangkPDRUd7mM6xkXNc`, folder `release-live-0d8078a`. The owner asked for it ("yes, add the GST rate choice and put it live"); the switch itself was blocked by auto mode at about 11:01 IST and waits for the owner's approval.
- Switch: `vercel promote dpl_2G42BXTpjCangkPDRUd7mM6xkXNc --yes` from that folder, after checking that live is still `dpl_C6biUp8FGQaccDyCEyTG4WtHQLCt`. Way back: promote that one.

## What changed
Step 4 never showed the rate and saved 18% for every new restaurant. It now has a required "GST Rate %" field, empty until somebody chooses; 0 is allowed, over 40 is refused. The review page shows the chosen rate. Restaurants already set up are not changed.

## Tests
- Browser: 18 passed (setup 4, payments 5, printing 3, POS 6). The setup test uses the new field on screen and checks the stored rate.
- Scripts: rate checks 13, authorization, staff roles, provisioning 15, tenant isolation 21, WhatsApp button 10, payments 21 with 34 money rules.
- The payments suite fails 3 plan-renewal rules when run with the staging settings loaded; the live code fails the same 3. Run it without them.
- Not run again: kitchen, tables, menu, staff, inventory and reports browser tests.
