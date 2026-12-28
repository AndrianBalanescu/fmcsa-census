// The one shared DuckDB-WASM engine and connection, and the query entry point.
import type * as DuckDB from '@duckdb/duckdb-wasm'
import workerPrelude from './worker_prelude.js?raw'
import { addNetBytes, setMainSearchPhase } from '../useTabMeters'
import { noteTransferDone, noteTransferStart } from '../useLoadBudget'
import {
  serializeConnection,
  type DuckQueryOptions,
  type DuckQueryTable,
  type SerializedDuckDBConnection
} from './queue'

function fileFromTransferUrl(url: string): string | null {
  try {
    const path = new URL(url, typeof location !== 'undefined' ? location.href : 'https://local').pathname
    const at = path.lastIndexOf('/data/')
    const rest = at >= 0 ? path.slice(at + 6) : path.slice(path.lastIndexOf('/') + 1)
    return rest || null
  } catch {
    return null
  }
}

let db: DuckDB.AsyncDuckDB | null = null
let conn: SerializedDuckDBConnection | null = null
let initialization: Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }> | null = null

/** Execute a serialized query on the shared DuckDB-WASM connection with optional lane priority and AbortSignal. */
export async function queryDuckDB(sql: string, options: DuckQueryOptions = {}): Promise<DuckQueryTable> {
  const { conn } = await getDuckDB()
  if (options.priority === 'background') {
    return conn.queryBackground(sql, options.signal)
  }
  return conn.queryWithSignal(sql, options.signal)
}

export async function getDuckDB(): Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }> {
  if (import.meta.server) throw new Error('Carrier database is available only in the browser')
  if (db && conn) return { db, conn: conn as SerializedDuckDBConnection }
  // Search, feed rows and summaries can arrive together on a cold page.
  // Publish only a fully connected engine, and share the in-flight initialization.
  if (initialization) return initialization as Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }>
  initialization = (async () => {
    const duckdb = await import('@duckdb/duckdb-wasm')
    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles())
    const workerUrl = URL.createObjectURL(
      new Blob([workerPrelude, `\nimportScripts("${bundle.mainWorker!}");`], { type: 'text/javascript' })
    )
    let worker: Worker | null = null
    let engine: DuckDB.AsyncDuckDB | null = null
    try {
      worker = new Worker(workerUrl)
      // The worker's synchronous XHR reads bypass the page's Resource Timing
      // buffer (and data.ohmycarrier.com has no Timing-Allow-Origin), so the
      // meter saw 579 KB while the Network tab showed 712 MB. The prelude
      // broadcasts completed response sizes on an isolated channel.
      try {
        const channel = new BroadcastChannel('omc-db-net-bytes')
        channel.onmessage = (event: MessageEvent) => {
          const payload = event.data
          if (payload && typeof payload === 'object') {
            const data = payload as { bytes?: number; start?: boolean; done?: boolean; url?: string }
            const file = fileFromTransferUrl(data.url || '')
            if (file && data.start) {
              setMainSearchPhase('dataset')
              noteTransferStart(file, 'worker')
            }
            if (file && data.done) {
              const size = Number(data.bytes)
              if (Number.isFinite(size) && size > 0) {
                addNetBytes(size)
                noteTransferDone(file, size, 'worker')
              }
            }
            if (typeof data.bytes === 'number' && Number.isFinite(data.bytes) && data.bytes > 0 && !data.done) addNetBytes(data.bytes)
            return
          }
          const bytes = Number(payload)
          if (Number.isFinite(bytes) && bytes > 0) addNetBytes(bytes)
        }
      } catch { /* BroadcastChannel unavailable: meter stays on Resource Timing */ }
      engine = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(), worker)
      await engine.instantiate(bundle.mainModule, bundle.pthreadWorker)
      // Keep DuckDB-WASM's default filesystem config: it reads each Parquet
      // into the worker's RAM once (forceFullHTTPReads is true when unset).
      // Overriding it with forceFullHTTPReads: false made every query re-read
      // columns over serial sync XHR with no block cache between queries —
      // 712 MB across 2,375 requests for three searches, and a 62–70 s average.
      const connection = await engine.connect()
      const serialized = serializeConnection(connection)
      // Cache Parquet footers and HTTP file handles across queries on this
      // connection: without them every CTE pass re-opens the file over HTTP.
      try {
        await connection.query('SET parquet_metadata_cache=true; SET enable_http_metadata_cache=true;')
      } catch (error) {
        console.warn('DuckDB metadata cache settings unavailable:', error)
      }

      db = engine
      conn = serialized
      return { db: engine, conn: serialized }
    } catch (error) {
      if (engine) {
        try { await engine.terminate() } catch (cleanupError) {
          console.warn('DuckDB initialization cleanup failed:', cleanupError)
        }
      }
      worker?.terminate()
      throw error
    } finally {
      URL.revokeObjectURL(workerUrl)
    }
  })() as Promise<{ db: DuckDB.AsyncDuckDB; conn: SerializedDuckDBConnection }>
  try {
    return await initialization
  } finally {
    initialization = null
  }
}

let prewarmStarted = false
/**
 * Boot the WASM worker and connect while the page is idle, so the first search
 * does not pay for engine start-up. Deliberately no Parquet query here: a footer
 * read takes ~24 s of serial range requests on the single connection, and a
 * search submitted during it would wait for it to finish (duckdb-wasm 1.5.4
 * cannot interrupt a running statement).
 */
export function prewarmDuckDB(): void {
  if (prewarmStarted || import.meta.server) return
  prewarmStarted = true
  const run = async () => {
    try {
      await getDuckDB()
    } catch (error) {
      console.warn('DuckDB idle prewarm skipped:', error)
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => { void run() }, { timeout: 1500 })
  } else {
    setTimeout(() => { void run() }, 500)
  }
}
