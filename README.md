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

| Command | What it does |
|---------|--------------|
| `npm run package` | Builds everything into one file: `release/efinance-hostinger.zip`. Upload it as a Node.js web app. |
| `npm run db:setup:online --prefix server` | Makes or upgrades the tables in the online database, using `server/.env.hostinger`. |

The online app reads its settings from Hostinger's **Environment variables**, not from a file:
`DB_HOST` (`127.0.0.1` there), `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASSWORD`.

For a new version: first run `db:setup:online`, then `npm run package`, then upload the new ZIP.
