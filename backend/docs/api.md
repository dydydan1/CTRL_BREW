# API reference

Base path `/api/v1`. Every response is `{ "data": ... }` or `{ "error": { "code", "message", "details"?, "requestId" } }`.
The full machine-readable description (request and response shapes, examples) is [openapi.json](openapi.json), version 0.44.0; a test keeps it in step with the real routes. This page is generated from it.

"Public" needs no login. "Login" needs a bearer access token; owner, staff and permission limits are in each description.

## System

Service status

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/health` | Public | Check that the API and its database are up |

## Auth

Registration, verification and sign-in. Limited to AUTH_RATE_LIMIT_MAX requests per IP per window (default 20 per 15 minutes).

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| POST | `/auth/register` | Public | Register a customer account |
| POST | `/auth/verify-email` | Public | Verify an email address with the emailed code |
| POST | `/auth/resend-verification` | Public | Send a new verification code |
| POST | `/auth/login` | Public | Log in with email and password |
| POST | `/auth/refresh` | Public | Get a new access token and refresh token |
| POST | `/auth/logout` | Public | Log out this device |
| POST | `/auth/forgot-password` | Public | Email a password reset code |
| POST | `/auth/reset-password` | Public | Set a new password with the emailed reset code |
| POST | `/auth/cancel-deletion` | Public | Cancel my account deletion request |

## Account

The logged-in user's own account. Every endpoint needs a bearer token. Password checks are limited like the Auth endpoints.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/users/me` | Login | Get my account |
| PATCH | `/users/me` | Login | Update my name or language |
| POST | `/users/me/change-password` | Login | Change my password |
| POST | `/users/me/deactivate` | Login | Deactivate my account |
| POST | `/users/me/change-email` | Login | Start an email change |
| POST | `/users/me/change-email/confirm` | Login | Confirm an email change with the code |
| POST | `/users/me/deletion-request` | Login | Request deletion of my account |
| GET | `/users/me/privacy` | Login | My nearby-promotion consent and location permission (customer) |
| PATCH | `/users/me/privacy` | Login | Change my consent or reported location permission (customer) |

## Menu

Public menu for customers and the QR code. No login. Active items only.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/menu/categories` | Public | List the menu categories |
| GET | `/menu/products` | Public | List the menu products |
| GET | `/menu/products/{id}` | Public | Get one menu product |

## Catalog

Owner tools for categories, products and options. Needs a bearer token and the `catalog.manage` permission (owner only).

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/catalog/categories` | Login | List all categories (owner) |
| POST | `/catalog/categories` | Login | Create a category (owner) |
| PATCH | `/catalog/categories/{id}` | Login | Rename, reorder or deactivate a category (owner) |
| GET | `/catalog/products` | Login | List all products (owner) |
| POST | `/catalog/products` | Login | Create a product (owner) |
| PATCH | `/catalog/products/{id}` | Login | Update a product (owner) |
| GET | `/catalog/products/{id}` | Login | Get one product with its option groups (owner) |
| POST | `/catalog/products/{id}/archive` | Login | Archive a product (owner) |
| POST | `/catalog/products/{id}/restore` | Login | Restore an archived product (owner) |
| GET | `/catalog/option-groups` | Login | List option groups with their choices (owner) |
| POST | `/catalog/option-groups` | Login | Create an option group (owner) |
| PATCH | `/catalog/option-groups/{id}` | Login | Update an option group (owner) |
| POST | `/catalog/option-groups/{id}/choices` | Login | Add a choice to an option group (owner) |
| PATCH | `/catalog/option-choices/{id}` | Login | Update a choice (owner) |
| PUT | `/catalog/products/{id}/option-groups` | Login | Set the option groups of a product (owner) |

## Availability

The sold-out switch. Needs a bearer token and the `catalog.availability` permission, which owner and staff both have.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/catalog/availability` | Login | List the sold-out switches (owner or staff) |
| PUT | `/catalog/products/{id}/availability` | Login | Mark a product available or sold out (owner or staff) |
| PUT | `/catalog/option-choices/{id}/availability` | Login | Mark an option choice available or sold out (owner or staff) |

## Settings

Business settings and weekly operating hours. `GET /business` is public. Staff and owner can read `/settings`; only the owner (`settings.manage`) can change it.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/business` | Login | Public opening hours and scheduling rules |
| GET | `/settings` | Login | Read settings (owner or staff) |
| PATCH | `/settings` | Login | Change settings (owner only) |
| PUT | `/settings/hours` | Login | Replace the whole week of operating hours (owner only) |
| PUT | `/settings/location` | Login | Set where the shop is (owner) |
| POST | `/settings/special-days/import-holidays` | Login | Close the shop on Philippine holidays of a year (owner only) |
| PUT | `/settings/special-days/{date}` | Login | Close a date or give it special hours (owner only) |
| DELETE | `/settings/special-days/{date}` | Login | Remove a special day (owner only) |

## Orders

