# CAST-TV production release

The canonical release source is `origin/main`. Use a clean local `main` checked out at the same commit. The manual production command verifies the commit. The Wrangler build hook runs the CAST-TV upload and delivery regressions for production and previews before building. Cloudflare Workers Builds should use main as its production branch.

Run `npm run cloudflare:deploy:production` with the existing production build environment. Wrangler uploads an inactive minified version of `digiwhiteboard` and preserves dashboard variables. Record the Git commit, the previous active Worker version, and the new Worker version.

Compare bindings with the active version before moving traffic. Deploy the candidate through `wrangler versions deploy --env='' <version>@100%`. Verify CAST-TV, Staff, Lobby, and the authenticated Marketing Dashboard. Restore the previous Worker version at 100% if a production regression requires rollback.
