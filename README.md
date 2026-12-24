# demo.xconn.io

Experiments that show what [XConn](https://github.com/xconnio/xconn) can do in the browser. Each one uses
WebTransport connections to an XConn router:

- **Video streaming** sends live video from a sender to a receiver, each on its own connection.
- **Chat** has rooms for encrypted messages and photos. Start one and share its link, or join with a link.

## Run it locally

You need Node.js 24 and the XConn router:

```sh
sudo snap install xconn
make setup
```

Start the router and the site in separate terminals, then open http://localhost:5173:

```sh
make run-router
make run
```

To use the live router instead, run `make run-live` and open http://localhost:4173. `npm test` runs the unit tests.

## Add an experiment

Create `src/experiments/<name>.ts` with a `mount(root)` function, then add it to the list in `src/main.ts`. It opens at
`/<name>`.

## Deployment

Pushing to `main` deploys the site to Vercel. This needs the `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`
secrets.

The router runs at `router.demo.xconn.io` on UDP 8443. To set it up, copy `router.yaml` and `deploy/` to
`/root/scm/xconnio/xconn-demo`, then run these there as root:

1. Install the snap and stop it updating by itself, because the router and `@xconnio/xconn` should be upgraded together:

   ```sh
   snap install xconn
   snap refresh --hold xconn
   ```

2. Install the service, issue the certificate, then install the renewal hook and run it once to copy the certificate:

   ```sh
   cp deploy/xconn-demo.service /etc/systemd/system/
   systemctl daemon-reload
   certbot certonly --nginx -d router.demo.xconn.io
   install -m 755 deploy/renew-cert.sh /etc/letsencrypt/renewal-hooks/deploy/xconn-demo
   RENEWED_LINEAGE=/etc/letsencrypt/live/router.demo.xconn.io /etc/letsencrypt/renewal-hooks/deploy/xconn-demo
   ```

3. Start the router. This also loads the bandwidth limit:

   ```sh
   systemctl enable --now xconn-demo
   ```
