# siesta-ui

The web UI of [Siesta](https://github.com/siesta-tool/siesta), the log-analysis API. It has a monitoring
dashboard and pages for indexing, querying, mining, analysis, log generation, pipelines, log
management, tasks and system settings.

It is a separate image (`balaktsis/siesta-ui`): a Node server that serves the app and proxies
`/api/*` to the Siesta API. The browser only talks to the UI's origin. The API therefore needs no
CORS configuration and can stay on an internal network.

> [!WARNING]
> Siesta has no authentication, and neither does this UI: whoever can open it can change and
> delete data. Do not expose it to an untrusted network.

## Status

| Page       | What it does                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard  | Health, Spark, storage, task slots, live tasks, failures, activity charts, logs                                                                         |
| Tasks      | List and detail of every task: parameters, timings, result viewer, cancel, run again with the same parameters                                           |
| Indexing   | Upload with a field mapping guessed from the file, files waiting to be indexed, indexing options, Kafka streams                                         |
| Querying   | Pattern editor with the log's activities and a syntax guide; detection, pair statistics, exploration                                                    |
| Mining     | Constraint mining with all options; results as a filterable table, a rule graph, or a CSV export                                                        |
| Analysis   | The 12 analyser endpoints, with forms generated from the contract; tables, images, HTML and model files                                                 |
| Generation | A synthetic log, learnt from a reference log or built from a specification; evaluation, download, indexing                                              |
| Pipelines  | A drag-and-drop editor (BPMN notation) for pipelines of Siesta's methods, with live validation, try-outs and run tracing; runs, alerts and the watchdog |
| Logs       | Namespaces and logs, a log's contents and tables, an SQL console, deleting logs and namespaces                                                          |
| System     | Status, every setting with its source and effect, saving changes, reset, restarting Spark or storage                                                    |

Throughout: a running-tasks panel, a picker for the log that pages work on, the backend's state and
API version, and a dark mode.

## Run it

With the backend's Docker Compose, add a service on the same network:

```yaml
siesta-ui:
  image: balaktsis/siesta-ui:latest
  environment:
    - SIESTA_API_URL=http://siesta-api:8000
  ports:
    - '3000:3000'
  networks:
    - siesta-net
  depends_on:
    - siesta-api
```

Then open <http://localhost:3000>. The backend's compose files already include this service. The
same image is on GitHub Packages as `ghcr.io/siesta-tool/siesta-ui`.

Each browser can switch to another Siesta API from the API pill in the header. The UI server
still makes the calls, so it offers only `SIESTA_API_URL` and `SIESTA_API_URLS`, unless
`SIESTA_API_URL_CUSTOM=true` allows any URL. Users enter URLs as the UI server reaches them.

| Variable                | Default                                                         | Meaning                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SIESTA_API_URL`        | `http://siesta-api:8000` (image), `http://localhost:8000` (dev) | The Siesta API, as reached from the UI server                                                                                                                                 |
| `SIESTA_API_URLS`       | –                                                               | Other Siesta APIs that users may switch to in the UI, comma-separated                                                                                                         |
| `SIESTA_API_URL_CUSTOM` | `false`                                                         | `true` lets users enter any API URL in the UI. The UI server then sends requests to any address entered, so enable it only where users may reach every address the server can |
| `PORT`                  | `3000`                                                          | Port of the UI server                                                                                                                                                         |
| `ORIGIN`                | –                                                               | Public origin, e.g. `https://siesta.example.org`; only needed behind a reverse proxy that does not forward the `Host` header (or `X-Forwarded-Host`)                          |
| `BODY_SIZE_LIMIT`       | `Infinity` (image)                                              | Largest request body the UI server accepts, e.g. `2G`; uploads go through it                                                                                                  |

The other [adapter-node variables](https://svelte.dev/docs/kit/adapter-node#Environment-variables)
apply as well.

## Develop

You need Node 22 or later and a running backend. From the backend's repository:
`docker compose up -d siesta-api` (API on <http://localhost:8000>).

```bash
npm install
cp .env.example .env        # SIESTA_API_URL=http://localhost:8000
npm run dev                 # http://localhost:5173
```

| Command                           | Does                                         |
| --------------------------------- | -------------------------------------------- |
| `npm run check`                   | type-check (svelte-check)                    |
| `npm run lint` / `npm run format` | Prettier and ESLint / format everything      |
| `npm test`                        | unit tests (Vitest)                          |
| `npm run build` then `npm start`  | production build, served on `PORT`           |
| `npm run docker:build`            | build the image as `balaktsis/siesta-ui:dev` |

### Releasing the image

The image is published as `balaktsis/siesta-ui` on Docker Hub and as
`ghcr.io/siesta-tool/siesta-ui` on GitHub Packages, by
[docker-image.yml](.github/workflows/docker-image.yml) whenever the `package` branch moves. To
release, bump `version` in `package.json` on `main`, then merge `main` into `package`. The image
is built for amd64 and arm64 and tagged with that version and `latest` on both registries. A
version already on both fails the run; one on only one registry is copied to the other. Docker
Hub needs the repository secret `DOCKERHUB_TOKEN`, an access token with Read & Write scope;
GitHub Packages needs nothing.

The stack is SvelteKit 3 (Svelte 5, TypeScript) with
[adapter-node](https://svelte.dev/docs/kit/adapter-node), Ionic's web components (`@ionic/core`,
used directly as `ion-*` elements) and ECharts. The app runs in the browser (`ssr = false`). The
server only serves it and the `/api` proxy.

### Project layout

```text
api/openapi.json              the API contract this UI is built against (pinned copy)
scripts/sync-api.ts           updates the pinned contract and generates the types
src/env.ts                    runtime environment variables (SIESTA_API_URL)
src/lib/api/                  the one client layer: every API call goes through it
  schema.d.ts, meta.ts,       generated from api/openapi.json (do not edit); forms.ts lists
  forms.ts, schemas.ts        the request fields that the operation forms are built from;
                              schemas.ts holds the JSON Schemas of nested request bodies
  client.ts                   fetch via /api, version check, typed openapi-fetch client
  tasks.ts                    task endpoints: Prefer: respond-async, wait, cancel
  errors.ts, results.ts       ApiError; decoding of JSON and file results
src/lib/server/same-origin.ts refuses cross-site writes through the proxy
src/lib/stores/               backend state, tasks, selected log, theme, toasts
src/lib/components/           app shell, task panel, result viewer, tables, charts
src/lib/components/schema/    forms generated from a JSON Schema (generation, pipeline steps)
src/lib/features/             page logic: running a task (run.svelte.ts), form values, indexing
                              mappings, mining graph, analysis methods, system settings
src/lib/features/pipelines/   the pipeline model and checks, canvas geometry, editor state
                              (undo, selection), the canvas, palette and inspector
src/routes/                   pages, and api/[...path]/+server.ts (the proxy)
```

## The API contract

The UI is generated from the backend's `openapi.json`, its API contract. The contract has its own
semantic version (`info.version`). The repository keeps a copy in `api/openapi.json`, and the
types in `src/lib/api/` are generated from that copy.

To move to a newer contract:

```bash
npm run api:sync                          # from ../siesta/openapi.json, the default
npm run api:sync -- <path or URL>         # or a file, a raw URL at a release tag, http://localhost:8000/openapi.json
npm run check                             # see what the change breaks
```

`api:sync` prints the old and new version. It refuses a new major version unless given
`--allow-major`, because the UI then refuses backends of the old major version. CI runs
`npm run api:check`, which fails if the generated files do not match the pinned contract.

At run time the UI reads the backend's version from `/health` and from the `X-Siesta-API-Version`
header of every response:

- **Different major version:** the UI shows a blocking "incompatible backend" screen.
- **Older minor version:** the UI shows a warning in the header. Endpoints added since then may
  answer 404.

### How API calls work

All calls go through `src/lib/api/`:

- **Direct endpoints**, such as `/health`, `/system/*` and `/tasks/list`, use the typed client:
  `await unwrap(api.GET('/system/status'))`.
- **Task endpoints** are the ones that accept `Prefer` in the contract; they are listed in
  `TASK_OPERATIONS`. They go through `runTask` or `submitTask`:

  ```ts
  const result = await runTask('mining_run', { body: { log_name: 'orders' } });
  if (result.kind === 'json') result.data.mined; // typed: MiningResponse
  ```

  `runTask` works like this:
  1. It sends the request with `Prefer: respond-async` and gets 202, the pid and a `Location`.
  2. It reports the task to the running-tasks panel.
  3. It requests `Location&wait=true`. It asks again on 202 and while the backend is unreachable.
  4. It decodes the result by content type: JSON, or a file (`{ blob, mediaType, filename }`)
     for CSV, PNG, HTML and model results.

  Giving up the wait (`AbortSignal`) does not stop the task. Its result stays available on the
  Tasks page.

- **Failures** of any kind become an `ApiError` with a `kind`:
  - `siesta`, `validation` (422, with `fieldErrors`), `unauthorized`, `forbidden`, `not_found`
    or `conflict`, from the HTTP status;
  - `cancelled` and `gone`, from `/tasks/retrieve` (409 and 410);
  - `network`, `incompatible` and `aborted`, from the client side.

  A 200 response whose body is a Siesta error is treated as a failure too.

## License

[MIT](LICENSE)
