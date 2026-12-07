import { NextResponse } from 'next/server'
import { searchSuggestions } from '@/services/products'
import { rateLimit, clientIp } from '@/lib/rate-limit'

const EMPTY = { products: [], categories: [] }
/** Longer queries are never real product searches and only make the LIKE scan heavier. */
const MAX_QUERY_LENGTH = 80

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') || ''
  if (q.length > MAX_QUERY_LENGTH) return NextResponse.json(EMPTY)
  // The search box debounces typing; 60 lookups a minute is far above a real visitor.
  if (!(await rateLimit(`search:${await clientIp()}`, 60, 60_000))) {
    return NextResponse.json(EMPTY, { status: 429 })
  }
  try {
    const data = await searchSuggestions(q)
    return NextResponse.json(data)
  } catch {
    return NextResponse.json(EMPTY)
  }
}
