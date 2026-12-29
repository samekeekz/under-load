-- Продажа билетов: 2 000 концертов, 20 000 покупателей, 200 000 заказов.
select setseed(0.42);
create table concerts (id int primary key, title text not null, city text not null, starts_at timestamptz not null);
insert into concerts select i, 'Концерт ' || i, (array['Астана','Алматы','Шымкент','Караганда','Актобе'])[1 + i % 5], timestamptz '2026-01-01' + i * interval '9 hours' from generate_series(1, 2000) i;
create table users (id int primary key, email text not null, created_at timestamptz not null);
insert into users select i, 'user' || i || '@example.com', timestamptz '2025-01-01' + i * interval '20 minutes' from generate_series(1, 20000) i;
create table orders (
  id bigint primary key,
  user_id int not null,
  concert_id int not null,
  status text not null,
  total numeric(10,2) not null,
  created_at timestamptz not null
);
insert into orders
select i, 1 + floor(random() * 20000)::int, 1 + floor(random() * 2000)::int,
       case when random() < 0.01 then 'pending' when random() < 0.9 then 'paid' else 'cancelled' end,
       round((2000 + random() * 48000)::numeric, 2),
       timestamptz '2026-01-01' + random() * interval '360 days'
from generate_series(1, 200000) i;
