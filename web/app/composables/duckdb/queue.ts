// The one queue in front of the shared DuckDB-WASM connection, and its timing receipts.
import type * as DuckDB from '@duckdb/duckdb-wasm'
import { setMainSearchPhase } from '../useTabMeters'

export type DuckQueryPriority = 'foreground' | 'background'
export type DuckQueryTable = Awaited<ReturnType<DuckDB.AsyncDuckDBConnection['query']>>
export interface DuckQueryOptions {
  priority?: DuckQueryPriority
  signal?: AbortSignal
}
export interface SerializedDuckDBConnection extends DuckDB.AsyncDuckDBConnection {
  queryBackground(sql: string, signal?: AbortSignal): Promise<DuckQueryTable>
  queryWithSignal(sql: string, signal?: AbortSignal): Promise<DuckQueryTable>
}
interface QueueMeasurement { priority: DuckQueryPriority; queuedMs: number; queryMs: number; sql: string }
export interface DuckQueryReceipt { priority: DuckQueryPriority; queuedMs: number; queryMs: number; source: string; operation: string }
const queryMeasurements: QueueMeasurement[] = []
let queriesQueued = 0
let queriesRunning = 0
export function duckQueryQueueStats(): { queued: number; running: number; recent: DuckQueryReceipt[] } {
  return {
    queued: queriesQueued,
    running: queriesRunning,
    recent: queryMeasurements.map(({ priority, queuedMs, queryMs, sql }) => {
      const source = /FROM\s+(?:read_parquet\()?'(?:https?:\/\/[^']*\/|omc_cache_[^']*_)?([^'/]+\.parquet)'/i.exec(sql)?.[1]
        || (/\bDESCRIBE\b/i.test(sql) ? 'schema' : 'query')
      const operation = /count\(\*\)\s+OVER\s*\(\)/i.test(sql) ? 'search+count'
        : /\bDESCRIBE\b/i.test(sql) ? 'describe'
        : /^\s*SELECT\b/i.test(sql) ? 'select' : 'other'
      return { priority, queuedMs, queryMs, source, operation }
    })
  }
}

// duckdb-wasm connections do not tolerate concurrent query() calls: worker
// tokens interleave and losing queries fail or silently return nothing
// (observed 2026-11-25: an eager dashboard loaded 5 queries at once and the
// inspection docket rendered "no events" for a carrier with 17,886 federal
// rows). Serialize every query on this shared connection through one
// promise chain; callers keep using conn.query(sql) unchanged.
// Only one query enters duckdb-wasm at a time. User-visible foreground
// queries drain first without mid-burst interruption; background queries
// run when the foreground queue is idle, or once the oldest queued
// background query exceeds BACKGROUND_STARVATION_MS so it cannot starve.
export function serializeConnection(connection: DuckDB.AsyncDuckDBConnection): SerializedDuckDBConnection {
  const rawQuery = connection.query.bind(connection)
  type Task = {
    sql: string
    resolve: (value: DuckQueryTable) => void
    reject: (reason: unknown) => void
    enqueuedAt: number
    priority: DuckQueryPriority
    signal?: AbortSignal
  }
  const foreground: Task[] = []
  const background: Task[] = []
  let drainRunning = false

  const drain = async () => {
    if (drainRunning) return
    drainRunning = true
    try {
      while (foreground.length || background.length) {
        // Foreground always drains first. A background pulse/summary batch must
        // never start ahead of a user search just because it waited (the old
        // 4 s starvation rule let a history scan slip in front of the search
        // that enqueued right after it). Idle time still drains the background.
        const task: Task | undefined = foreground.shift() || background.shift()
        if (!task) continue
        queriesQueued = foreground.length + background.length

        if (task.signal?.aborted) {
          task.reject(new DOMException('Query aborted before execution', 'AbortError'))
          continue
        }

        const queuedMs = performance.now() - task.enqueuedAt
        const started = performance.now()
        queriesRunning = 1
        if (task.priority === 'foreground') setMainSearchPhase('query', task.signal ?? null)
        try {
          const result = await rawQuery(task.sql) as DuckQueryTable
          // duckdb-wasm 1.5.4 exposes no interrupt for a running query: once a
          // statement is executing it finishes inside the engine. Aborting
          // still rejects promptly and drops the result; queued steps behind
          // it check signal.aborted and never start.
          if (task.signal?.aborted) {
            task.reject(new DOMException('Query aborted', 'AbortError'))
          } else {
            task.resolve(result)
          }
        } catch (error) {
          if (task.signal?.aborted) {
            task.reject(new DOMException('Query aborted', 'AbortError'))
          } else {
            task.reject(error)
          }
        } finally {
          queriesRunning = 0
          queryMeasurements.push({ priority: task.priority, queuedMs, queryMs: performance.now() - started, sql: task.sql })
          if (queryMeasurements.length > 200) queryMeasurements.shift()
        }
      }
    } finally {
      drainRunning = false
      queriesQueued = foreground.length + background.length
      if (foreground.length || background.length) void drain()
    }
  }

  const enqueue = (sql: string, priority: DuckQueryPriority, signal?: AbortSignal): Promise<DuckQueryTable> =>
    new Promise<DuckQueryTable>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Query aborted before execution', 'AbortError'))
        return
      }
      queriesQueued++
      const bucket = priority === 'background' ? background : foreground
      bucket.push({ sql, resolve, reject, enqueuedAt: performance.now(), priority, signal })
      void drain()
    })

  const serialized = Object.assign(connection, {
    query: (sql: string) => enqueue(sql, 'foreground'),
    queryWithSignal: (sql: string, signal?: AbortSignal) => enqueue(sql, 'foreground', signal),
    queryBackground: (sql: string, signal?: AbortSignal) => enqueue(sql, 'background', signal)
  }) as SerializedDuckDBConnection

  return serialized
}
