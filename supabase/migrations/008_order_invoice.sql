-- Manual e-Arşiv invoicing: record which paid orders have been invoiced.
-- Additive only (new nullable/defaulted columns); safe to re-run (idempotent).
-- Billing identity (TCKN / company / tax office / VKN) lives in orders.billing_address (jsonb),
-- so no column is needed for it.

alter table public.orders
  add column if not exists invoice_status text not null default 'not_issued',
  add column if not exists invoice_number text,
  add column if not exists invoice_date date,
  add column if not exists invoice_issued_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_invoice_status_check'
  ) then
    alter table public.orders
      add constraint orders_invoice_status_check
      check (invoice_status in ('not_issued', 'issued', 'cancelled'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'orders_invoice_issued_fields_check'
  ) then
    alter table public.orders
      add constraint orders_invoice_issued_fields_check
      check (invoice_status <> 'issued' or (invoice_number is not null and invoice_date is not null));
  end if;
end $$;

-- One invoice number belongs to one order.
create unique index if not exists orders_invoice_number_key
  on public.orders (invoice_number)
  where invoice_number is not null;

-- Admin list: "paid but not invoiced yet".
create index if not exists orders_invoice_pending_idx
  on public.orders (created_at desc)
  where payment_status = 'paid' and invoice_status = 'not_issued';

-- Customers keep read-only access to their own orders (003_security_hardening revoked
-- insert/update/delete from authenticated); the new columns inherit that.
