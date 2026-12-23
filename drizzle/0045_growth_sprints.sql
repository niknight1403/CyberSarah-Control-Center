CREATE TABLE IF NOT EXISTS growth_sprints(
 id serial primary key,name text unique not null,start_date date not null,end_date date not null,
 status text not null default 'active' check(status in ('active','paused','completed')),
 check(end_date=start_date+13)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sprint_days(
 sprint_id int references growth_sprints not null, day_number int check(day_number between 1 and 14),
 scheduled_date date not null, task_json jsonb not null, primary key(sprint_id,day_number),unique(sprint_id,day_number,scheduled_date)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sprint_daily_items(
 id serial primary key,sprint_id int not null,day_number int not null,scheduled_date date not null,
 foreign key(sprint_id,day_number,scheduled_date) references sprint_days(sprint_id,day_number,scheduled_date),
 post_id text unique not null,platform text not null check(platform in ('ig','tt','yt')),
 persona text not null check(persona in ('mira','jules','nika')),
 format text not null check(format in ('kontrast','luecke','checkliste')),
 industry text not null check(industry in ('baeckerei','friseur','handwerk')),
 variant text not null check(variant in ('a','b','c')),
 trigger_code text not null check(trigger_code ~ '^(BROT|SCHNITT|MASS)[123]$'),
 script_json jsonb not null,comment_reply_template text not null,dm_funnel_template jsonb not null,tracking_url text not null,
 approval_status text not null default 'pending_approval' check(approval_status in ('pending_approval','approved','published','rejected','needs_edit')),
 revision int not null default 0, approved_at timestamptz,published_at timestamptz,
 external_post_id text, unique(platform,external_post_id),
 views int check(views>=0),comments int check(comments>=0),retention3 float8 check(retention3 between 0 and 100),
 retention15 float8 check(retention15 between 0 and 100),measured_at timestamptz,
 check(post_id='cs26_'||platform||'_'||persona||'_'||format||'_'||industry||'_'||variant),
 check(approval_status not in ('approved','published') or approved_at is not null),
 check(approval_status!='published' or (published_at is not null and external_post_id is not null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sprint_reviews(
 post_id text references sprint_daily_items(post_id), revision int, action text not null,
 actor text not null,created_at timestamptz default now(),primary key(post_id,revision)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS attribution_events(
 id bigserial primary key,visit_id uuid not null,post_id text not null references sprint_daily_items(post_id),
 event_type text not null check(event_type in ('page_view','checkout_start','payment_succeeded','refund')),
 event_key text unique not null,stripe_session_id text,order_key text,charge_id text,
 payment_kind text check(payment_kind in ('initial','renewal','other')),
 amount_cents int not null default 0 check(amount_cents>=0),created_at timestamptz not null default now(),
 check(event_type not in ('payment_succeeded','refund') or amount_cents>0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS cs_visit_once ON attribution_events(visit_id) WHERE event_type='page_view';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS cs_charge_once ON attribution_events(charge_id) WHERE event_type='payment_succeeded';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cs_post_events ON attribution_events(post_id,event_type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cs_checkout_order ON attribution_events(order_key);
