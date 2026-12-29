create table concerts (id int primary key, cancelled boolean not null default false);
create table orders (
  id bigint primary key,
  concert_id int not null references concerts,
  seat int not null,
  amount numeric not null,
  status text not null default 'pending',   -- pending, confirmed, cancelled
  reason text
);
