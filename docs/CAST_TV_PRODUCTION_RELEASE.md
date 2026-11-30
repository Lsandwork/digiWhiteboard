# CAST-TV production release

The canonical release source is `origin/main`. Use a clean local `main` checked out at the same commit. The manual production command verifies the commit. The Wrangler build hook runs the CAST-TV upload and delivery regressions before building the OpenNext artifact.

In Cloudflare Workers Builds, set the production branch to `main`. Leave Build command empty so Wrangler's build hook runs once. Set the Production Deploy command to `CLOUDFLARE_BUILD=1 npx wrangler versions upload --minify --keep-vars`. Set the Previews Base command to `npx wrangler preview`. The `previews` configuration defines the isolated branch environment with scheduled jobs and browser automation disabled. A successful production build stages a version for review. Production traffic moves only when an operator explicitly deploys a validated version.

Run `npm run cloudflare:deploy:production` with the existing production build environment. Wrangler uploads an inactive minified version of `digiwhiteboard` and preserves dashboard variables. Source-map upload is disabled because the generated maps exceed the Workers upload limit. Record the Git commit, the previous active Worker version, and the new Worker version.

Compare runtime variable and secret binding names, service bindings, and the Worker configuration with the active version before moving traffic. Use the candidate preview to verify CAST-TV, Staff, Lobby, and the authenticated Marketing Dashboard. Deploy the validated candidate through `wrangler versions deploy --env='' <version>@100%` and repeat the production smoke checks. Restore the previous Worker version at 100% if a production regression requires rollback.
