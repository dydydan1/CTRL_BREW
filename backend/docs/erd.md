# Entity relationship diagram

Generated from the real schema (all 33 migrations applied to MySQL 8.4), 40 tables. Only column names, types and keys are shown (PK primary key, FK foreign key, UK unique). Meanings, rules and rollback steps for each table are in [database.md](database.md).

The diagram is large; open it in a Mermaid viewer (GitHub renders it) and zoom. Money columns are integer centavos. Timestamps are UTC.

```mermaid
erDiagram
  users ||--o{ account_deletion_requests : "processed_by"
  users ||--o{ account_deletion_requests : "user_id"
  users ||--o{ audit_logs : "actor_user_id"
  users ||--o{ customer_profiles : "user_id"
  promotions ||--o{ geofence_notifications : "promotion_id"
  users ||--o{ geofence_notifications : "user_id"
  users ||--o{ notification_preferences : "user_id"
  users ||--o{ notifications : "user_id"
  option_groups ||--o{ option_choices : "option_group_id"
  order_items ||--o{ order_item_options : "order_item_id"
  orders ||--o{ order_items : "order_id"
  products ||--o{ order_items : "product_id"
  users ||--o{ order_status_history : "actor_user_id"
  orders ||--o{ order_status_history : "order_id"
  orders ||--o{ order_time_proposals : "order_id"
  users ||--o{ order_time_proposals : "proposed_by"
  promotions ||--o{ orders : "promotion_id"
  users ||--o{ orders : "user_id"
  orders ||--o{ payments : "order_id"
  users ||--o{ payments : "verified_by"
  orders ||--o{ points_transactions : "order_id"
  users ||--o{ points_transactions : "user_id"
  option_groups ||--o{ product_option_groups : "option_group_id"
  products ||--o{ product_option_groups : "product_id"
  categories ||--o{ products : "category_id"
  orders ||--o{ promotion_usages : "order_id"
  promotions ||--o{ promotion_usages : "promotion_id"
  users ||--o{ promotion_usages : "user_id"
  products ||--o{ promotions : "free_product_id"
  users ||--o{ push_devices : "user_id"
  notifications ||--o{ push_tickets : "notification_id"
  users ||--o{ push_tokens : "user_id"
  refresh_tokens ||--o{ refresh_tokens : "replaced_by_id"
  users ||--o{ refresh_tokens : "user_id"
  orders ||--o{ refunds : "order_id"
  payments ||--o{ refunds : "payment_id"
  users ||--o{ refunds : "processed_by"
  users ||--o{ refunds : "requested_by"
  users ||--o{ reviews : "moderated_by"
  orders ||--o{ reviews : "order_id"
  products ||--o{ reviews : "product_id"
  users ||--o{ reviews : "user_id"
  points_transactions ||--o{ reward_redemptions : "points_transaction_id"
  users ||--o{ reward_redemptions : "redeemed_by"
  rewards ||--o{ reward_redemptions : "reward_id"
  users ||--o{ reward_redemptions : "user_id"
  permissions ||--o{ role_permissions : "permission_id"
  roles ||--o{ role_permissions : "role_id"
  users ||--o{ special_days : "created_by"
  roles ||--o{ users : "role_id"
  users ||--o{ verification_codes : "user_id"
  account_deletion_requests {
    bigint id PK
    bigint user_id FK
    enum status
    text reason
    datetime requested_at
    bigint processed_by FK
    datetime processed_at
    text notes
    datetime created_at
    datetime updated_at
  }
  announcements {
    bigint id PK
    varchar title
    text body
    enum kind
    varchar image_url
    enum status
    datetime publish_at
    datetime published_at
    tinyint send_push
    datetime push_sent_at
    datetime created_at
    datetime updated_at
  }
  audit_logs {
    bigint id PK
    bigint actor_user_id FK
    varchar actor_role
    varchar action
    varchar entity_type
    varchar entity_id
    json metadata
    varchar ip_address
    varchar request_id
    datetime created_at
  }
  business_settings {
    tinyint id PK
    varchar business_name
    varchar timezone
    smallint min_lead_minutes
    smallint max_days_ahead
    datetime created_at
    datetime updated_at
    decimal latitude
    decimal longitude
    smallint geofence_radius_meters
  }
  categories {
    bigint id PK
    varchar name UK
    int sort_order
    tinyint is_active
    datetime created_at
    datetime updated_at
  }
  customer_profiles {
    bigint user_id PK,FK
    int points_balance
    tinyint nearby_promotions_opt_in
    datetime nearby_promotions_opt_in_at
    enum location_permission_state
    datetime created_at
    datetime updated_at
  }
  faqs {
    bigint id PK
    varchar question
    text answer
    int sort_order
    tinyint is_published
    datetime created_at
    datetime updated_at
  }
  geofence_notifications {
    bigint id PK
    bigint user_id FK
    date local_date
    bigint promotion_id FK
    varchar status
    datetime created_at
  }
  login_throttles {
    varchar email_hash PK
    smallint failed_count
    datetime window_started_at
    datetime locked_until
  }
  notification_preferences {
    bigint user_id PK,FK
    tinyint promotions
    tinyint geofence
    tinyint orders
    tinyint payments
    tinyint loyalty
    tinyint rewards
    datetime created_at
    datetime updated_at
  }
  notifications {
    bigint id PK
    bigint user_id FK
    enum category
    varchar title
    varchar body
    json data
    varchar dedupe_key
    datetime read_at
    enum push_status
    datetime created_at
    tinyint push_attempts
  }
  operating_hours {
    tinyint weekday PK
    tinyint is_open
    time open_time
    time close_time
    datetime created_at
    datetime updated_at
  }
  option_choices {
    bigint id PK
    bigint option_group_id FK
    varchar name
    int price_delta_centavos
    tinyint is_available
    int sort_order
    datetime created_at
    datetime updated_at
  }
  option_groups {
    bigint id PK
    varchar name UK
    enum selection_type
    tinyint is_required
    tinyint min_select
    tinyint max_select
    datetime created_at
    datetime updated_at
  }
  order_counters {
    date order_date PK
    int last_number
  }
  order_item_options {
    bigint id PK
    bigint order_item_id FK
    varchar group_name
    varchar choice_name
    int price_delta_centavos
  }
  order_items {
    bigint id PK
    bigint order_id FK
    bigint product_id FK
    varchar product_name
    smallint quantity
    int unit_price_centavos
    int line_total_centavos
    varchar note
  }
  order_status_history {
    bigint id PK
    bigint order_id FK
    enum from_status
    enum to_status
    bigint actor_user_id FK
    varchar actor_role
    varchar note
    datetime created_at
  }
  order_time_proposals {
    bigint id PK
    bigint order_id FK
    datetime proposed_for
    varchar note
    enum status
    bigint proposed_by FK
    datetime requested_for
    datetime created_at
    datetime responded_at
  }
  orders {
    bigint id PK
    varchar order_number UK
    bigint user_id FK
    varchar customer_name
    enum order_type
    enum status
    varchar payment_status
    datetime scheduled_for
    int subtotal_centavos
    int total_centavos
    varchar client_request_id
    datetime created_at
    datetime updated_at
    int discount_centavos
    bigint promotion_id FK
    varchar promotion_title
  }
  payments {
    bigint id PK
    bigint order_id FK
    enum method
    enum status
    int amount_centavos
    varchar provider
    varchar provider_reference
    bigint verified_by FK
    datetime paid_at
    datetime created_at
    datetime updated_at
    varchar provider_payment_id
    varchar checkout_url
    datetime expires_at
    varchar failure_code
  }
  permissions {
    int id PK
    varchar code UK
    varchar description
  }
  points_transactions {
    bigint id PK
    bigint user_id FK
    enum type
    int points
    bigint order_id FK
    varchar note
    datetime created_at
  }
  product_option_groups {
    bigint product_id PK,FK
    bigint option_group_id PK,FK
    int sort_order
  }
  products {
    bigint id PK
    bigint category_id FK
    varchar name
    text description
    varchar image_url
    int base_price_centavos
    tinyint is_available
    datetime archived_at
    datetime created_at
    datetime updated_at
  }
  promotion_usages {
    bigint id PK
    bigint promotion_id FK
    bigint order_id FK,UK
    bigint user_id FK
    int discount_centavos
    datetime created_at
  }
  promotions {
    bigint id PK
    varchar title
    text description
    varchar image_url
    enum offer_type
    tinyint percent_off
    int amount_off_centavos
    bigint free_product_id FK
    enum redemption_method
    varchar code UK
    int min_purchase_centavos
    enum audience
    smallint loyal_min_orders
    enum visibility
    datetime starts_at
    datetime ends_at
    tinyint is_active
    datetime created_at
    datetime updated_at
  }
  push_devices {
    bigint id PK
    bigint user_id FK
    varchar push_token UK
    enum platform
    datetime last_seen_at
    datetime created_at
  }
  push_tickets {
    bigint id PK
    bigint notification_id FK
    varchar token
    varchar expo_ticket_id UK
    datetime receipt_checked_at
    datetime created_at
  }
  push_tokens {
    bigint id PK
    bigint user_id FK
    varchar token UK
    enum platform
    datetime last_seen_at
    datetime created_at
  }
  refresh_tokens {
    bigint id PK
    bigint user_id FK
    char token_hash UK
    datetime expires_at
    datetime revoked_at
    bigint replaced_by_id FK
    varchar user_agent
    varchar ip_address
    datetime created_at
  }
  refunds {
    bigint id PK
    bigint payment_id FK
    bigint order_id FK
    int amount_centavos
    enum reason
    varchar note
    enum status
    bigint requested_by FK
    bigint processed_by FK
    varchar provider_refund_id
    varchar failure_code
    datetime refunded_at
    datetime created_at
    datetime updated_at
  }
  reviews {
    bigint id PK
    bigint user_id FK
    bigint order_id FK
    bigint product_id FK
    bigint target_key
    tinyint rating
    text comment
    enum status
    bigint moderated_by FK
    datetime moderated_at
    varchar moderation_note
    datetime created_at
    datetime updated_at
  }
  reward_redemptions {
    bigint id PK
    bigint user_id FK
    bigint reward_id FK
    int points
    enum status
    datetime expires_at
    datetime created_at
    datetime redeemed_at
    bigint redeemed_by FK
    bigint points_transaction_id FK
  }
  rewards {
    bigint id PK
    varchar name UK
    text description
    varchar image_url
    int required_points
    tinyint is_available
    datetime created_at
    datetime updated_at
  }
  role_permissions {
    int role_id PK,FK
    int permission_id PK,FK
  }
  roles {
    int id PK
    varchar code UK
    varchar name
  }
  special_days {
    date day PK
    tinyint is_open
    time open_time
    time close_time
    varchar reason
    bigint created_by FK
    datetime created_at
    datetime updated_at
  }
  users {
    bigint id PK
    int role_id FK
    varchar full_name
    varchar email UK
    datetime email_verified_at
    varchar mobile_number UK
    datetime mobile_verified_at
    varchar password_hash
    enum status
    enum deactivated_by
    enum preferred_language
    varchar profile_photo_url
    datetime last_login_at
    datetime created_at
    datetime updated_at
  }
  verification_codes {
    bigint id PK
    bigint user_id FK
    enum purpose
    char code_hash
    varchar new_value
    datetime expires_at
    datetime consumed_at
    tinyint attempt_count
    datetime created_at
  }
```

