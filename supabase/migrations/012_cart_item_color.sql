-- 012 — Colour choice on cart lines
--
-- Products can list colours (payload.products_colors) without a separate variant/SKU per
-- colour. The customer now picks one of them; the choice is kept on the cart line and copied
-- into order_items.variant_snapshot at checkout. The same SKU in two colours must be two
-- lines, so the (cart_id, sku) uniqueness becomes (cart_id, sku, colour).
--
-- Compatible with the application version deployed before it: that version never writes
-- `color`, so every line keeps color = NULL and stays unique per (cart_id, sku).

alter table public.cart_items
  add column if not exists color text
  check (color is null or char_length(color) between 1 and 60);

alter table public.cart_items drop constraint if exists cart_items_cart_id_sku_key;

create unique index if not exists cart_items_cart_sku_color_key
  on public.cart_items (cart_id, sku, coalesce(color, ''));
