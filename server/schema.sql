
create table users (
  id uuid primary key,
  email text not null,
  name text not null
);

create table groups (
  id serial primary key,
  name text not null,
  code text not null unique,
  created_by uuid not null references users(id)
);

create table group_members (
  group_id int references groups(id) on delete cascade,
  user_id uuid references users(id),
  primary key (group_id, user_id)
);

create table expenses (
  id serial primary key,
  group_id int not null references groups(id) on delete cascade,
  paid_by uuid not null references users(id),
  description text not null,
  amount int not null check (amount > 0),
  split_type text not null check (split_type in ('equal','exact','percentage')),
  created_at timestamptz default now()
);

create table splits (
  expense_id int references expenses(id) on delete cascade,
  user_id uuid references users(id),
  share int not null check (share >= 0),
  input int not null default 0,
  primary key (expense_id, user_id)
);

create table settlements (
  id serial primary key,
  group_id int not null references groups(id) on delete cascade,
  from_user uuid not null references users(id),
  to_user uuid not null references users(id),
  amount int not null check (amount > 0),
  created_at timestamptz default now()
);

alter table users enable row level security;
alter table groups enable row level security;
alter table group_members enable row level security;
alter table expenses enable row level security;
alter table splits enable row level security;
alter table settlements enable row level security;
