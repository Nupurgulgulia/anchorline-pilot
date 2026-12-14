/** Local use only: npm run db:migrate (needs DATABASE_URL in .env.local). On Vercel use /api/admin/migrate. */
import { config } from "dotenv";
config({ path: ".env.local" });
import { migrate } from "../lib/migrate";

migrate().then((m) => { console.log(m); process.exit(0); }, (e) => { console.error(e.message); process.exit(1); });
