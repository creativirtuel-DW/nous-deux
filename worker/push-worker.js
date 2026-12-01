/**
 * Nous Deux — relais de notifications push (Cloudflare Worker)
 * =========================================================
 * Reçoit {sub, payload} de l'app, chiffre le message pour le destinataire
 * (RFC 8291, aes128gcm), signe la requête avec la clé VAPID (RFC 8292)
 * et la transmet au service de push d'Apple/Google.
 *
 * Il envoie aussi le rappel « Une pensée par jour » à 10 h et la relance de
 * 20 h (heure de Paris) grâce à un déclencheur Cron. Ces messages ne
 * contiennent JAMAIS la question : c'est l'appli qui la choisit (en tenant
 * compte du Mode HOT) et ne la montre qu'une fois ouverte. Pour ça il retient, dans une mémoire
 * Cloudflare KV, les abonnements des deux joueurs et qui a répondu — mais il
 * ne lit jamais Firebase. La clé privée VAPID ne quitte jamais Cloudflare.
 *
 * Liaison KV à créer dans Cloudflare : nom de variable « QDJ ».
 * Déclencheur Cron : « 0 8,9,18,19 * * * ».
 *
 * Variables à définir dans Cloudflare :
 *   VAPID_PRIVATE_KEY  (secret)  la clé privée, format base64url
 *   VAPID_PUBLIC_KEY   (secret)  la clé publique, format base64url
 *   VAPID_SUBJECT      (var)     mailto:ton@email
 *   ALLOWED_ORIGIN     (var)     https://creativirtuel-dw.github.io
 */

const MAX_PAYLOAD = 3000;   // octets ; les services de push refusent ~4 Ko
const TTL         = 86400;  // le push reste en file 24 h si le tél est éteint

// ---------- utilitaires d'encodage ----------
const enc = new TextEncoder();

function b64urlToBytes(s){
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while(s.length % 4) s += '=';
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for(let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes){
  let s = '';
  const b = new Uint8Array(bytes);
  for(let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...arrays){
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for(const a of arrays){ out.set(a, off); off += a.length; }
  return out;
}

// ---------- VAPID : le JWT signé qui prouve notre identité ----------
async function vapidHeader(endpoint, env){
  const aud = new URL(endpoint).origin;
  const header  = { typ: 'JWT', alg: 'ES256' };
  const claims  = {
    aud: aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'mailto:contact@example.com'
  };
  const signingInput = bytesToB64url(enc.encode(JSON.stringify(header)))
    + '.' + bytesToB64url(enc.encode(JSON.stringify(claims)));

  const d = b64urlToBytes(env.VAPID_PRIVATE_KEY);
  const pub = b64urlToBytes(env.VAPID_PUBLIC_KEY);   // 65 octets : 0x04 || X || Y
  const jwk = {
    kty: 'EC', crv: 'P-256', ext: true,
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
    d: bytesToB64url(d)
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(signingInput));

  return 'vapid t=' + signingInput + '.' + bytesToB64url(sig) + ', k=' + env.VAPID_PUBLIC_KEY;
}

// ---------- chiffrement du message pour le destinataire ----------
async function hkdf(salt, ikm, info, length){
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt, info: info }, base, length * 8);
  return new Uint8Array(bits);
}

async function encryptPayload(plaintext, uaPublicB64, authSecretB64){
  const uaPublic = b64urlToBytes(uaPublicB64);      // 65 octets
  const authSecret = b64urlToBytes(authSecretB64);  // 16 octets
  const salt = crypto.getRandomValues(new Uint8Array(16));

  // Paire éphémère : un secret partagé neuf pour chaque notification.
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));

  // RFC 8291 §3.4
  const ikm = await hkdf(authSecret, shared,
    concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek   = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  // 0x02 = marqueur de dernier enregistrement
  const padded = concat(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, padded));

  // En-tête RFC 8188 : salt | recordSize | idLen | clé publique | chiffré
  const rs = new Uint8Array([0, 0, 16, 0]);   // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

// ---------- envoi d'un push (chiffrement + signature + POST) ----------
const ENDPOINT_OK = /^https:\/\/[a-z0-9.-]+\.(apple|google|googleapis|mozilla|microsoft|windows)\.com\//i;
const ENDPOINT_OK_2 = /^https:\/\/[a-z0-9.-]+\.push\.services\.mozilla\.com\//i;

