// Replace only tunnel publication. Exercise the actual apply()/pair/GET /j
// path and encryptedServer. No third-party endpoint, proxy or user config.
export async function resolve(specifier,context,next){
  if(specifier!=="./remote.js"||!context.parentURL?.endsWith("/lib/index.js"))
    return next(specifier,context);
  const remote=new URL(specifier,context.parentURL).href;
  const source=`export * from ${JSON.stringify(remote)};
    export function tunnel(...args){return globalThis.startGalleryFixture(...args)}`;
  return {shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent(source)};
}
