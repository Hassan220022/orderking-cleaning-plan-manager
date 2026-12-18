import { z } from 'zod';
const schema=z.object({
  PORT:z.coerce.number().int().min(1).max(65535).default(4100),
  HOST:z.string().default('0.0.0.0'),
  SUPABASE_URL:z.url().refine(x=>x.startsWith('https://') || new URL(x).hostname==='localhost' || new URL(x).hostname==='127.0.0.1','Use HTTPS for hosted Supabase'),
  SUPABASE_PUBLISHABLE_KEY:z.string().min(20).refine(x=>!x.startsWith('sb_secret_'),'Do not use a secret key'),
  CORS_ORIGINS:z.string().default('http://localhost:5174,http://127.0.0.1:5174,http://localhost:5173,http://127.0.0.1:5173,http://localhost:8081,http://127.0.0.1:8081'),
  PASSWORD_RESET_REDIRECT:z.string().url().default('cleaningplan://reset-password'),
  LOG_LEVEL:z.enum(['fatal','error','warn','info','debug','trace','silent']).default('info'),
});
export type Config=z.infer<typeof schema>;
export function parseConfig(env:Record<string,string|undefined>):Config {
  const result=schema.parse(env);
  const candidate=result.SUPABASE_PUBLISHABLE_KEY.split('.')[1];
  if(candidate) {
    let role:string|null=null;
    try {role=JSON.parse(Buffer.from(candidate,'base64url').toString('utf8')).role} catch {}
    if(role && role!=='anon') throw new Error('A Supabase publishable or legacy anon key is required');
  }
  return result;
}
