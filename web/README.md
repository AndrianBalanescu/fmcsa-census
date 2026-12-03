# Web app

Nuxt 4/Vue with DuckDB-WASM. Run from this directory:

```sh
bun install
bun run dev
# Before shipping:
bun run typecheck
bun run generate
```

Local artifacts go in `public/data/`. For a separate data host, set `NUXT_PUBLIC_DATA_BASE_URL` before building to the base **before** `/data`; `siteUrl` appends `data/<artifact>`. Set `NUXT_APP_BASE_URL` for a deployment subpath. Static output is `.output/public/`.

See [operations](../docs/OPERATIONS.md) for publication, [datasets](../docs/DATASETS.md) for sources and outputs, and [field semantics](../docs/DATA-SEMANTICS.md) before changing a displayed field.
