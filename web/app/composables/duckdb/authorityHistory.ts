// Authority history rows for one USDOT from authority_history.parquet.
import { getDuckDB, queryDuckDB } from './connection'
import { sqlLiteral } from '../carrierSql'
import { probeRemoteParquet, resolveDataSource } from '../useDatasetCache'

export interface AuthorityEvent {
  docket: string
  authority: string
  action: string
  served: string
  disposition: string | null
  dispositionServed: string | null
}

/** Newest 40 AuthHist rows for one DOT from authority_history.parquet. */
export async function getAuthorityHistory(dot: number): Promise<AuthorityEvent[]> {
  const clean = Math.floor(dot)
  if (!Number.isSafeInteger(clean) || clean <= 0) return []
  const { db } = await getDuckDB()
  const url = await resolveDataSource(db, 'authority_history.parquet')
  const state = await probeRemoteParquet(url)
  if (state === 'absent') throw new Error('This snapshot does not include the authority history file.')
  if (state === 'unreadable') throw new Error('The authority history file could not be read from this snapshot\'s host. Check the connection and try again.')
  const source = sqlLiteral(url)
  const res = await queryDuckDB(`
    SELECT docket, authority, action, served, disposition, disposition_served
    FROM '${source}'
    WHERE dot = ${clean}
    ORDER BY served_on DESC NULLS LAST, served DESC
    LIMIT 40
  `)
  return res.toArray().map((row: Record<string, string>) => ({
    docket: String(row.docket || ''),
    authority: String(row.authority || ''),
    action: String(row.action || ''),
    served: String(row.served || ''),
    disposition: row.disposition ? String(row.disposition) : null,
    dispositionServed: row.disposition_served ? String(row.disposition_served) : null
  }))
}