Ordering. Phase 4. Quote first; checkout and the queue follow.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| POST | `/orders/quote` | Login | Price a cart and check it can be ordered (public, saves nothing) |
| POST | `/orders` | Login | Place an order (customer) |
| GET | `/orders` | Login | My orders, newest first (customer) |
| GET | `/orders/{id}` | Login | One of my orders (customer) |
| POST | `/orders/{id}/cancel` | Login | Cancel my order while it is Pending (customer) |
| POST | `/orders/{id}/time-proposal/accept` | Login | Accept the shop's alternative time (customer) |
| POST | `/orders/{id}/time-proposal/decline` | Login | Decline the alternative time, optionally asking for another (customer) |

## Queue

The shared staff queue. Needs the `orders.process` permission (staff and owner). Each order has `tableLabel` (from the QR code, or null) and `isGuest`.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/queue/orders` | Login | Shared queue, oldest first |
| GET | `/queue/orders/{id}` | Login | One order with its status history |
| POST | `/queue/orders/{id}/status` | Login | Move an order to its next status |
| POST | `/queue/orders/{id}/propose-time` | Login | Suggest another pickup time for a Pending scheduled order |

## Payments

Payments. Cash verification by staff now; online payments (Xendit) follow.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| POST | `/payments/orders/{id}/cash` | Login | Staff confirm the cash was received |
| POST | `/payments/orders/{id}/online` | Login | Pay for my confirmed order with GCash or Maya (customer) |
| POST | `/payments/webhooks/xendit` | Login | Xendit webhook (called by Xendit only) |
| POST | `/payments/refunds` | Login | Create a refund request (owner, refunds.manage) |
| GET | `/payments/refunds` | Login | List refunds (owner) |
| GET | `/payments/refunds/{id}` | Login | One refund (owner) |
| POST | `/payments/refunds/{id}/process` | Login | Send an online refund to Xendit (owner) |
| POST | `/payments/refunds/{id}/complete-cash` | Login | Confirm cash was handed back (owner) |
| POST | `/payments/orders/{id}/online/check` | Login | Check an online payment with Xendit (customer) |

## Loyalty

Loyalty points. Customers can read their points; nothing here changes a balance.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/loyalty` | Login | My points balance (customer) |
| GET | `/loyalty/transactions` | Login | My points history, newest first (customer) |
| POST | `/loyalty/redemptions` | Login | Choose a reward and get a QR code (customer) |
| GET | `/loyalty/redemptions` | Login | My redemptions, newest first (customer) |
| GET | `/loyalty/redemptions/{id}` | Login | One of my redemptions (customer) |
| POST | `/loyalty/redemptions/{id}/cancel` | Login | Cancel an unused code and free its points (customer) |
| POST | `/redemptions/scan` | Login | Staff scan a reward QR code |

## Rewards

The rewards catalog. `GET /rewards` is public; `/owner/rewards` needs the `rewards.manage` permission (owner only).

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/rewards` | Login | Available rewards, cheapest first (public) |
| GET | `/owner/rewards` | Login | All rewards including switched-off ones (owner) |
| POST | `/owner/rewards` | Login | Create a reward (owner) |
| GET | `/owner/rewards/{id}` | Login | One reward (owner) |
| PATCH | `/owner/rewards/{id}` | Login | Change a reward, or switch it off (owner) |

## Promotions

Campaigns and promo codes

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/promotions` | Login | Promotions running now (public) |
| GET | `/owner/promotions` | Login | All promotions (owner) |
| POST | `/owner/promotions` | Login | Create a promotion (owner) |
| GET | `/owner/promotions/{id}` | Login | One promotion (owner) |
| PATCH | `/owner/promotions/{id}` | Login | Change, pause or resume a promotion (owner) |
| GET | `/owner/promotions/performance` | Login | Performance of every promotion (owner) |
| GET | `/owner/promotions/{id}/performance` | Login | Performance of one promotion (owner) |
| POST | `/promotions/nearby` | Login | Nearby-only promotions for a customer at the shop (customer) |
| POST | `/geofence/events` | Login | Report that the customer entered the shop's geofence (customer) |

## Notifications

In-app notifications, preferences and push tokens

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/notifications` | Login | My notifications, newest first (customer) |
| POST | `/notifications/{id}/read` | Login | Mark one notification read (customer) |
| POST | `/notifications/read-all` | Login | Mark all my notifications read (customer) |
| GET | `/notifications/preferences` | Login | Which categories I receive (customer) |
| PATCH | `/notifications/preferences` | Login | Switch categories on or off (customer) |
| POST | `/notifications/push-tokens` | Login | Register this phone for push (customer) |
| DELETE | `/notifications/push-tokens` | Login | Stop push to this phone, e.g. at logout (customer) |

## Customers

Owner customer management

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/owner/customers` | Login | List customers (owner) |
| GET | `/owner/customers/{id}` | Login | One customer with order and points totals (owner) |
| GET | `/owner/customers/{id}/orders` | Login | A customer's order history (owner) |
| GET | `/owner/customers/{id}/loyalty` | Login | A customer's points history (owner) |
| GET | `/owner/customers/{id}/redemptions` | Login | A customer's reward redemptions (owner); QR codes are never shown |
| POST | `/owner/customers/{id}/deactivate` | Login | Temporarily deactivate an account (owner) |
| POST | `/owner/customers/{id}/restrict` | Login | Restrict an account (owner) |
| POST | `/owner/customers/{id}/reactivate` | Login | Reactivate or lift a restriction (owner) |
| GET | `/owner/deletion-requests` | Login | List deletion requests (owner) |
| GET | `/owner/deletion-requests/{id}` | Login | Get a deletion request (owner) |
| POST | `/owner/deletion-requests/{id}/approve` | Login | Approve a deletion request (owner) |
| POST | `/owner/deletion-requests/{id}/reject` | Login | Reject a deletion request (owner) |
| POST | `/owner/customers/{id}/points` | Login | Add or remove points by hand (owner) |

