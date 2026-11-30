# Nuxt Minimal Starter

Look at the [Nuxt documentation](https://nuxt.com/docs/getting-started/introduction) to learn more.

## Setup

Make sure to install dependencies:

```bash
# npm
npm install

# pnpm
pnpm install

# yarn
yarn install

# bun
bun install
```

## Development Server

Start the development server on `http://localhost:3000`:

```bash
# npm
npm run dev

# pnpm
pnpm dev

# yarn
yarn dev

# bun
bun run dev
```

The email bulletin experiment has been retired. Its deferred design, use cases and
operational risks are preserved in [the project plan](../docs/PLAN.md#deferred-company-bulletin-and-optional-paid-conveniences).

## Production

### Dataset origin

Carrier queries run in the browser against Parquet artifacts. Without an override,
`data/` URLs are resolved under the application's own base URL. Place the actual
artifacts and manifests in `public/data/` for a same-origin preview.

For a deployment that hosts large artifacts separately, explicitly set
`NUXT_PUBLIC_DATA_BASE_URL` to that origin's base URL before `npm run build`.
The value is carried through Nuxt public runtime config; the artifact server must
allow the site's origin through CORS and support HTTP range requests. Static
output must be rebuilt when this setting changes. No external bucket is selected
implicitly.

Correction (2026-11-16): the old client helper read `process.env` directly and
silently fell back to a fixed bucket after bundling. The advertised override did
not reach the browser. The runtime-config binding replaces that behavior.


Build the application for production:

```bash
# npm
npm run build

# pnpm
pnpm build

# yarn
yarn build

# bun
bun run build
```

Locally preview production build:

```bash
# npm
npm run preview

# pnpm
pnpm preview

# yarn
yarn preview

# bun
bun run preview
```

Check out the [deployment documentation](https://nuxt.com/docs/getting-started/deployment) for more information.
