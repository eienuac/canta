/** Migration 012 on a real local PostgreSQL: one cart line per (SKU, colour); rollback merges. */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Pool } from 'pg'
import { applyMigrations, createTestPool, resetSupabaseSchema, testDatabaseUrl } from '../helpers/pg'

const enabled = Boolean(testDatabaseUrl())

describe.skipIf(!enabled)('migration 012 — colour on cart lines', () => {
  let pool: Pool
  let cartId: string
  const line = (color: string | null, qty = 1) =>
    pool.query(
      `insert into public.cart_items (cart_id, product_id, sku, color, quantity) values ($1, '1', 'SKU-1', $2, $3)`,
      [cartId, color, qty]
    )

  beforeAll(async () => {
    pool = createTestPool()
    await resetSupabaseSchema(pool)
    await applyMigrations(pool)
    cartId = (await pool.query(`insert into public.carts (guest_token) values ($1) returning id`, [randomUUID()])).rows[0].id
  })
  afterAll(async () => pool?.end())

  it('allows the same SKU in different colours, but not the same colour twice', async () => {
    await line('Siyah')
    await line('Mavi')
    await expect(line('Siyah')).rejects.toThrow(/duplicate key/)
  })

  it('keeps a single uncoloured line per SKU', async () => {
    await line(null)
    await expect(line(null)).rejects.toThrow(/duplicate key/)
  })

  it('rejects an over-long colour name', async () => {
    await expect(line('x'.repeat(61))).rejects.toThrow(/check constraint/)
  })

  it('rollback_012 merges colour lines and restores (cart_id, sku) uniqueness', async () => {
    await pool.query(readFileSync('supabase/rollback/rollback_012.sql', 'utf8'))
    const rows = (await pool.query(`select quantity from public.cart_items where cart_id = $1`, [cartId])).rows
    expect(rows).toEqual([{ quantity: 3 }])
    await expect(line(null as never)).rejects.toThrow()
    await pool.query(`delete from public.cart_items where cart_id = $1`, [cartId])
    await pool.query(readFileSync('supabase/migrations/012_cart_item_color.sql', 'utf8'))
    await line('Siyah')
    await line('Mavi')
  })
})
