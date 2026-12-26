# Web app guide

The web app in `frontend/` is served by the API at http://localhost:3000. The ordering screen (menu, order panel, checkout) is React; its source is in `frontend-react/` and its built file, `frontend/js/react/ordering.js`, is committed, so running the app needs no build. The other pages are plain JavaScript.

To change the ordering screen: in `frontend-react/`, run `npm install` once, then `npm run dev` (rebuilds on save) or `npm run build`. Commit the built file with the source. The React code imports the shared modules (`/js/api.js`, `/js/cart.js` and so on) at run time, so both parts use one login and one cart.

## Run it
1. Docker running, then in `backend/`: `npm install`, `npm run migrate:latest`.
2. First time only: `npm run create-owner` (only one owner is allowed) and, for a sample menu with illustrations, `npm run seed:demo` (safe to run again; it only adds what is missing).
3. `npm run dev`, then open http://localhost:3000.
4. With `EMAIL_TRANSPORT=log` in `.env`, no email is sent. Verification and reset codes print in the terminal (`Your verification code is 123456`). Restart `npm run dev` after editing `.env`.

## Roles and what each sees
| Role | Signs in to | Screens |
| --- | --- | --- |
| Customer | Menu | Menu with the order panel and checkout, Orders (tracking, payment), Rewards (QR code), Notifications, Account (profile, password, notification switches), News and help (announcements, FAQs, reviews), rating a completed order |
| Staff | Queue | Queue (confirm, prepare, ready, complete, reject, cash received), Sold out switches, Reward scan, Account |
| Owner | Home | Everything staff do, plus Home (sales numbers), Menu and offers (products, categories, options, promotions, rewards), Business (hours, special days, staff, location, announcements, FAQs, review approval, customers, refunds, audit log), Sales and reports |

Accounts: customers register themselves (email code needed). The owner is created with `npm run create-owner`. The owner adds staff under Business, Staff.

## Things to know
- Customers can only order while the shop is open: set the hours under Business, Hours.
- Promotions with "nearby" visibility need the shop location (Business, Location).
- Customers can rate a completed order; the owner approves reviews under Business, Reviews before others see them.
- Product and promotion images are https links only; there are no uploads yet.
- Online payments (GCash, Maya) need the Xendit key and `PAYMENT_SUCCESS_URL`/`PAYMENT_FAILURE_URL` set to `http://localhost:3000/#/orders`.
- Forgot the owner password: use Forgot password on the sign-in page with the owner's email. Find it with `SELECT u.email FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner';`.
- Browser camera scanning of reward QR codes needs a browser with BarcodeDetector (Chrome, Edge); other browsers can paste the code.

## Theme
`frontend/css/tokens.css` holds the sage palette and the fonts. No other file may contain colours (a test checks this).

Guest names, phone numbers, emails and status links are erased automatically after 90 days, when the server starts and then daily. Orders and totals are kept. Old database backups still hold them until the backups themselves are deleted.

**Table QR codes:** sign in as owner, open Business, then QR codes. Add one per table and one for the counter, set the shop address inside the codes, then print or download them. On "localhost" the codes only work on this computer.