function abonnementValide(sub){
  return !!(sub && sub.endpoint && sub.keys && sub.keys.p256dh && sub.keys.auth
    && (ENDPOINT_OK.test(sub.endpoint) || ENDPOINT_OK_2.test(sub.endpoint)));
}

// Renvoie le statut HTTP du service de push (201 = livré, 404/410 = abonnement mort).
async function envoyerPush(sub, payloadObj, env){
  const payload = enc.encode(JSON.stringify(payloadObj || {}));
  if(payload.length > MAX_PAYLOAD) throw new Error('message trop long');
  const encrypted = await encryptPayload(payload, sub.keys.p256dh, sub.keys.auth);
  const auth = await vapidHeader(sub.endpoint, env);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Authorization': auth,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': String(TTL),
      'Urgency': 'high'
    },
    body: encrypted
  });
  return res.status;
}

// =====================================================================
//  QUESTION DU JOUR
// =====================================================================
// Le Worker garde en mémoire (Cloudflare KV, liaison « QDJ ») :
//   sub:<room>:<p1|p2>        → { sub, nom }    abonnement push de chaque joueur
//   rep:<room>:<jour>:<p1|p2> → '1'             « a répondu », effacé au bout de 3 jours
// Il ne lit jamais Firebase : c'est l'appli qui le tient au courant.
// Il ne connaît pas la question du jour : il n'envoie que des rappels neutres.

const HEURE_MATIN = 10;   // heure de Paris de la question
const HEURE_SOIR  = 20;   // heure de Paris de la relance
const HEURE_ABSENCE = 9;  // heure de Paris de la relance « 3 jours, ou + ! » (30/11/2026)
const ABSENCE_JOURS = 3;  // jours sans ouvrir l'appli avant la relance (puis tous les 3 jours)

// Date + heure à Paris (gère tout seul l'heure d'été).
function paris(date){
  const p = {};
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).forEach(x => { p[x.type] = x.value; });
  return { jour: p.year + '-' + p.month + '-' + p.day, heure: parseInt(p.hour, 10) };
}

// Le « jour » de la question court de 10 h à 10 h le lendemain.
function jourQDJ(date){
  return paris(new Date(date.getTime() - HEURE_MATIN * 3600 * 1000)).jour;
}

// Tous les joueurs inscrits, regroupés par room : { room: { p1:{sub,nom}, p2:{…} } }
async function listerInscrits(env){
  const rooms = {};
  let cursor;
  do{
    const page = await env.QDJ.list({ prefix: 'sub:', cursor });
    for(const k of page.keys){
      const [, room, joueur] = k.name.split(':');
      const val = await env.QDJ.get(k.name, 'json');
      if(!val) continue;
      (rooms[room] = rooms[room] || {})[joueur] = val;
    }
    cursor = page.list_complete ? null : page.cursor;
  }while(cursor);
  return rooms;
}

// Rappel neutre : la question n'apparaît jamais dans la notification.
function messageMatin(){
  return {
    title: '💭 Une pensée par jour',
    body: '2 minutes de libre ? Venez découvrir si votre partenaire veut jouer avec vous !',   // 30/11/2026
    tag: 'qdj', url: './index.html'
  };
}

function messageSoir(nomPartenaire, partenaireARepondu){
  return {
    title: '⏳ Une pensée par jour',
    body: '2 minutes de libre ? Venez découvrir si votre partenaire veut jouer avec vous !',   // 30/11/2026 (même texte qu'à 10 h)
    tag: 'qdj', url: './index.html'
  };
}

// Soirée spéciale (30/11/2026) : veille de l'ouverture du Love Calendrier, remplace le 20 h.
const SOIR_LUTINS = '2026-11-30';
function messageLutins(){
  return {
    title: '🎄 Love Calendrier',
    body: 'Les lutins arrivent demain ! N’oublie pas de venir voir ce qu’ils t’auront apporté !',
    tag: 'lutins', url: './index.html'
  };
}

