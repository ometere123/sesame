# Integration

The developer portal is the maintained reference: https://saesame.vercel.app/developers

| Task | Page |
| --- | --- |
| First login | [Quickstart](https://saesame.vercel.app/developers/quickstart) |
| Every setting | [Configuration](https://saesame.vercel.app/developers/configuration) |
| Gates and audiences | [Gate configuration](https://saesame.vercel.app/developers/gate-configuration) |
| Page policy | [CSP and CORS](https://saesame.vercel.app/developers/csp-and-cors) |
| React and Next.js | [Guide](https://saesame.vercel.app/developers/react-and-nextjs) |
| Content and your own API | [Protect a resource](https://saesame.vercel.app/developers/protected-resources) |
| One-use actions | [Redemption](https://saesame.vercel.app/developers/redemption) |

## Install

The package is not published to npm (no publishing credential was available). Build the tarball:

```bash
git clone https://github.com/ometere123/sesame && cd sesame
pnpm install && pnpm --filter @saesame/sdk build
pnpm --filter @saesame/sdk pack --pack-destination ..
cd ../your-app && npm install ../saesame-sdk-0.1.0.tgz
```

Copy the two circuit files from the package's `artifacts/` folder to your static hosting.

## Independent consumer

`examples/external-host` is a separate static application on its own origin (https://saesame-consumer.vercel.app). It installs the SDK from the vendored tarball, imports nothing from the monorepo and has its own policy. `pnpm test:external-sdk` repeats the installation outside the repository; `pnpm vendor:sdk` refreshes the tarball after an SDK change.

It is run by the same team. No third party has integrated the SDK yet.

## Using your own origin

Gate policies list the origins that may request access, and the service allows only those in `APP_ALLOWED_ORIGINS`. The hosted pilot allows the two applications above. For another origin, deploy your own service ([Deployment](DEPLOY.md)).
