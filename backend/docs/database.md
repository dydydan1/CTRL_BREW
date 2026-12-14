# Database

MySQL 8.4, InnoDB, `utf8mb4`. Schema changes are made only through Knex migrations in `db/migrations/`.

## Conventions

- Primary keys are `BIGINT UNSIGNED` auto-increment, except small reference tables (`roles`, `permissions`).
- Timestamps are `DATETIME(3)` in UTC. The connection sets `time_zone = '+00:00'`; business logic converts to Asia/Manila.
- Money is stored as integer centavos (`products.base_price_centavos`).
- Secrets are stored only as hashes: `password_hash` (Argon2id, Phase 2), `token_hash` and `code_hash` (SHA-256).
- Users are never hard-deleted. Account deletion anonymises personal fields (Phase 2), so financial and audit records keep their references.

## Tables

All 40 tables and their relationships are in the generated diagram [erd.md](erd.md). The list below says what each migration adds.

| Migration | Creates | Notes |
| --- | --- | --- |
| `20261208000001_create_roles_and_permissions` | `roles`, `permissions`, `role_permissions` | Seeds Owner, Staff, Customer and 15 permissions. Owner gets all; Staff gets `orders.process`, `payments.verify_cash`, `rewards.redeem`, `settings.view`. |
| `20261208000002_create_users_and_customer_profiles` | `users`, `customer_profiles` | Email unique and case-insensitive. Mobile unique, nullable for staff. `points_balance` is unsigned. |
| `20261208000003_create_auth_support_tables` | `refresh_tokens`, `verification_codes`, `account_deletion_requests`, `push_devices` | Tokens and codes are stored hashed. |
| `20261208000004_create_audit_logs` | `audit_logs` | Append-only by convention: the code only inserts. |
| `20261208000005_add_deactivated_by_to_users` | adds `users.deactivated_by` (customer, owner) | A customer's own deactivation is undone by logging in; an owner's is not. |
| `20261212000006_create_categories` | `categories` | Name unique and case-insensitive. Inactive categories are hidden from the public menu. Products, options and choices follow in later Phase 3 migrations. |
| `20261212000007_create_products` | `products` | Price in integer centavos. `archived_at` is a soft delete so old orders keep their product. `is_available` is switched by hand. Option groups and choices follow in the next Phase 3 migration. |
| `20261212000008_create_option_groups` | `option_groups`, `option_choices`, `product_option_groups` | Reusable groups (Size, Sugar level, Milk, Add-ons) with choices and an extra charge per choice in centavos (never negative). A choice name is unique within its group. A product lists its groups in order. Groups and choices are never deleted; a choice is switched off with `is_available`. |
| `20261212000009_add_catalog_availability_permission` | adds permission `catalog.availability` | Granted to Owner and Staff so staff can mark products and choices sold out, and nothing else in the catalog. |
| `20261212000010_create_business_settings` | `business_settings`, `operating_hours` | One settings row (id 1): name, timezone, minimum lead minutes and maximum days ahead for scheduled orders. One hours row per weekday (0 = Sunday), a single open and close time in the business timezone. Placeholder hours 08:00-20:00 until the owner sets them. |
| `20261212000011_create_orders` | `orders`, `order_items`, `order_item_options`, `order_status_history`, `order_counters` | Orders start `pending`. `payment_status` is separate from `status`. Item names and prices are copied at checkout. `(user_id, client_request_id)` is unique so a retry cannot make a second order. `order_counters` gives one number per business day (`261212-001`). |
| `20261212000012_create_order_time_proposals` | `order_time_proposals` | A time the shop suggests for a scheduled order: `open`, `accepted`, `declined` or `superseded`. Keeps the customer's counter-request (`requested_for`). The order stays Pending until accepted. |
| `20261212000013_create_payments` | `payments` | One row per payment attempt: method (cash, gcash, maya, card), status, amount, provider reference (unique per provider), and for cash the staff member who verified it. The order keeps its own `payment_status`. |
| `20261212000014_add_online_payment_columns` | adds to `payments` | `provider_payment_id` (Xendit `py-...`, for refunds), `checkout_url`, `expires_at` (15 minutes), `failure_code`. |
| `20261212000015_create_refunds` | `refunds` | Statuses `pending_refund`, `processing`, `refunded`, `failed`. Online refunds become `refunded` only after Xendit confirms; cash refunds when the owner confirms the cash was handed back. Keeps who requested and who processed it, and Xendit's refund id. |
| `20261212000016_create_points_transactions` | `points_transactions` | The points ledger. Balance is the sum of a customer's rows; rows are never edited. `(order_id, type)` is unique, so an order can earn points only once. |
| `20261212000017_create_rewards` | `rewards` | Name, description, image link, required points, `is_available`. Never deleted, because redemptions will point at them. |
| `20261212000018_create_reward_redemptions` | `reward_redemptions` | A confirmed reward choice: points (copied), status `active`, `redeemed`, `expired` or `cancelled`, expiry (24 hours), who scanned it and the points transaction. The QR token is not stored; it is signed from the id with a server secret. |
| `20261212000019_create_promotions` | `promotions` | Title, image link, offer type (percentage, fixed amount, free item) with its one value, redemption method (automatic or code), code, minimum purchase, audience (loyal has its own completed-order count), visibility, start and end, and the owner's pause switch `is_active`. Never deleted. |
| `20261212000020_add_order_promotions` | `orders` (3 columns), `promotion_usages` | Orders get `discount_centavos`, `promotion_id` and a copied `promotion_title`. `promotion_usages` has one row per order that used a promotion, with the discount and the customer. |
| `20261212000021_add_shop_location` | `business_settings` (3 columns) | `latitude`, `longitude` (empty until the owner sets them) and `geofence_radius_meters` (200 to start with). |
| `20261212000022_create_geofence_notifications` | `geofence_notifications` | One row per customer per Philippine day (unique), with the offer to notify and a `pending` status for Phase 9 to send. Holds no position. |
| `20261212000023_create_notifications` | `notification_preferences`, `push_tokens`, `notifications` | Per-customer switches for six categories (no row = all on), Expo push tokens (one token, one customer), and the notification records with a `dedupe_key` (unique per customer) and a `push_status` that the push sender uses. |
| `20261212000024_create_push_tickets` | `push_tickets`, `notifications` (1 column) | What Expo answered for each push (ticket id), checked once about 15 minutes later to find phones that can no longer be reached; and `push_attempts` so a push is given up on after five failed tries. |
| `20261214000025_create_reviews` | `reviews` | One row per product review or experience rating (`product_id` empty): order, customer, rating 1-5, comment, status `pending`, `approved` or `rejected`, who decided and why. Unique per order and product. Never deleted. |
| `20261214000026_create_faqs` | `faqs` | Question, answer, `sort_order`, `is_published`. The owner may delete a row for good. |
| `20261214000027_create_announcements` | `announcements` | Title, body, kind (shop update, event, new product, important notice), image link, status (`draft`, `scheduled`, `published`, `unpublished`), `publish_at`, `published_at`, `send_push`, `push_sent_at` (the push goes out once). Never deleted. |
| `20261214000028_add_reporting_indexes` | indexes only | Date indexes the reports use: `order_status_history (to_status, created_at)`, `refunds (status, refunded_at)`, `payments (status, paid_at)`, `orders (created_at)`, `points_transactions (type, created_at)`, `reward_redemptions (status, redeemed_at)`, `users (created_at)`. |
| `20261214000029_add_audit_action_index` | index only | `audit_logs (action, created_at)` for filtering the audit log by action. |
| `20261214000030_create_login_throttles` | `login_throttles` | Failed password count per email (stored as a hash, whether or not the account exists), the start of the counting window and `locked_until`. Cleared by a successful login. |
| `20261214000031_create_special_days` | `special_days` | One row per Philippine date that differs from the weekly hours: closed all day (holiday) or special open and close times, with a reason and who set it. Replaces that weekday's normal window for that date only. |
| `20261214000032_add_order_item_note` | `order_items` (1 column) | `note`, up to 140 characters, the customer's instruction for that line (for example "less ice"). Plain text, empty when none. |
| `20261214000033_add_points_reverse_type` | `points_transactions.type` | Adds `reverse`: takes back the points of a fully refunded order, once per order (the unique `(order_id, type)` covers it), never more than the customer still has. `adjust` is the owner's manual correction with a reason in `note`. |

## Commands (run in `backend/`)

| Command | What it does |
| --- | --- |
| `npm run migrate:latest` | Applies all pending migrations |
| `npm run migrate:status` | Lists applied and pending migrations |
| `npm run migrate:rollback` | Undoes the last batch |
| `npm run migrate:rollback:all` | Undoes every migration (development only) |
| `npm run migrate:make <name>` | Creates a new migration from `db/migration.stub` |

## Rollback

Every migration has a `down` that drops exactly what its `up` created, in reverse order. The test suite rolls everything back and re-applies it on each run.

- To undo the last deploy's migrations: `npm run migrate:rollback`.
- Rolling back drops tables **and their data**. In production, take a backup first and never run `migrate:rollback:all`.
- Once a migration has run in production, do not edit it. Write a new migration instead.