// Matin spécial (01/12/2026) : ouverture du Love Calendrier, remplace le 10 h.
const MATIN_JOUR_J = '2026-12-01';
function messageJourJ(){
  return {
    title: '🎄 Love Calendrier',
    body: 'C’est le jour J ! Les Lutins Coquins sont arrivés ! Va vite découvrir ce qui se cache dans ton calendrier 🌶️',
    tag: 'lutins', url: './index.html'
  };
}

// =====================================================================
//  LOVE CALENDRIER : rappel de 20 h 30 (01/12/2026)
// =====================================================================
// L'appli signale chaque case ouverte (action « avent-ouvert » → KV avent:<room>:<joueur>:<jour>).
// Du 1er au 24 décembre à 20 h 30, celui/celle qui n'a pas ouvert sa case du jour est prévenu(e).
const AVENT_DERNIER_JOUR = 24;
function messageRappelCase(){
  return {
    title: '🎄 Ta case du jour t’attend !',
    body: 'Tu n’as pas encore ouvert ta case du Love Calendrier… À minuit, il sera trop tard : ta surprise du jour sera perdue ! 🌶️',
    tag: 'lutins', url: './index.html'
  };
}
// jour de décembre (1-24) à Paris, sinon 0
function jourAvent(date){
  const j = paris(date).jour;   // AAAA-MM-JJ
  const mois = +j.slice(5, 7), jour = +j.slice(8, 10);
  return mois === 12 && jour >= 1 && jour <= AVENT_DERNIER_JOUR ? jour : 0;
}
async function rappelCase(env, cible, quand){
  const maintenant = quand || new Date();
  const jour = (cible && cible.jour) || jourAvent(maintenant);
  if(!jour) return { jour: 0, bilan: 'hors période' };
  const rooms = await listerInscrits(env);
  const bilan = [];
  for(const room of Object.keys(rooms)){
    if(cible && cible.room !== room) continue;
    for(const joueur of ['p1', 'p2']){
      if(cible && cible.joueur && cible.joueur !== joueur) continue;
      const inscrit = rooms[room][joueur];
      if(!inscrit) continue;
      if(await env.QDJ.get('avent:' + room + ':' + joueur + ':' + jour)){ bilan.push([joueur, 'case déjà ouverte']); continue; }
      bilan.push([joueur, await envoyerOuPurger(env, room, joueur, inscrit, messageRappelCase())]);
    }
  }
  return { jour, bilan };
}

async function envoyerOuPurger(env, room, joueur, inscrit, payload){
  try{
    const status = await envoyerPush(inscrit.sub, payload, env);
    if(status === 404 || status === 410) await env.QDJ.delete('sub:' + room + ':' + joueur);
    return status;
  }catch(e){ return String(e && e.message || e); }
}

// moment = 'matin' | 'soir' ; cible = { room, joueur } pour un test, sinon tout le monde.
async function tournee(env, moment, cible){
  const maintenant = new Date();
  const jour = jourQDJ(maintenant);
  const rooms = await listerInscrits(env);
  const bilan = [];

  for(const room of Object.keys(rooms)){
    if(cible && cible.room !== room) continue;
    for(const joueur of ['p1', 'p2']){
      if(cible && cible.joueur && cible.joueur !== joueur) continue;
      const inscrit = rooms[room][joueur];
      if(!inscrit) continue;

      if(moment === 'matin'){
        // Relancé(e) à 9 h pour absence ce même jour : pas de seconde notification à 10 h.
        if(!cible && paris(maintenant).jour !== MATIN_JOUR_J){
          const relance = parseInt(await env.QDJ.get('relance:' + room + ':' + joueur) || '0', 10);
          if(relance && paris(new Date(relance)).jour === paris(maintenant).jour) continue;
        }
        const msg = paris(maintenant).jour === MATIN_JOUR_J ? messageJourJ() : messageMatin();
        bilan.push([joueur, await envoyerOuPurger(env, room, joueur, inscrit, msg)]);
      }else if(paris(maintenant).jour === SOIR_LUTINS){
        // Veille du Love Calendrier : tout le monde reçoit ce message à la place de celui de 20 h.
        bilan.push([joueur, await envoyerOuPurger(env, room, joueur, inscrit, messageLutins())]);
      }else{
        const autre = joueur === 'p1' ? 'p2' : 'p1';
        const moi  = await env.QDJ.get('rep:' + room + ':' + jour + ':' + joueur);
        if(moi && !cible) continue;   // a déjà répondu : on ne dérange pas
        const lui  = await env.QDJ.get('rep:' + room + ':' + jour + ':' + autre);
        const nomAutre = (rooms[room][autre] && rooms[room][autre].nom) || 'Ton/ta partenaire';
        bilan.push([joueur, await envoyerOuPurger(env, room, joueur, inscrit, messageSoir(nomAutre, !!lui))]);
      }
    }
  }
  return { jour, bilan };
}

