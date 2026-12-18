# eFinance

A finance app that runs on the web and on Android.

| Folder    | What it is                                                                 |
|-----------|----------------------------------------------------------------------------|
| `client/` | Frontend: React + TypeScript (Vite). Becomes the Android app via Capacitor. |
| `server/` | Backend API: Node.js + Express + TypeScript. The only part that talks to MySQL. |

## First-time setup

1. Install packages for everything:
   ```
   npm run setup
   ```
2. Create the API settings file by copying `server/.env.example` to `server/.env`,
   then fill in your database details. `.env` is never committed.

## Run during development

```
npm run dev
```

- Web app: http://localhost:5173
- API: http://localhost:3000/api/health

Both reload automatically when you save a file. Press `Ctrl+C` to stop.

## Installing as an app (PWA)

eFinance can be installed from the browser on Android, iPhone and computers: open the user menu
(top right) and choose **Install app**. Phones only allow this from an `https://` address.

Opening without internet only works in the finished build, not during development. To try it,
keep `npm run dev` running (for the API) and in a second terminal run:

```
npm run build --prefix client
npm run preview --prefix client
```

Then open http://localhost:4173.

## Putting it online (Hostinger)

1. In Hostinger, add a **Node.js web app** from this GitHub repository. Build settings:
   framework **Express**, Node **22 or newer**, build command `npm run build`, entry file `server.js`.
   (`npm run build` installs and builds the server and the web app; `server.js` starts them.)
2. Give the app a database: Websites → the app → Databases → Hostinger MySQL → "Add to app".
   That adds `DATABASE_URL`.
3. In the app's **Environment variables** add `ADMIN_PASSWORD` (8 characters or more), then redeploy.

On every start the app makes or upgrades its own tables (`server/src/setupDatabase.ts`), and the
first time it creates the user `admin` with that password. After the first sign-in you can remove
`ADMIN_PASSWORD` again. A new version: push to GitHub and redeploy.

Without GitHub: `npm run package` builds one file, `release/efinance-hostinger.zip`, to upload instead.

Without `DATABASE_URL` it uses `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASSWORD`.
