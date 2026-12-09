# Web app

Nuxt 4/Vue with DuckDB-WASM. Run from this directory:

```sh
bun install
bun run dev
# Before shipping:
bun run typecheck
bun run generate
```

`bun run dev` reads the generation named by `https://ohmycarrier.com/data/generation.json` and serves it on `http://127.0.0.1:3000/data/`. The files in `public/data/` are not that generation. Set `NUXT_DEV_DATA=local` to use them. Set `NUXT_PUBLIC_DATA_BASE_URL` to pin another `https://…/generations/<id>` base; the dev server still proxies it, because the data host does not allow a localhost origin. A production build puts that variable in the client and does not proxy. `siteUrl` appends `data/<artifact>`. Set `NUXT_APP_BASE_URL` for a deployment subpath. Static output is `.output/public/`.

See [operations](../docs/OPERATIONS.md) for publication, [datasets](../docs/DATASETS.md) for sources and outputs, and [field semantics](../docs/DATA-SEMANTICS.md) before changing a displayed field.