// =====================================================================
//  RELANCE D'ABSENCE (30/11/2026)
// =====================================================================
// L'appli signale chaque ouverture (action « vu » → KV vu:<room>:<joueur> = horodatage).
// À 9 h, celui/celle qui n'a pas ouvert l'appli depuis 3 jours ou plus reçoit
// « 3 jours, ou + ! ». Une seule relance par tranche de 3 jours d'absence.
function messageAbsence(nomPartenaire){
  return {
    title: 'Vous lui manquez…',
    body: 'Plusieurs jours sans vous voir… Une petite pensée pour votre partenaire ? Venez lui dire sur l’appli !',
    tag: 'absence', url: './index.html'
  };
}

async function relanceAbsence(env, cible){
  const maintenant = Date.now();
  const rooms = await listerInscrits(env);
  const bilan = [];
  for(const room of Object.keys(rooms)){
    if(cible && cible.room !== room) continue;
    for(const joueur of ['p1', 'p2']){
      if(cible && cible.joueur && cible.joueur !== joueur) continue;
      const inscrit = rooms[room][joueur];
      if(!inscrit) continue;
      const autre = joueur === 'p1' ? 'p2' : 'p1';
      const nomAutre = (rooms[room][autre] && rooms[room][autre].nom) || 'Ton/ta partenaire';
      if(!cible){
        const vu = parseInt(await env.QDJ.get('vu:' + room + ':' + joueur) || '0', 10);
        // Jamais signalé (avant cette mise à jour) : on démarre le compte aujourd'hui.
        if(!vu){ await env.QDJ.put('vu:' + room + ':' + joueur, String(maintenant)); continue; }
        if(maintenant - vu < ABSENCE_JOURS * 86400000 - 3600000) continue;
        const relance = parseInt(await env.QDJ.get('relance:' + room + ':' + joueur) || '0', 10);
        if(relance > vu && maintenant - relance < ABSENCE_JOURS * 86400000 - 3600000) continue;
        await env.QDJ.put('relance:' + room + ':' + joueur, String(maintenant));
      }
      bilan.push([joueur, await envoyerOuPurger(env, room, joueur, inscrit, messageAbsence(nomAutre))]);
    }
  }
  return { bilan };
}

// ---------- point d'entrée ----------
function cors(env){
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

function json(obj, status, headers){
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { ...headers, 'Content-Type': 'application/json' } });
}

const ROOM_OK = /^[A-Za-z0-9_-]{1,64}$/;

