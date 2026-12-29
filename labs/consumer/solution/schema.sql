create table accounts (user_id int primary key, bonus int not null default 0);
-- состояние заказа, каким его видит служба бонусов
create table orders (order_id bigint primary key, status text not null);
-- номера обработанных событий: повтор отсекает первичный ключ
create table inbox (event_id uuid primary key, handled_at timestamptz not null default now());
