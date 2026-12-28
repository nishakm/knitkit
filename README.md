# Knit Helper

Row counter, stitch library, pattern text and calculators for knitters, at https://knitkit.xyz/.
It works offline, and people you register can sign in with an emailed code to sync between devices.

- `public/`: the app, plain JavaScript with no build step
- `worker/`: the Cloudflare Worker behind `/api/`
- `migrations/`: database changes (Cloudflare D1)

When you add or remove a file in `public/`, update the list in `public/sw.js` and bump its `VERSION`.

## Run it locally

Needs Node 22 or later.

    npm ci
    cp .dev.vars.example .dev.vars   # then put your email address in it
    npm run dev

Open http://localhost:8787. Sign-in codes appear in the terminal, and no email is sent. Local data stays in `.wrangler/`.

To try it on a phone on the same Wi-Fi, use `npm run dev:phone` and open `http://<your computer's IP>:8787`.
Offline use needs HTTPS, so it won't work on the phone this way.

Tests: `npm test`

## Set up Cloudflare (once)

1. In the Pages project, turn off automatic production deployments **before** pushing this to `main`.
2. Create the database:

       npx wrangler login
       npx wrangler d1 create knitkit

   Put the `database_id` it prints into `wrangler.jsonc`. If wrangler offers to edit the config for you, decline.
3. In [Resend](https://resend.com), add the domain `knitkit.xyz`, create the DNS records it lists, and create an API key that can only send.
4. Deploy once from your computer, then add the secrets:

       npm run deploy
       npx wrangler secret put RESEND_API_KEY
       npx wrangler secret put OWNER_EMAIL

5. In the Cloudflare dashboard, open the `knitkit` Worker and connect this GitHub repo under its build settings.
   Production branch `main`, deploy command `npm run deploy`, no build command. Turn off builds for other branches, because that command always updates the live database.
   If the migration step is refused, give the build's API token permission to edit D1.
6. Test on the Worker's `workers.dev` address. Export a backup from https://knitkit.xyz/ as a precaution.
7. Remove `knitkit.xyz` from the Pages project and add it to the Worker as a custom domain.
   Browsers keep their existing data because the address is the same. The old version may show for a moment, then the page refreshes itself.
8. Sign in with your `OWNER_EMAIL` address and add friends under Account → Manage friends.
   You can also edit the shared stitch library on the Stitches page. Everyone sees those changes.

Never set `DEV_LOG_CODES` on the live Worker.
