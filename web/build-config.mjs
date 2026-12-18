// Netlify runs this before publishing: it writes your Supabase URL and publishable key into config.js.
import { writeFileSync } from 'node:fs';
const url = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';
if (/service_role|sb_secret_/.test(key)) throw new Error('That is a secret key. Use the publishable key.');
writeFileSync(new URL('./config.js', import.meta.url), `window.CREW_CONFIG = ${JSON.stringify({ url, key })};\n`);
console.log(url && key ? 'Crew Finder: Supabase config written.' : 'Crew Finder: no Supabase env vars set, the page will ask for them.');
