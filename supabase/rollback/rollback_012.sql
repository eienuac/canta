-- Rollback for 012. Lines that differ only by colour are merged first (quantities summed),
-- otherwise the restored (cart_id, sku) uniqueness could not be created.
with dup as (
  select cart_id, sku, min(id::text)::uuid as keep_id, sum(quantity) as qty
  from public.cart_items group by cart_id, sku having count(*) > 1
)
update public.cart_items c set quantity = least(dup.qty, 2147483647)
from dup where c.id = dup.keep_id;

delete from public.cart_items c
using (
  select cart_id, sku, min(id::text)::uuid as keep_id
  from public.cart_items group by cart_id, sku having count(*) > 1
) d
where c.cart_id = d.cart_id and c.sku = d.sku and c.id <> d.keep_id;

drop index if exists public.cart_items_cart_sku_color_key;
alter table public.cart_items add constraint cart_items_cart_id_sku_key unique (cart_id, sku);
alter table public.cart_items drop column if exists color;