export default {
  async fetch(request, env){
    const headers = cors(env);

    if(request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if(request.method !== 'POST')    return new Response('Nous Deux — relais de push. POST uniquement.', { status: 405, headers });

    // On n'accepte que l'origine de l'app (une page tierce ne peut pas appeler ce Worker).
    const origin = request.headers.get('Origin');
    if(env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN){
      return json({ error: 'origine refusée' }, 403, headers);
    }

    let body;
    try{ body = await request.json(); }
    catch(e){ return json({ error: 'JSON invalide' }, 400, headers); }

    // ----- Question du jour : inscription, « j'ai répondu », test -----
    if(body.action){
      if(!env.QDJ) return json({ error: 'mémoire KV « QDJ » non reliée au Worker' }, 501, headers);
      const room = String(body.room || '');
      const joueur = body.joueur;
      if(!ROOM_OK.test(room) || (joueur !== 'p1' && joueur !== 'p2')){
        return json({ error: 'room ou joueur invalide' }, 400, headers);
      }

      if(body.action === 'inscrire'){
        if(!abonnementValide(body.abonnement)) return json({ error: 'abonnement incomplet' }, 400, headers);
        await env.QDJ.put('sub:' + room + ':' + joueur,
          JSON.stringify({ sub: body.abonnement, nom: String(body.nom || '').slice(0, 40) }));
        return json({ ok: true }, 200, headers);
      }

      if(body.action === 'repondu'){
        const jour = String(body.jour || '');
        if(!/^\d{4}-\d{2}-\d{2}$/.test(jour)) return json({ error: 'jour invalide' }, 400, headers);
        await env.QDJ.put('rep:' + room + ':' + jour + ':' + joueur, '1', { expirationTtl: 3 * 86400 });
        return json({ ok: true }, 200, headers);
      }

      if(body.action === 'vu'){
        await env.QDJ.put('vu:' + room + ':' + joueur, String(Date.now()));
        return json({ ok: true }, 200, headers);
      }

      if(body.action === 'avent-ouvert'){
        const jour = parseInt(body.jour, 10);
        if(!(jour >= 1 && jour <= 31)) return json({ error: 'jour invalide' }, 400, headers);
        await env.QDJ.put('avent:' + room + ':' + joueur + ':' + jour, '1', { expirationTtl: 3 * 86400 });
        return json({ ok: true }, 200, headers);
      }

      if(body.action === 'test' && body.moment === 'avent'){
        try{ return json(await rappelCase(env, { room, joueur, jour: parseInt(body.jour, 10) || 0 }), 200, headers); }
        catch(e){ return json({ error: String(e && e.message || e) }, 500, headers); }
      }

      if(body.action === 'test' && body.moment === 'absence'){
        try{ return json(await relanceAbsence(env, { room, joueur }), 200, headers); }
        catch(e){ return json({ error: String(e && e.message || e) }, 500, headers); }
      }

      if(body.action === 'test'){
        const moment = body.moment === 'soir' ? 'soir' : 'matin';
        try{ return json(await tournee(env, moment, { room, joueur }), 200, headers); }
        catch(e){ return json({ error: String(e && e.message || e) }, 500, headers); }
      }

      return json({ error: 'action inconnue' }, 400, headers);
    }

    // ----- Relais classique : {sub, payload} → notification au/à la partenaire -----
    const sub = body.sub;
    if(!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth){
      return json({ error: 'abonnement incomplet' }, 400, headers);
    }
    if(!abonnementValide(sub)) return json({ error: 'endpoint non reconnu' }, 400, headers);

    try{
      const status = await envoyerPush(sub, body.payload, env);
      // 404 / 410 : l'abonnement est mort, l'app le supprimera de la base.
      return json({ status, gone: status === 404 || status === 410 }, 200, headers);
    }catch(err){
      const msg = String(err && err.message || err);
      return json({ error: msg }, msg === 'message trop long' ? 413 : 500, headers);
    }
  },

  // Déclencheur Cron Cloudflare : « 0 7,8,9,18,19 * * * » (heures UTC ; 7 et 8 = 9 h de Paris
  // en été / en hiver pour la relance d'absence, ajoutées le 30/11/2026).
  // On ne sait pas d'avance si Paris est en heure d'été ou d'hiver :
  // le Worker est réveillé aux deux heures possibles et n'agit qu'à la bonne.
  async scheduled(event, env, ctx){
    if(!env.QDJ) return;
    const quand = new Date(event.scheduledTime || Date.now());
    const h = paris(quand).heure;
    // Jour J du Love Calendrier (01/12/2026) : déclencheur exceptionnel « 25 8 * * * » (9 h 25 de Paris),
    // et la notification de 10 h est annulée ce jour-là (elle reprend le lendemain).
    // Love Calendrier : déclencheur « 30 19 * * * » = 20 h 30 de Paris en décembre (heure d'hiver).
    if(quand.getUTCMinutes() === 30){
      if(h === 20) ctx.waitUntil(rappelCase(env, null, quand));
      return;
    }
    if(quand.getUTCMinutes() === 25){
      if(paris(quand).jour === MATIN_JOUR_J && h === 9) ctx.waitUntil(tournee(env, 'matin'));
      return;
    }
    if(h === HEURE_MATIN && paris(quand).jour === MATIN_JOUR_J) return;
    if(h === HEURE_MATIN) ctx.waitUntil(tournee(env, 'matin'));
    else if(h === HEURE_SOIR) ctx.waitUntil(tournee(env, 'soir'));
    else if(h === HEURE_ABSENCE) ctx.waitUntil(relanceAbsence(env));
  }
};
