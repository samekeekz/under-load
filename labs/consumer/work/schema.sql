create table accounts (user_id int primary key, bonus int not null default 0);
-- состояние заказа, каким его видит служба бонусов
create table orders (order_id bigint primary key, status text not null);
