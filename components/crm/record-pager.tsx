"use client"

import { useState, type ReactNode } from "react"

export function RecordPager<T>({ records, pageSize = 18, children }: { records: T[]; pageSize?: number; children: (page: T[]) => ReactNode }) {
  const [page, setPage] = useState(0)
  const lastPage = Math.max(0, Math.ceil(records.length / pageSize) - 1)
  const current = Math.min(page, lastPage)
  return <>
    {children(records.slice(current * pageSize, (current + 1) * pageSize))}
    {lastPage > 0 ? <nav className="asset-pagination" aria-label="Record pagination">
      <button type="button" className="button-secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span aria-live="polite">{current + 1} of {lastPage + 1} pages</span>
      <button type="button" className="button-secondary" disabled={current === lastPage} onClick={() => setPage(current + 1)}>Next</button>
    </nav> : null}
  </>
}