## Reviews

Product ratings and ordering-experience ratings. Customers add reviews after a completed order; the owner approves them before they are public.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/reviews` | Login | Approved experience ratings |
| POST | `/reviews` | Login | Submit a review (customer) |
| GET | `/reviews/mine` | Login | My reviews (customer) |
| GET | `/reviews/products/{productId}` | Login | Approved reviews of a product |
| GET | `/owner/reviews` | Login | List reviews (owner) |
| POST | `/owner/reviews/{id}/approve` | Login | Approve a review (owner) |
| POST | `/owner/reviews/{id}/reject` | Login | Reject a review (owner) |

## Content

FAQs and announcements. Customers read the published ones; the owner manages them.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| POST | `/orders/guest` | Public | Order from a QR code with a name and phone (no account); 5 per number per day. Optional `guestEmail` gets a receipt once paid |
| GET | `/orders/guest/{token}` | Public | A guest's order status (the token is the key) |
| POST | `/payments/guest/{token}/online` | Public | Guest starts a GCash or Maya payment |
| POST | `/payments/guest/{token}/online/check` | Public | Guest checks a payment |
| GET | `/service-points/{token}` | Public | What a scanned QR code opens (table or counter) |
| GET | `/owner/service-points` | Login | All QR points (owner) |
| POST | `/owner/service-points` | Login | Create a table or counter QR point (owner) |
| PATCH | `/owner/service-points/{id}` | Login | Rename or switch off a QR point (owner) |
| GET | `/faqs` | Login | Published FAQs |
| POST | `/owner/uploads` | Login | Upload a photo (owner); returns `/uploads/<id>.<ext>` |
| GET | `/owner/faqs` | Login | All FAQs (owner) |
| POST | `/owner/faqs` | Login | Create an FAQ (owner) |
| PATCH | `/owner/faqs/{id}` | Login | Edit an FAQ (owner) |
| DELETE | `/owner/faqs/{id}` | Login | Delete an FAQ (owner) |
| GET | `/announcements` | Login | Published announcements |
| GET | `/announcements/{id}` | Login | One published announcement |
| GET | `/owner/announcements` | Login | List announcements (owner) |
| POST | `/owner/announcements` | Login | Create an announcement (owner) |
| PATCH | `/owner/announcements/{id}` | Login | Edit an announcement (owner) |
| POST | `/owner/announcements/{id}/publish` | Login | Publish now (owner) |
| POST | `/owner/announcements/{id}/unpublish` | Login | Unpublish (owner) |

## Analytics

Owner reports. Dates are Philippine days (YYYY-MM-DD, both included); default is the last 30 days, at most 366. A sale is an order completed in the range; cancelled, rejected and unfinished orders never count as sales.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/owner/analytics/revenue` | Login | Revenue by day, week or month (owner) |
| GET | `/owner/analytics/orders` | Login | Order volume and breakdowns (owner) |
| GET | `/owner/analytics/payments` | Login | Payment method breakdown (owner) |
| GET | `/owner/analytics/products` | Login | Best and least selling products (owner) |
| GET | `/owner/analytics/customers` | Login | New and active customers (owner) |
| GET | `/owner/analytics/loyalty` | Login | Points and reward redemption performance (owner) |
| GET | `/owner/analytics/promotions` | Login | Promotion performance in a date range (owner) |

## Audit

Read-only audit log of owner, staff and system actions.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/owner/audit-logs` | Login | Search the audit log (owner) |
| GET | `/owner/audit-logs/actions` | Login | Action names in the log (owner) |
| GET | `/owner/audit-logs/{id}` | Login | One audit log entry (owner) |

## Staff

Owner tools for staff accounts. Needs the staff.manage permission (owner only). Only accounts with the staff role can be reached here.

| Method | Path | Access | What it does |
| --- | --- | --- | --- |
| GET | `/owner/staff` | Login | List staff accounts (owner) |
| POST | `/owner/staff` | Login | Create a staff account (owner) |
| GET | `/owner/staff/{id}` | Login | Get one staff account (owner) |
| POST | `/owner/staff/{id}/deactivate` | Login | Deactivate a staff account (owner) |
| POST | `/owner/staff/{id}/reactivate` | Login | Reactivate a staff account (owner) |
| POST | `/owner/staff/{id}/reset-password` | Login | Set a new password for a staff member (owner) |
