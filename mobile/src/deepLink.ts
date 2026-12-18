export function recoveryAccessToken(url:string|null):string|null {
  if(!url) return null;
  try {
    const p=new URL(url);
    const path=(p.host+p.pathname).replace(/^\/+|\/+$/g,'');
    if(p.protocol!=='cleaningplan:'||path!=='reset-password') return null;
    const query=new URLSearchParams(p.hash?.slice(1)||p.search);
    return query.get('type')==='recovery'?query.get('access_token'):null;
  } catch {return null;}
}
