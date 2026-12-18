import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Loads settings from server/.env. That file holds passwords, so it is never committed.
dotenv.config({ quiet: true });

// The clock of the business. "Today" on a repayment must be the day in Tanzania, also when the server
// stands in a country where it is still yesterday. DB_TIME_ZONE is the same for MySQL.
process.env.TZ = process.env.TIME_ZONE ?? 'Africa/Dar_es_Salaam';

// Hostinger gives the database as one line: mysql://user:password@127.0.0.1:3306/u123_efinance
// (Websites → your app → Databases → "Add to app"). When it is there, it wins over the DB_ settings.
function databaseFromUrl(text: string | undefined) {
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    // Not the address itself: it holds the password, which must never end up in a log.
    throw new Error('DATABASE_URL is not a valid mysql:// address');
  }
  const decode = (part: string) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part; // a % that wasn't meant as a code
    }
  };
  return {
    // "localhost" can mean the IPv6 address ::1, on which Hostinger's MySQL doesn't answer.
    host: url.hostname === 'localhost' ? '127.0.0.1' : url.hostname,
    port: Number(url.port || 3306),
    user: decode(url.username),
    password: decode(url.password),
    database: decode(url.pathname.slice(1)),
  };
}

const fromUrl = databaseFromUrl(process.env.DATABASE_URL);

export const config = {
  port: Number(process.env.PORT ?? 3000),

  // Addresses allowed to call this API, comma separated.
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),

  // Where the finished web app is (made by "npm run build" in client/). On hosting it lies next to
  // the program in public/, and index.ts sends it to the browser. While you develop there is no such
  // folder: then Vite sends the app.
  webFolder: fileURLToPath(new URL('../public/', import.meta.url)),

  db: {
    host: fromUrl?.host ?? process.env.DB_HOST ?? 'localhost',
    port: fromUrl?.port ?? Number(process.env.DB_PORT ?? 3306),
    user: fromUrl?.user ?? process.env.DB_USER ?? 'root',
    password: fromUrl?.password ?? process.env.DB_PASSWORD ?? '',
    database: fromUrl?.database ?? process.env.DB_NAME ?? 'efinance',
    timeZone: process.env.DB_TIME_ZONE ?? '+03:00',
  },
};
