create table orders (id bigint primary key, status text not null, total numeric(10, 2) not null);
create table outbox (
  id bigint generated always as identity primary key,
  event_id uuid not null default gen_random_uuid(),
  key text not null,                 -- ключ сообщения: номер заказа
  type text not null,                -- order-paid, order-refunded
  payload text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error text                         -- почему событие не уйдёт никогда; такие разбирает человек
);
create index outbox_unsent on outbox (id) where sent_at is null and error is null;
