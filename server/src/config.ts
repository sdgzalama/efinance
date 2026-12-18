import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Loads settings from server/.env. That file holds passwords, so it is never committed.
dotenv.config({ quiet: true });

// The clock of the business. "Today" on a repayment must be the day in Tanzania, also when the server
// stands in a country where it is still yesterday. DB_TIME_ZONE is the same for MySQL.
process.env.TZ = process.env.TIME_ZONE ?? 'Africa/Dar_es_Salaam';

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
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'efinance',
    timeZone: process.env.DB_TIME_ZONE ?? '+03:00',
  },
};
