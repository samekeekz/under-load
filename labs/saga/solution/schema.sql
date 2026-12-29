create table concerts (id int primary key, cancelled boolean not null default false);
create table orders (
  id bigint primary key,
  concert_id int not null references concerts,
  seat int not null,
  amount numeric not null,
  status text not null default 'pending',   -- pending, confirmed, cancelled
  reason text
);
create table sagas (
  order_id bigint primary key references orders,
  step int not null default 0,              -- сколько шагов сделано: 1 место, 2 деньги, 3 заказ
  undoing boolean not null default false,
  taken int not null default 0,             -- номер аренды: растёт, когда покупку берут; у опоздавшего он старый
  attempt int not null default 0,           -- сколько раз подряд не вышел текущий шаг
  next_at timestamptz not null default now(),   -- раньше не брать: занята другим или пауза после сбоя
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index sagas_due on sagas (next_at) where finished_at is null;
