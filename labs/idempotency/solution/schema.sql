create table concerts (id int primary key, seats int not null check (seats >= 0), price numeric not null);

create table orders (
  id int generated always as identity primary key,
  key text not null unique,             -- второй запрос с тем же ключом дождётся первого и не вставит ничего
  concert_id int not null references concerts,
  seats int not null,
  total numeric not null,
  status text not null check (status in ('pending', 'paid')),
  receipt text
);
