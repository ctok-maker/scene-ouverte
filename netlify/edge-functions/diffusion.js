import { getStore } from "@netlify/blobs";

// Mode global, conservé entre les déploiements. Lecture forte (sans cache Blob).
const HOST = "scene-ouverte.netlify.app";
const KEY = "mode";
const noCache = { "Cache-Control": "no-store, max-age=0, must-revalidate", "Netlify-CDN-Cache-Control": "no-store" };
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {...noCache, "Content-Type": "application/json; charset=utf-8"}});
const store = () => getStore({name:"scene-ouverte-diffusion-v1", consistency:"strong"});
async function readMode(s) {
  const value = await s.get(KEY);
  return value === "html" ? "html" : "public";
}
async function authorized(request) {
  const secret = Netlify.env.get("DIFFUSION_SECRET");
  if (!secret || secret.length < 32) return false;
  const value = request.headers.get("authorization") || "";
  const enc = new TextEncoder();
  const a = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("Bearer " + secret)));
  let diff = 0;
  for (let i=0;i<a.length;i++) diff |= a[i]^b[i];
  return diff === 0;
}
export default async function diffusion(request, context) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/diffusion" || path === "/api/diffusion/") {
    // Les previews ne doivent jamais pouvoir changer le mode du site principal.
    if (url.hostname !== HOST || context.deploy?.context !== "production") return json({error:"Production uniquement"}, 403);
    if (!(await authorized(request))) return json({error:"Accès refusé"}, 401);
    try {
      const s=store();
      if (request.method === "GET") return json({version:1, mode:await readMode(s)});
      if (request.method !== "POST") return json({error:"Méthode interdite"},405);
      let body;
      try {body=await request.json();} catch {return json({error:"JSON invalide"},400);}
      if (!body || !["public","html"].includes(body.mode)) return json({error:"Mode invalide"},400);
      await s.set(KEY,body.mode);
      const mode=await readMode(s);
      if (mode!==body.mode) return json({error:"Mode modifié par une autre commande"},409);
      return json({version:1,mode});
    } catch {return json({error:"Stockage du mode indisponible"},503);}
  }
  if (!["GET","HEAD"].includes(request.method)) return;
  let mode="public";
  try {mode=await readMode(store());} catch { /* En cas de panne, afficher les liens publics. */ }
  // Une réécriture interne lance aussi la chaîne Edge de sa destination.
  // Laisser passer le fichier actif, bloquer seulement le fichier inactif.
  const isPublic=["/public.html","/public","/public/"].includes(path);
  const isSpectacle=["/spectacle.html","/spectacle","/spectacle/"].includes(path);
  if (isPublic || isSpectacle) {
    if ((isPublic && mode==="public") || (isSpectacle && mode==="html")) return;
    return new Response(null,{status:302,headers:{...noCache,Location:"/"}});
  }
  if (path === "/" || path === "/index.html" || path === "/index" || path === "/index/") {
    return new URL(mode === "html" ? "/spectacle.html" : "/public.html",request.url);
  }
  if (path === "/chansons" || path.startsWith("/chansons/")) {
    if (mode === "public") return new Response(null,{status:302,headers:{...noCache,Location:"/"}});
    return; // Mode HTML : conserver les pages individuelles telles quelles.
  }
}
export const config = {path:["/","/index.html","/index","/index/","/api/diffusion","/api/diffusion/","/chansons","/chansons/*","/public.html","/public","/public/","/spectacle.html","/spectacle","/spectacle/"]};
